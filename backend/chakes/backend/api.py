import asyncio
import contextlib
import json
import logging
from collections.abc import Coroutine
from copy import deepcopy
from typing import Any

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from chakes.backend.messages import (
    AllLegalMovesMessage,
    GameStateMessage,
    LobbyJoinedMessage,
)
from chakes.backend.models import (
    ActiveGame,
    GameDef,
    MoveRequest,
    GAME_TYPES,
    INCOMING_ADAPTER,
    IncomingMessage,
    PingMessage,
    MoveMessage,
    LegalMovesMessage,
    compute_snapshot,
    game_type_piece_names,
    new_board,
    serialize_board,
    serialize_legal_moves,
    summarize,
    validate_lobby_name,
)
from chakes.engine.engine import piece_defs as engine_piece_defs
from chakes.backend.server_identity import SERVER_NAME
from chakes.backend.services import (
    ChakesService,
    ConnectionManager,
    InvalidLobbyNameError,
    JoinResult,
    LobbyExistsError,
    LobbyService,
    MoveRejectedError,
)
from chakes.backend.catalog import game_types_payload, piece_guide

router = APIRouter(prefix="/api")

lobbies = LobbyService()
connections = ConnectionManager()
chakes = ChakesService(lobbies)

logger = logging.getLogger(__name__)

# Strong references to in-flight background tasks: the event loop only keeps
# weak ones, so an unreferenced task can be garbage-collected mid-flight.
_background_tasks: set[asyncio.Task[None]] = set()


def _spawn(coro: Coroutine[Any, Any, None]) -> asyncio.Task[None]:
    task = asyncio.create_task(coro)
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)
    return task


# How often expired lobbies are swept in the background (they are also swept
# lazily whenever lobbies are listed, created or joined).
LOBBY_SWEEP_INTERVAL = 30.0


async def run_lobby_sweeper(interval: float = LOBBY_SWEEP_INTERVAL) -> None:
    """Sweep expired lobbies forever; started by the app's lifespan."""
    while True:
        await asyncio.sleep(interval)
        try:
            lobbies.sweep()
        except Exception:
            logger.exception("Lobby sweep failed")


async def drain_background_tasks() -> None:
    """Await all in-flight background tasks. For tests."""
    while _background_tasks:
        await asyncio.gather(*_background_tasks, return_exceptions=True)


# Games with a legal-moves push in flight -> whether moves were applied since
# it took its board copy ("dirty"). At most one computation runs per game.
_pushes_in_flight: dict[ActiveGame, bool] = {}


def _schedule_legal_moves_push(lobby_name: str, game: ActiveGame) -> None:
    """Make sure a legal-moves push for the game's current board will happen.

    Coalesces: while a computation is in flight, further moves only mark the
    game dirty, and the in-flight pusher runs once more when it finishes
    (its own result being stale by then, only a newly found winner from it
    is sent; see _push_legal_moves). So a burst of moves costs at most two
    computations instead of one per move.
    """
    if game in _pushes_in_flight:
        _pushes_in_flight[game] = True
        return
    _pushes_in_flight[game] = False
    _spawn(_legal_moves_pusher(lobby_name, game))


async def _legal_moves_pusher(lobby_name: str, game: ActiveGame) -> None:
    try:
        while True:
            _pushes_in_flight[game] = False
            await _push_legal_moves(lobby_name, game)
            if not _pushes_in_flight[game]:
                return
            lobby = lobbies.get(lobby_name)
            if lobby is None or lobby.game is not game:
                return
    finally:
        del _pushes_in_flight[game]


async def _push_legal_moves(lobby_name: str, game: ActiveGame) -> None:
    """Compute all legal moves off the event loop and broadcast them if still current.

    Runs on a deep copy of the board taken on the event loop, so moves applied
    meanwhile cannot race the computation. A winner found is always latched
    (even if the result is otherwise stale); the legal moves are only
    broadcast if no newer move has been applied and the lobby still runs
    this game.
    """
    try:
        version = game.version
        board = deepcopy(game.state)
        all_moves, winner = await asyncio.to_thread(compute_snapshot, board)
        newly_latched = game.record_winner(winner)
        lobby = lobbies.get(lobby_name)
        if lobby is None or lobby.game is not game:
            return
        if game.version != version:
            # Stale moves are dropped, but a winner only this task found must
            # still reach clients: a newer task may already have broadcast
            # without it. Empty legal_moves + stale version: clients apply the
            # winner and ignore the (absent) moves.
            if newly_latched:
                await connections.broadcast(
                    lobby_name,
                    AllLegalMovesMessage(
                        legal_moves={},
                        game_id=str(game.id),
                        version=version,
                        winner=game.winner,
                    ),
                )
            return
        await connections.broadcast(
            lobby_name,
            AllLegalMovesMessage(
                legal_moves=serialize_legal_moves(all_moves),
                game_id=str(game.id),
                version=version,
                winner=game.winner,
            ),
        )
    except Exception:
        logger.exception(
            "Legal-moves push failed for lobby %r, game %s", lobby_name, game.id
        )


async def _parse_incoming(ws: WebSocket, raw_text: str) -> IncomingMessage | None:
    try:
        data = json.loads(raw_text)
    except json.JSONDecodeError as e:
        await ws.send_json({"type": "error", "error": "invalid_json", "detail": str(e)})
        return None
    try:
        return INCOMING_ADAPTER.validate_python(data)
    except ValidationError as e:
        await ws.send_json(
            {
                "type": "error",
                "error": "invalid_message",
                "detail": e.errors(include_url=False),
            }
        )
        return None


@router.get("/server")
def server_info() -> dict[str, str]:
    return {"name": SERVER_NAME}


@router.get("/game-types")
def game_types_list() -> dict[str, Any]:
    return game_types_payload(GAME_TYPES)


def _known_game_type(game_type: str | None) -> str:
    """The requested game type for read-only catalogue endpoints, orthodox if absent or unknown."""
    return game_type if game_type in GAME_TYPES else "orthodox"


@router.get("/piece-defs")
def piece_defs_list(game_type: str | None = None) -> dict[str, Any]:
    names = game_type_piece_names(_known_game_type(game_type))
    return {
        "pieces": [
            {"name": n, "default_cooldown": engine_piece_defs[n][0]} for n in names
        ]
    }


@router.get("/lobby")
async def lobby_list() -> dict[str, Any]:
    return {
        "server_name": SERVER_NAME,
        "lobbies": [summarize(lob, SERVER_NAME) for lob in lobbies.values()],
    }


@router.post("/lobby")
async def lobby_create(name: str | None = None) -> dict[str, str]:
    try:
        lobby = lobbies.create(name)
    except InvalidLobbyNameError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except LobbyExistsError as e:
        raise HTTPException(
            status_code=409, detail=f"A lobby named {name!r} already exists."
        ) from e
    return {"lobby": lobby.name}


def _lobby_not_found(name: str) -> HTTPException:
    return HTTPException(status_code=404, detail=f"No lobby named {name!r}.")


@router.get("/lobby/{name}")
async def lobby_get(name: str) -> dict[str, str | None]:
    lobbies.sweep()
    lobby = lobbies.get(name)
    if lobby is None:
        raise _lobby_not_found(name)
    game_id = str(lobby.game.id) if lobby.game else None
    return {"name": lobby.name, "game_id": game_id}


@router.post("/lobby/{name}/game")
async def game_create(
    name: str, token: str | None = None, game_def: GameDef | None = None
) -> dict[str, str]:
    """Start the lobby's game, or a new one once the current game has ended.
    Only a seated player may do this: `token` must hold the white or black
    seat. A game in progress is never replaced (409)."""
    lobbies.sweep()
    lobby = lobbies.get(name)
    if lobby is None:
        raise _lobby_not_found(name)
    if not lobby.is_seated(token):
        raise HTTPException(
            status_code=403, detail="Only seated players can start a game."
        )
    if lobby.game_in_progress():
        raise HTTPException(
            status_code=409,
            detail="A game is in progress. A new one can start once it has ended.",
        )
    game = chakes.create_game(name, game_def or GameDef())
    await connections.broadcast(name, GameStateMessage.from_active_game(game))
    return {"game_id": str(game.id)}


# Moves are only accepted over the lobby WebSocket, where the sender's seat
# (colour) is known. There is deliberately no REST move endpoint.


async def _handle_ping(ws: WebSocket, msg: PingMessage) -> None:
    await ws.send_json({"type": "pong", "id": msg.id})


async def _handle_move(ws: WebSocket, lobby: str, color: str, msg: MoveMessage) -> None:
    move = MoveRequest(src=msg.src, dst=msg.dst, promotion=msg.promotion)
    client_move_id = msg.client_move_id
    try:
        game = chakes.move(lobby, msg.game_id, move, color=color)
    except MoveRejectedError as e:
        await ws.send_json(
            {
                "type": "move_result",
                "ok": False,
                "error": e.code,
                "client_move_id": client_move_id,
            }
        )
        return
    except ValueError:
        await ws.send_json(
            {
                "type": "move_result",
                "ok": False,
                "error": "game_not_found",
                "game_id": str(msg.game_id),
                "client_move_id": client_move_id,
            }
        )
        return
    if game is None:
        await ws.send_json(
            {
                "type": "move_result",
                "ok": False,
                "error": "illegal_move",
                "client_move_id": client_move_id,
            }
        )
    else:
        await ws.send_json(
            {"type": "move_result", "ok": True, "client_move_id": client_move_id}
        )
        await connections.broadcast(
            lobby,
            GameStateMessage.from_active_game(
                game, include_immutables=False, include_legal_moves=False
            ),
        )
        # Legal moves + winner detection are slow; compute them in the
        # background so this socket's receive loop is free right away.
        _schedule_legal_moves_push(lobby, game)


async def _handle_legal_moves(
    ws: WebSocket, lobby: str, msg: LegalMovesMessage
) -> None:
    try:
        game = chakes.get_game(lobby, msg.game_id)
    except ValueError:
        await ws.send_json(
            {
                "type": "legal_moves",
                "error": "game_not_found",
                "game_id": str(msg.game_id),
            }
        )
        return
    # Cheap: only this one piece's legal moves, on the current board.
    moves = game.get_legal_moves(msg.pos)
    await ws.send_json(
        {
            "type": "legal_moves",
            "game_id": str(game.id),
            "version": game.version,
            "pos": msg.pos.model_dump(),
            "moves": moves,
        }
    )


# Close code for a join the server refuses outright (e.g. an invalid lobby
# name). Clients treat 4000-4999 as terminal and do not reconnect.
WS_CLOSE_INVALID_LOBBY = 4400


async def _receive_text(ws: WebSocket) -> str | None:
    """Next text frame, or None for a binary frame (which clients must not send).

    Raises WebSocketDisconnect when the client goes away.
    """
    message = await ws.receive()
    if message["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(message.get("code", 1000), message.get("reason"))
    text = message.get("text")
    return text if isinstance(text, str) else None


@router.websocket("/lobby/{name}/ws")
async def lobby_ws(name: str, ws: WebSocket, token: str | None = None) -> None:
    if (problem := validate_lobby_name(name)) is not None:
        # Accept first so the browser sees our close code and reason instead
        # of a generic handshake failure. No lobby is created.
        await ws.accept()
        await ws.close(code=WS_CLOSE_INVALID_LOBBY, reason=problem)
        return
    await connections.accept(ws, name)
    # Everything after registration runs under try/finally: whatever ends the
    # connection (disconnect, a failed send, a bug), it must be unregistered,
    # or the lobby would count it forever and never be cleaned up.
    join: JoinResult | None = None
    try:
        join = chakes.player_join(name, token)
        await connections.send_to(ws, LobbyJoinedMessage(color=join.color))
        if join.game is not None:
            # Latch a winner this snapshot finds, so the joiner is never shown
            # a result the server would not yet enforce (moves, game_create).
            snapshot = join.game.snapshot()
            join.game.record_winner(snapshot[1])
            await connections.send_to(
                ws, GameStateMessage.from_active_game(join.game, snapshot=snapshot)
            )
        while True:
            raw = await _receive_text(ws)
            if raw is None:
                await ws.send_json(
                    {
                        "type": "error",
                        "error": "invalid_message",
                        "detail": "Binary frames are not supported; send JSON text.",
                    }
                )
                continue
            msg = await _parse_incoming(ws, raw)
            if msg is None:
                continue
            match msg:
                case PingMessage():
                    await _handle_ping(ws, msg)
                case MoveMessage():
                    await _handle_move(ws, name, join.color, msg)
                case LegalMovesMessage():
                    await _handle_legal_moves(ws, name, msg)
    except WebSocketDisconnect:
        pass
    except Exception:
        if connections.is_registered(ws, name):
            logger.exception("WebSocket handler for lobby %r failed", name)
        else:  # dropped by a failed broadcast; the error is just the aftermath
            logger.info("Dropped connection to lobby %r ended", name)
        with contextlib.suppress(Exception):
            await ws.close(code=1011)  # internal error; the client may reconnect
    finally:
        connections.disconnect(ws, name)
        if join is not None:
            chakes.player_leave(join)


# --- Game-setup catalogue (read-only) ---


@router.get("/piece-guide")
def piece_guide_list(game_type: str | None = None) -> dict[str, Any]:
    """Movement diagrams and rule notes for each piece of a game type."""
    return piece_guide(list(game_type_piece_names(_known_game_type(game_type))))


@router.get("/setup-preview")
def setup_preview(
    game_type: str | None = None, upside_down: bool = False
) -> dict[str, Any]:
    """Starting position as the game will be created, including the upside-down option."""
    state = new_board(_known_game_type(game_type), upside_down)
    return {
        "board": serialize_board(state),
        "size_x": state.size_x,
        "size_y": state.size_y,
    }
