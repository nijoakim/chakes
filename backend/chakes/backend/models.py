from __future__ import annotations

import math
import random
import uuid
from collections.abc import Callable
from datetime import datetime
from functools import cache
from collections import Counter
from typing import Annotated, Literal

from pydantic import BaseModel, Field, TypeAdapter, field_validator, model_validator

from chakes.engine.engine import (
    Board as GameState,
    Piece as EnginePiece,
    Pos as EnginePos,
    Player,
    piece_defs as engine_piece_defs,
)

GAME_TYPES: dict[str, tuple[str, Callable[[], GameState]]] = {
    "orthodox": ("Orthodox", GameState.orthodox),
    "chess960": ("Chess 960", GameState.chess960),
    "berolina": ("Berolina", GameState.berolina_chess),
    "anti_king": ("Anti-King", GameState.anti_king_chess),
    "knighted": ("Knighted", GameState.knighted_chess),
}


# --- Name generation ---

_ADJECTIVES = [
    "ardent",
    "bold",
    "calm",
    "deft",
    "eager",
    "fierce",
    "gentle",
    "hardy",
    "iron",
    "jolly",
    "keen",
    "lofty",
    "merry",
    "noble",
    "odd",
    "proud",
    "quick",
    "rustic",
    "sharp",
    "tidy",
    "unique",
    "vivid",
    "witty",
    "zesty",
]

_ANIMALS = [
    "aardvark",
    "badger",
    "cobra",
    "donkey",
    "eagle",
    "falcon",
    "gecko",
    "heron",
    "iguana",
    "jackal",
    "koala",
    "lemur",
    "moose",
    "newt",
    "otter",
    "panda",
    "quail",
    "raven",
    "sloth",
    "tiger",
    "urchin",
    "viper",
    "walrus",
    "yak",
    "zebra",
]


def generate_lobby_name() -> str:
    return f"{random.choice(_ADJECTIVES)}-{random.choice(_ANIMALS)}"


MAX_LOBBY_NAME_LENGTH = 40
_LOBBY_NAME_PUNCTUATION = frozenset(" _.-")


def validate_lobby_name(name: str) -> str | None:
    """Return why `name` is not an acceptable lobby name, or None if it is.

    Mirrors the frontend rule (lobbySummary.ts `validateLobbyName`): at most 40
    characters of letters, numbers, space, `-`, `_` and `.`. Additionally the
    name must not be blank or start/end with a space (the frontend trims),
    and must not be "." or "..".
    """
    if len(name) > MAX_LOBBY_NAME_LENGTH:
        return f"Lobby name must be at most {MAX_LOBBY_NAME_LENGTH} characters."
    if not name.strip() or name != name.strip():
        return "Lobby name must not be blank or start or end with a space."
    if not all(c.isalnum() or c in _LOBBY_NAME_PUNCTUATION for c in name):
        return "Lobby name may only contain letters, numbers, spaces, dashes, underscores and dots."
    if name in (".", ".."):
        # Browsers resolve these as URL dot segments (even percent-encoded),
        # so such a lobby could never be opened by link.
        return "Lobby name must not be '.' or '..'."
    return None


# --- Pydantic models (data transfer) ---


class Pos(BaseModel):
    x: int
    y: int


class MoveRequest(BaseModel):
    src: Pos
    dst: Pos
    promotion: str | None = None


# --- Incoming WebSocket message models ---


class PingMessage(BaseModel):
    type: Literal["ping"]
    id: str


class MoveMessage(BaseModel):
    type: Literal["move"]
    game_id: uuid.UUID
    src: Pos
    dst: Pos
    promotion: str | None = None
    client_move_id: str | None = None


class LegalMovesMessage(BaseModel):
    type: Literal["legal_moves"]
    game_id: uuid.UUID
    pos: Pos


IncomingMessage = Annotated[
    PingMessage | MoveMessage | LegalMovesMessage,
    Field(discriminator="type"),
]

INCOMING_ADAPTER: TypeAdapter[IncomingMessage] = TypeAdapter(IncomingMessage)


# Upper bound for a configured cooldown, in seconds (one hour). Anything longer
# would make a piece unusable for the rest of a game; it is almost certainly
# a typo or abuse.
MAX_COOLDOWN_SECONDS = 3600.0


class GameDef(BaseModel):
    """Settings for a new game (body of POST /api/lobby/{name}/game).

    Invalid settings fail validation (422 from the endpoint), never fall back.
    """

    # Per-piece-type cooldown override in seconds (fractions allowed), keyed by
    # names of pieces in this game type; 0 <= value <= MAX_COOLDOWN_SECONDS.
    cooldowns: dict[str, float] | None = None
    game_type: str = "orthodox"
    upside_down: bool = False

    @field_validator("game_type")
    @classmethod
    def _known_game_type(cls, value: str) -> str:
        if value not in GAME_TYPES:
            raise ValueError(
                f"Unknown game type {value!r}; expected one of {', '.join(GAME_TYPES)}."
            )
        return value

    @model_validator(mode="after")
    def _valid_cooldowns(self) -> GameDef:
        pieces = game_type_piece_names(self.game_type)
        for name, seconds in (self.cooldowns or {}).items():
            if name not in pieces:
                raise ValueError(
                    f"Unknown piece {name!r} in cooldowns for game type "
                    f"{self.game_type!r}; expected one of {', '.join(pieces)}."
                )
            if not (math.isfinite(seconds) and 0 <= seconds <= MAX_COOLDOWN_SECONDS):
                raise ValueError(
                    f"Cooldown for {name!r} must be between 0 and "
                    f"{MAX_COOLDOWN_SECONDS:g} seconds, got {seconds!r}."
                )
        return self


# --- Boards and piece names ---


def owner_name(player: Player) -> str:
    return "white" if player == Player.WHITE else "black"


def serialize_board(state: GameState) -> list[list[dict[str, str] | None]]:
    """Rows (y) of squares (x): {"name", "owner"} for a piece, None if empty."""
    return [
        [
            {"name": p.name, "owner": owner_name(p.owner)}
            if (p := state.piece_at(EnginePos(x, y)))
            else None
            for x in range(state.size_x)
        ]
        for y in range(state.size_y)
    ]


def piece_names_on(state: GameState) -> list[str]:
    """Distinct piece names on the board, in the engine's piece_defs order.

    (Board.all_pieces() is a set, so its order is not stable; the engine's
    table order is, and starts with the orthodox pieces.)
    """
    present = {piece.name for piece in state.all_pieces()}
    return [name for name in engine_piece_defs if name in present] + sorted(
        present - engine_piece_defs.keys()
    )


def new_board(game_type: str, upside_down: bool = False) -> GameState:
    """Starting position of `game_type` (which must be a GAME_TYPES key)."""
    state = GAME_TYPES[game_type][1]()
    if upside_down:
        state.upside_down()
    return state


@cache
def game_type_piece_names(game_type: str) -> tuple[str, ...]:
    """Distinct piece names of a game type's starting position (see piece_names_on).

    Cached: the set of pieces does not depend on the (possibly random) setup.
    """
    return tuple(piece_names_on(new_board(game_type)))


# The engine's royal pieces: they may not be captured and drive check /
# anti-check (Piece._legal_moves_special, Board.is_in_check, is_in_anti_check).
ROYAL_PIECES = frozenset({"King", "Anti-King"})
_PROMOTION_ORDER = ("Queen", "Rook", "Bishop", "Knight")


def is_pawn(name: str) -> bool:
    """The engine's own promotion rule: any piece with 'Pawn' in its name promotes."""
    return "Pawn" in name


def promotion_pieces(piece_names: list[str]) -> list[str]:
    """Pieces of a game a pawn may promote to, conventional ones first.

    The engine promotes to whatever piece_defs name it is given (Piece._move_special),
    so the choice is limited here to the game's own non-pawn, non-royal pieces:
    Queen, Rook, Bishop, Knight, then any others alphabetically.
    """
    candidates = {
        n
        for n in piece_names
        if n in engine_piece_defs and not is_pawn(n) and n not in ROYAL_PIECES
    }

    def rank(name: str) -> tuple[int, str]:
        order = _PROMOTION_ORDER.index(name) if name in _PROMOTION_ORDER else None
        return (len(_PROMOTION_ORDER) if order is None else order, name)

    return sorted(candidates, key=rank)


# --- Snapshot (pure functions of a Board, safe to run on a copy in a thread) ---


def winner_name(winner: Player) -> str:
    """Wire value of a decided game: "white", "black", or "draw" (Player.NEUTRAL)."""
    match winner:
        case Player.WHITE:
            return "white"
        case Player.BLACK:
            return "black"
        case _:
            return "draw"


def serialize_legal_moves(
    all_moves: dict[EnginePos, set[EnginePos]],
) -> dict[str, list[list[int]]]:
    return {
        f"{src.x},{src.y}": sorted([p.x, p.y] for p in dests)
        for src, dests in all_moves.items()
    }


def _winner_from(
    board: GameState, all_moves: dict[EnginePos, set[EnginePos]]
) -> Player | None:
    for player in (Player.WHITE, Player.BLACK):
        player_dests: set[EnginePos] = set()
        for src, dests in all_moves.items():
            piece = board.piece_at(src)
            if piece is not None and piece.owner == player:
                player_dests |= dests
        if player_dests == set():
            if not board.is_in_check(player) and not board.is_in_anti_check(player):
                return Player.NEUTRAL
            return player.other()
    return None


def compute_snapshot(
    board: GameState,
) -> tuple[dict[EnginePos, set[EnginePos]], Player | None]:
    """All legal moves plus the winner they imply. Reads only `board`."""
    all_moves = board.all_legal_moves()
    return all_moves, _winner_from(board, all_moves)


# --- Internal state ---


class ActiveGame:
    def __init__(self, game_def: GameDef):
        self.id = uuid.uuid4()
        self.state = new_board(game_def.game_type, game_def.upside_down)
        self.game_def = game_def
        self.timestamp_start = datetime.now()
        self.timestamp_end: datetime | None = None
        self.winner: str | None = None  # latched by record_winner() once decided
        # Bumped on every applied move; lets clients and background snapshot
        # tasks tell which board a legal-move result belongs to.
        self.version: int = 0

        for piece in self.state.all_pieces():
            self.apply_cooldown_override(piece)

        # Immutable per game: fixed at creation (promotions may later add or
        # remove names on the board, but the game's piece set does not change).
        self.piece_names: list[str] = piece_names_on(self.state)
        self.promotion_pieces: list[str] = promotion_pieces(self.piece_names)
        overrides = game_def.cooldowns or {}
        self.max_cooldowns: dict[str, float] = {
            name: float(overrides.get(name, engine_piece_defs[name][0]))
            for name in self.piece_names
        }

    def apply_cooldown_override(self, piece: EnginePiece) -> None:
        """Give `piece` this game's configured cooldown for its type, if any.

        Needed at creation and again after a promotion, where the engine
        resets the promoted piece's cooldown to its piece_defs default.
        """
        seconds = (self.game_def.cooldowns or {}).get(piece.name)
        if seconds is not None:
            # Piece.value is annotated int, but the engine only uses it in float
            # arithmetic (Piece.get_cooldown), so fractional seconds work.
            piece.value = seconds  # type: ignore[assignment]  # ty: ignore[invalid-assignment]

    def _get_piece(self, pos: Pos) -> EnginePiece | None:
        return self.state.piece_at(EnginePos(pos.x, pos.y))

    def serialize_board(self) -> list[list[dict[str, str] | None]]:
        return serialize_board(self.state)

    def serialize_cooldowns(self) -> list[list[float]]:
        return [
            [
                p.get_cooldown() if (p := self._get_piece(Pos(x=c, y=r))) else 0.0
                for c in range(self.state.size_x)
            ]
            for r in range(self.state.size_y)
        ]

    def snapshot(self) -> tuple[dict[EnginePos, set[EnginePos]], "Player | None"]:
        return compute_snapshot(self.state)

    def bump_version(self) -> int:
        self.version += 1
        return self.version

    def record_winner(self, winner: "Player | None") -> bool:
        """Latch the first decided winner; later results never overwrite it.

        Returns True only if this call latched it.
        """
        if winner is None or self.winner is not None:
            return False
        self.winner = winner_name(winner)
        self.timestamp_end = datetime.now()
        return True

    def get_legal_moves(self, pos: Pos) -> list[list[int]]:
        piece = self._get_piece(pos)
        if piece is None:
            return []
        engine_moves = piece.legal_moves()
        return [[p.x, p.y] for p in engine_moves]


class Lobby:
    """A named room: at most one game, two seats bound to session tokens, and
    a count of live connections per token (kept in step by the WebSocket
    handler through connect() / disconnect())."""

    _SLOTS = ("white", "black")

    def __init__(self, name: str, created_at: float = 0.0):
        self.name = name
        self.game: ActiveGame | None = None
        self._seats: dict[str, str] = {}  # colour -> token holding it
        # token (None: anonymous) -> number of live connections
        self._live: Counter[str | None] = Counter()
        # Lifecycle (see LobbyService.sweep), in the LobbyService clock's units.
        self.created_at = created_at
        self.ever_joined = False
        self.empty_since: float | None = created_at  # None while connected

    def color_of(self, token: str | None) -> str:
        """The seat `token` holds, or "spectator"."""
        if token:
            for color, holder in self._seats.items():
                if holder == token:
                    return color
        return "spectator"

    def is_seated(self, token: str | None) -> bool:
        return self.color_of(token) != "spectator"

    def game_in_progress(self) -> bool:
        return self.game is not None and self.game.winner is None

    def assign_color(self, token: str | None) -> str:
        """Seat `token` if it has no seat yet and one is available.

        Seats are bound to a session token so a player can rejoin. A join
        without a token can never be recognised again, so it only watches:
        handing it a seat would let anyone take over an unclaimed colour.
        A seat whose holder has no live connection may go to someone else,
        but only while no game is in progress: during a game it stays
        reserved for its holder.
        """
        if not token:
            return "spectator"
        if (color := self.color_of(token)) != "spectator":
            return color
        free = [c for c in self._SLOTS if c not in self._seats]
        if not free and not self.game_in_progress():
            free = [c for c in self._SLOTS if self._live[self._seats[c]] == 0]
        if not free:
            return "spectator"
        self._seats[free[0]] = token
        return free[0]

    def connect(self, token: str | None) -> str:
        """Register a live connection for `token` and return its colour."""
        color = self.assign_color(token)
        self._live[token or None] += 1
        self.ever_joined = True
        self.empty_since = None
        return color

    def disconnect(self, token: str | None, now: float = 0.0) -> None:
        """Unregister one live connection of `token` (seats are kept).

        `now` is recorded as the moment the lobby became empty, if it did.
        """
        key = token or None
        if self._live[key] > 1:
            self._live[key] -= 1
        else:
            self._live.pop(key, None)
        if not self._live and self.empty_since is None:
            self.empty_since = now

    def connection_count(self) -> int:
        return sum(self._live.values())

    def players_online(self) -> int:
        """Seats whose holder has at least one live connection."""
        return sum(1 for token in self._seats.values() if self._live[token] > 0)

    def spectators_online(self) -> int:
        """Live connections of tokens holding no seat (a player's extra tabs
        count as that player, not as spectators)."""
        holders = set(self._seats.values())
        return sum(n for token, n in self._live.items() if token not in holders)

    def create_game(self, game_def: GameDef) -> ActiveGame:
        self.game = ActiveGame(game_def)
        return self.game


# --- Lobby summary (for list endpoint) ---


class PieceCooldown(BaseModel):
    name: str
    cooldown: float


class GameSettingsSummary(BaseModel):
    game_type_id: str
    game_type_label: str
    pieces: list[PieceCooldown]
    upside_down: bool


class LobbySummary(BaseModel):
    name: str
    server_name: str
    state: Literal["waiting", "in_progress", "ended"]
    players: int
    spectators: int
    settings: GameSettingsSummary | None


def summarize(lobby: Lobby, server_name: str) -> LobbySummary:
    game = lobby.game
    if game is None:
        state: Literal["waiting", "in_progress", "ended"] = "waiting"
    elif game.winner is None:
        state = "in_progress"
    else:
        state = "ended"

    settings: GameSettingsSummary | None = None
    if game is not None:
        gd = game.game_def
        game_type_id = gd.game_type
        game_type_label = GAME_TYPES.get(game_type_id, ("Unknown", None))[0]
        pieces = [
            PieceCooldown(name=n, cooldown=c) for n, c in game.max_cooldowns.items()
        ]
        settings = GameSettingsSummary(
            game_type_id=game_type_id,
            game_type_label=game_type_label,
            pieces=pieces,
            upside_down=gd.upside_down,
        )

    return LobbySummary(
        name=lobby.name,
        server_name=server_name,
        state=state,
        players=lobby.players_online(),
        spectators=lobby.spectators_online(),
        settings=settings,
    )
