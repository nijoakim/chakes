import asyncio
import contextlib
import logging
import time
import uuid
from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass

from fastapi import WebSocket
from pydantic import BaseModel

from chakes.backend.models import (
    ActiveGame,
    GameDef,
    Lobby,
    MoveRequest,
    generate_lobby_name,
    validate_lobby_name,
)
from chakes.engine.engine import Player, Pos as EnginePos

logger = logging.getLogger(__name__)


class LobbyExistsError(Exception):
    """Raised by LobbyService.create when the requested name is already in use."""


class InvalidLobbyNameError(ValueError):
    """Raised by LobbyService.create when the requested name is not acceptable."""


class MoveRejectedError(Exception):
    """A move ChakesService.move refused; `code` is the move_result error."""

    code = "rejected"


class MoveNotAllowedError(MoveRejectedError):
    """The mover does not own the piece."""

    code = "not_your_piece"


class GameOverError(MoveRejectedError):
    """The game already has a winner (or is drawn)."""

    code = "game_over"


class InvalidPromotionError(MoveRejectedError):
    """`promotion` names a piece this game's pawns cannot promote to."""

    code = "invalid_promotion"


class EngineError(MoveRejectedError):
    """The engine failed unexpectedly; the board was restored."""

    code = "engine_error"


_COLOR_PLAYERS = {"white": Player.WHITE, "black": Player.BLACK}
_RANDOM_NAME_ATTEMPTS = 50


@dataclass(frozen=True)
class JoinResult:
    lobby: Lobby
    token: str | None
    color: str
    game: ActiveGame | None


# A broadcast waits at most this long for any one recipient; a socket that
# fails or takes longer is dropped and closed.
DEFAULT_SEND_TIMEOUT = 5.0


class ConnectionManager:
    def __init__(self, *, send_timeout: float = DEFAULT_SEND_TIMEOUT) -> None:
        self._connections: dict[str, list[WebSocket]] = {}
        self.send_timeout = send_timeout

    async def accept(self, ws: WebSocket, lobby_name: str) -> None:
        await ws.accept()
        self._connections.setdefault(lobby_name, []).append(ws)

    def disconnect(self, ws: WebSocket, lobby_name: str) -> None:
        """Unregister `ws`; a no-op if it is not (or no longer) registered."""
        sockets = self._connections.get(lobby_name)
        if sockets is None or ws not in sockets:
            return
        sockets.remove(ws)
        if not sockets:
            del self._connections[lobby_name]

    def connection_count(self, lobby_name: str) -> int:
        return len(self._connections.get(lobby_name, []))

    def is_registered(self, ws: WebSocket, lobby_name: str) -> bool:
        return ws in self._connections.get(lobby_name, [])

    # exclude_none=True: fields set to None are omitted from the wire payload.
    # Required for `winner`: the frontend checks `'winner' in data` to distinguish
    # "no winner yet" (key absent) from "winner decided" (key present, possibly null).
    # model_dump_json encodes once to a JSON string; send_text avoids a second json.dumps per recipient.
    async def send_to(self, ws: WebSocket, msg: BaseModel) -> None:
        await ws.send_text(msg.model_dump_json(exclude_none=True))

    async def broadcast(self, lobby_name: str, msg: BaseModel) -> None:
        """Send `msg` to every connection of the lobby concurrently.

        Takes at most about 2 * send_timeout however slow a client is: a send
        that fails or times out drops that connection (it is unregistered and
        closed, which ends its WebSocket handler) instead of holding up the
        rest of the lobby and the sender.
        """
        payload = msg.model_dump_json(exclude_none=True)
        sockets = list(self._connections.get(lobby_name, []))
        sent = await asyncio.gather(*(self._send(ws, payload) for ws in sockets))
        dead = [ws for ws, ok in zip(sockets, sent, strict=True) if not ok]
        if dead:
            await asyncio.gather(*(self._drop(ws, lobby_name) for ws in dead))

    async def _send(self, ws: WebSocket, payload: str) -> bool:
        try:
            await asyncio.wait_for(ws.send_text(payload), self.send_timeout)
            return True
        except Exception as e:
            logger.warning("Dropping connection after failed send: %r", e)
            return False

    async def _drop(self, ws: WebSocket, lobby_name: str) -> None:
        self.disconnect(ws, lobby_name)
        with contextlib.suppress(Exception):
            await asyncio.wait_for(ws.close(code=1011), self.send_timeout)


# How long a lobby is kept after its last connection leaves, so a player
# whose connection dropped can come back to the same game and seat.
DEFAULT_RECONNECT_GRACE = 120.0
# How long a lobby created over REST is kept if nobody ever joins it.
DEFAULT_UNJOINED_TTL = 10 * 60.0


class LobbyService:
    """All lobbies by name, and when to forget them.

    A lobby is removed once it has had no live connection for
    `reconnect_grace` seconds (if anyone ever joined it) or `unjoined_ttl`
    seconds (if nobody did). Removal happens in sweep(), which runs lazily on
    listing / creating / joining and periodically (api.run_lobby_sweeper).
    `clock` is injectable so tests need not sleep.
    """

    def __init__(
        self,
        *,
        clock: Callable[[], float] = time.monotonic,
        reconnect_grace: float = DEFAULT_RECONNECT_GRACE,
        unjoined_ttl: float = DEFAULT_UNJOINED_TTL,
    ) -> None:
        self._lobbies: dict[str, Lobby] = {}
        self.clock = clock
        self.reconnect_grace = reconnect_grace
        self.unjoined_ttl = unjoined_ttl

    def is_expired(self, lobby: Lobby) -> bool:
        if lobby.empty_since is None:
            return False  # someone is connected
        ttl = self.reconnect_grace if lobby.ever_joined else self.unjoined_ttl
        return self.clock() - lobby.empty_since >= ttl

    def sweep(self) -> None:
        """Remove every expired lobby."""
        for name, lobby in list(self._lobbies.items()):
            if self.is_expired(lobby):
                self.remove(name)

    def __getitem__(self, name: str) -> Lobby:
        """Plain lookup; raises KeyError if missing (never creates)."""
        return self._lobbies[name]

    def create(self, name: str | None = None) -> Lobby:
        """Create a lobby. No name picks a free random one.

        Raises InvalidLobbyNameError for an unacceptable name and
        LobbyExistsError if the name is taken; an existing lobby is never replaced.
        """
        self.sweep()
        if name:
            if (problem := validate_lobby_name(name)) is not None:
                raise InvalidLobbyNameError(problem)
            if name in self._lobbies:
                raise LobbyExistsError(name)
            lobby_name = name
        else:
            lobby_name = self._free_random_name()
        return self._add(lobby_name)

    def get_or_create(self, name: str) -> Lobby:
        """Return the named lobby, creating it if missing (the WebSocket join path)."""
        self.sweep()
        lobby = self._lobbies.get(name)
        return lobby if lobby is not None else self._add(name)

    def _add(self, name: str) -> Lobby:
        lobby = Lobby(name, created_at=self.clock())
        self._lobbies[name] = lobby
        logger.info("Created lobby: %s", name)
        return lobby

    def _free_random_name(self) -> str:
        for _ in range(_RANDOM_NAME_ATTEMPTS):
            candidate = generate_lobby_name()
            if candidate not in self._lobbies:
                return candidate
        base = generate_lobby_name()
        suffix = 2
        while f"{base}-{suffix}" in self._lobbies:
            suffix += 1
        return f"{base}-{suffix}"

    def values(self) -> list[Lobby]:
        """Live lobbies (expired ones are swept first)."""
        self.sweep()
        return list(self._lobbies.values())

    def get(self, name: str) -> Lobby | None:
        """Plain lookup, no sweep (hot path: every move). Endpoints that
        report on a lobby call sweep() first."""
        return self._lobbies.get(name)

    def leave(self, lobby: Lobby, token: str | None) -> None:
        """One connection of `token` left `lobby`; an emptied lobby is kept
        for the reconnect grace period (see sweep)."""
        lobby.disconnect(token, now=self.clock())

    def remove(self, name: str) -> None:
        if self._lobbies.pop(name, None) is not None:
            logger.info("Destroyed lobby: %s", name)


class ChakesService:
    def __init__(self, lobbies: LobbyService):
        self._lobbies = lobbies

    def player_join(self, lobby_name: str, token: str | None = None) -> JoinResult:
        # Joining over the WebSocket is what brings a directly-opened lobby into existence.
        lobby = self._lobbies.get_or_create(lobby_name)
        color = lobby.connect(token)
        return JoinResult(lobby=lobby, token=token, color=color, game=lobby.game)

    def player_leave(self, join: JoinResult) -> None:
        """Undo player_join for one connection. The lobby, its game and its
        seats outlive an empty spell of up to the reconnect grace period."""
        self._lobbies.leave(join.lobby, join.token)

    def create_game(self, lobby_name: str, game_def: GameDef) -> ActiveGame:
        lobby = self._lobbies[lobby_name]  # KeyError if missing
        return lobby.create_game(game_def)

    def get_game(self, lobby_name: str, game_id: uuid.UUID) -> ActiveGame:
        lobby = self._lobbies.get(lobby_name)
        if lobby is None or not lobby.game or lobby.game.id != game_id:
            raise ValueError("Game not found")
        return lobby.game

    def move(
        self, lobby_name: str, game_id: uuid.UUID, move: MoveRequest, *, color: str
    ) -> ActiveGame | None:
        """Validate and apply a move on behalf of a connection seated as `color`,
        bumping the game version on success.

        Raises ValueError if the game is not found, and a MoveRejectedError
        subclass if the game is over, `color` does not own the piece on the
        source square (spectators own nothing), the promotion is not one of
        the game's promotion_pieces, or the engine fails unexpectedly (the
        board is then restored). Returns None for an illegal move (including
        an empty source).

        Deliberately does no snapshot / winner detection: that is the caller's
        job (see api._push_legal_moves), so the move path stays cheap.
        """
        game = self.get_game(lobby_name, game_id)
        if game.winner is not None:
            raise GameOverError(f"game is over ({game.winner})")
        src = EnginePos(move.src.x, move.src.y)
        dst = EnginePos(move.dst.x, move.dst.y)
        piece = game.state.piece_at(src)
        if piece is not None and piece.owner != _COLOR_PLAYERS.get(color):
            raise MoveNotAllowedError(
                f"{color} may not move {piece.owner.name.lower()}'s piece"
            )
        # An unknown name would make the engine rename the pawn and then fail
        # on piece_defs lookup, corrupting the board. "" means the default.
        if move.promotion and move.promotion not in game.promotion_pieces:
            raise InvalidPromotionError(f"cannot promote to {move.promotion!r}")
        # Cheap next to the engine's own legality check (one board copy per
        # candidate square), and lets an engine failure leave no trace.
        backup = deepcopy(game.state)
        try:
            game.state.move_piece(src, dst, info=move.promotion or "")
        except ValueError:
            return None  # illegal move: the engine rejects before mutating
        except Exception as e:
            game.state = backup
            logger.exception(
                "Engine failed on move %s->%s in lobby %r", src, dst, lobby_name
            )
            raise EngineError(str(e)) from e
        if (moved := game.state.piece_at(dst)) is not None:
            game.apply_cooldown_override(moved)  # e.g. after a promotion
        game.bump_version()
        return game
