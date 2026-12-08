"""Move → board broadcast → background legal-moves push (versioned)."""

import asyncio
import json
import logging
import threading
import uuid
from typing import Any, cast

from fastapi import WebSocket

import chakes.backend.api as api
from chakes.backend.models import (
    ActiveGame,
    GameDef,
    MoveMessage,
    Pos,
    compute_snapshot,
)
from chakes.engine.engine import Player


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


class _RecordingWS:
    """Stands in for both the mover's socket (send_json) and broadcast targets (send_text)."""

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    async def send_json(self, data: dict[str, Any]) -> None:
        self.sent.append(data)

    async def send_text(self, payload: str) -> None:
        self.sent.append(json.loads(payload))


def _setup_lobby(name: str = "room") -> tuple[_RecordingWS, ActiveGame]:
    lobby = api.lobbies.create(name)
    game = api.chakes.create_game(name, GameDef())
    ws = _RecordingWS()
    api.connections._connections[name] = cast(list[WebSocket], [ws])
    assert lobby.game is game
    return ws, game


def _move_msg(
    game_id: uuid.UUID, src: tuple[int, int], dst: tuple[int, int]
) -> MoveMessage:
    return MoveMessage(
        type="move",
        game_id=game_id,
        src=Pos(x=src[0], y=src[1]),
        dst=Pos(x=dst[0], y=dst[1]),
        client_move_id="cm",
    )


def _ws_move(ws, game_id: str, src: tuple[int, int], dst: tuple[int, int]) -> None:
    ws.send_json(
        {
            "type": "move",
            "game_id": game_id,
            "src": {"x": src[0], "y": src[1]},
            "dst": {"x": dst[0], "y": dst[1]},
            "client_move_id": f"{src}-{dst}",
        }
    )


def _join(ws_connect, lobby_name: str):
    ws = ws_connect(lobby_name, token="tok-white")
    assert ws.receive_json() == {"color": "white"}
    state = ws.receive_json()
    return ws, state


# Fool's mate: f2→f3, e7→e5, g2→g4, d8→h4#
_FOOLS_MATE = [((5, 1), (5, 2)), ((4, 6), (4, 4)), ((6, 1), (6, 3)), ((3, 7), (7, 3))]


# ---------------------------------------------------------------------------
# Over a real WebSocket (TestClient). receive_json() blocks until the next
# message, so no sleeping is needed: each step reads exactly what it expects.
# ---------------------------------------------------------------------------


def test_join_state_includes_version_and_legal_moves(ws_connect, lobby_with_game):
    name, game_id = lobby_with_game
    _, state = _join(ws_connect, name)
    assert state["game_id"] == game_id
    assert state["version"] == 0
    assert "4,1" in state["legal_moves"]


def test_move_sends_result_then_board_then_versioned_legal_moves(
    ws_connect, lobby_with_game
):
    name, game_id = lobby_with_game
    ws, _ = _join(ws_connect, name)

    _ws_move(ws, game_id, (4, 1), (4, 3))

    result = ws.receive_json()
    assert result["type"] == "move_result" and result["ok"] is True

    board = ws.receive_json()
    assert "board" in board
    assert board["version"] == 1
    assert "legal_moves" not in board
    assert "winner" not in board

    push = ws.receive_json()
    assert "board" not in push
    assert push["version"] == 1
    assert push["game_id"] == game_id
    assert "winner" not in push  # exclude_none
    assert "4,3" in push["legal_moves"]
    assert "4,1" not in push["legal_moves"]


def test_per_square_legal_moves_reply_includes_version(ws_connect, lobby_with_game):
    name, game_id = lobby_with_game
    ws, _ = _join(ws_connect, name)

    ws.send_json({"type": "legal_moves", "game_id": game_id, "pos": {"x": 4, "y": 1}})
    reply = ws.receive_json()
    assert reply["type"] == "legal_moves"
    assert reply["version"] == 0
    assert reply["game_id"] == game_id
    assert reply["pos"] == {"x": 4, "y": 1}
    assert sorted(reply["moves"]) == [[4, 2], [4, 3]]

    _ws_move(ws, game_id, (4, 1), (4, 3))
    for _ in range(3):  # move_result, board, legal-moves push
        ws.receive_json()

    ws.send_json({"type": "legal_moves", "game_id": game_id, "pos": {"x": 4, "y": 3}})
    reply = ws.receive_json()
    assert reply["version"] == 1
    assert reply["moves"] == [[4, 4]]


def test_checkmate_winner_arrives_on_legal_moves_push(
    client, ws_connect, lobby_with_game
):
    name, game_id = lobby_with_game
    white, _ = _join(ws_connect, name)
    black = ws_connect(name, token="tok-black")
    assert black.receive_json() == {"color": "black"}
    black.receive_json()  # join state

    # Each side moves its own pieces (the server rejects anything else).
    for i, (src, dst) in enumerate(_FOOLS_MATE, start=1):
        mover, other = (white, black) if i % 2 == 1 else (black, white)
        _ws_move(mover, game_id, src, dst)
        assert mover.receive_json()["ok"] is True
        board = mover.receive_json()
        push = mover.receive_json()
        assert board["version"] == push["version"] == i
        assert other.receive_json()["version"] == i  # board
        assert other.receive_json()["version"] == i  # legal-moves push

    assert "winner" not in board  # board is broadcast before winner detection
    assert push["winner"] == "black"

    entry = next(
        e for e in client.get("/api/lobby").json()["lobbies"] if e["name"] == name
    )
    assert entry["state"] == "ended"


# ---------------------------------------------------------------------------
# Background task, driven directly (deterministic: tasks are awaited)
# ---------------------------------------------------------------------------


async def test_handle_move_returns_before_snapshot_finishes(monkeypatch):
    ws, game = _setup_lobby()
    release = threading.Event()

    def gated(board):
        release.wait(timeout=5)
        return compute_snapshot(board)

    monkeypatch.setattr(api, "compute_snapshot", gated)

    await api._handle_move(
        cast(WebSocket, ws), "room", "white", _move_msg(game.id, (4, 1), (4, 3))
    )

    # Handler returned with the snapshot still blocked: result + board only.
    assert [m.get("type") for m in ws.sent] == ["move_result", None]
    assert "board" in ws.sent[1]
    assert len(api._background_tasks) == 1

    release.set()
    await api.drain_background_tasks()
    assert not api._background_tasks
    assert ws.sent[2]["version"] == 1
    assert "legal_moves" in ws.sent[2]


async def test_burst_of_moves_is_coalesced_into_one_rerun(monkeypatch):
    ws, game = _setup_lobby()
    release = threading.Event()
    calls: list[int] = []

    def gated(board):
        calls.append(len(calls))
        if len(calls) == 1:
            release.wait(timeout=5)
        return compute_snapshot(board)

    monkeypatch.setattr(api, "compute_snapshot", gated)
    for src, dst in [((4, 1), (4, 3)), ((3, 1), (3, 3)), ((6, 0), (5, 2))]:
        await api._handle_move(
            cast(WebSocket, ws), "room", "white", _move_msg(game.id, src, dst)
        )
    assert game.version == 3
    assert len(api._background_tasks) == 1  # one pusher, no task per move

    release.set()
    await api.drain_background_tasks()

    assert len(calls) == 2  # the in-flight run (stale) + one re-run
    pushes = [m for m in ws.sent if "legal_moves" in m and "board" not in m]
    assert [p["version"] for p in pushes] == [3]  # stale result not broadcast
    assert "5,2" in pushes[0]["legal_moves"]
    assert not api._pushes_in_flight


async def test_pusher_stops_rerunning_when_lobby_has_new_game(monkeypatch):
    ws, game = _setup_lobby()
    calls: list[int] = []

    def replaced(board):
        calls.append(1)
        api._pushes_in_flight[game] = True  # a move landed meanwhile
        api.chakes.create_game("room", GameDef())
        return compute_snapshot(board)

    monkeypatch.setattr(api, "compute_snapshot", replaced)
    api._schedule_legal_moves_push("room", game)
    await api.drain_background_tasks()
    assert calls == [1]
    assert ws.sent == []


async def test_superseded_snapshot_is_dropped(monkeypatch):
    ws, game = _setup_lobby()

    def superseded(board):
        moves, _ = compute_snapshot(board)
        game.version += 1  # a newer move landed while we were computing
        return moves, None

    monkeypatch.setattr(api, "compute_snapshot", superseded)
    await api._push_legal_moves("room", game)
    assert ws.sent == []


async def test_superseded_snapshot_latches_winner_and_sends_it_without_moves(
    monkeypatch,
):
    ws, game = _setup_lobby()

    def superseded(board):
        moves, _ = compute_snapshot(board)
        game.version += 1
        return moves, Player.WHITE

    monkeypatch.setattr(api, "compute_snapshot", superseded)
    await api._push_legal_moves("room", game)

    assert game.winner == "white"
    assert game.timestamp_end is not None
    assert ws.sent == [
        {"legal_moves": {}, "game_id": str(game.id), "version": 0, "winner": "white"}
    ]


async def test_superseded_snapshot_does_not_resend_already_latched_winner(monkeypatch):
    ws, game = _setup_lobby()
    game.record_winner(Player.WHITE)

    def superseded(board):
        moves, _ = compute_snapshot(board)
        game.version += 1
        return moves, Player.WHITE

    monkeypatch.setattr(api, "compute_snapshot", superseded)
    await api._push_legal_moves("room", game)
    assert ws.sent == []


async def test_winner_from_slower_stale_task_is_still_broadcast(monkeypatch):
    # Task for version N finds the winner but finishes after the task for N+1,
    # which already broadcast its moves without a winner.
    ws, game = _setup_lobby()
    game.version = 1
    n_entered = threading.Event()
    release_n = threading.Event()

    def snapshot(board):
        moves, _ = compute_snapshot(board)
        if not n_entered.is_set():  # first call: task N
            n_entered.set()
            assert release_n.wait(timeout=5)
            return moves, Player.WHITE
        return moves, None  # task N+1

    monkeypatch.setattr(api, "compute_snapshot", snapshot)

    api._spawn(api._push_legal_moves("room", game))
    await asyncio.to_thread(n_entered.wait, 5)  # N recorded version 1 and is computing
    game.version = 2  # move N+1 applied
    await api._push_legal_moves("room", game)  # N+1 completes first

    assert len(ws.sent) == 1
    assert ws.sent[0]["version"] == 2
    assert ws.sent[0]["legal_moves"]
    assert "winner" not in ws.sent[0]

    release_n.set()
    await api.drain_background_tasks()

    assert game.winner == "white"
    assert len(ws.sent) == 2
    assert ws.sent[1] == {
        "legal_moves": {},
        "game_id": str(game.id),
        "version": 1,
        "winner": "white",
    }


async def test_snapshot_dropped_when_lobby_has_new_game(monkeypatch):
    ws, game = _setup_lobby()

    def replaced(board):
        api.chakes.create_game("room", GameDef())
        return compute_snapshot(board)

    monkeypatch.setattr(api, "compute_snapshot", replaced)
    await api._push_legal_moves("room", game)
    assert ws.sent == []


async def test_snapshot_dropped_when_lobby_removed(monkeypatch):
    ws, game = _setup_lobby()

    def removed(board):
        api.lobbies.remove("room")
        return compute_snapshot(board)

    monkeypatch.setattr(api, "compute_snapshot", removed)
    await api._push_legal_moves("room", game)
    assert ws.sent == []


async def test_snapshot_runs_on_a_copy_of_the_board(monkeypatch):
    _, game = _setup_lobby()
    seen = []

    def spy(board):
        seen.append(board)
        return compute_snapshot(board)

    monkeypatch.setattr(api, "compute_snapshot", spy)
    await api._push_legal_moves("room", game)
    assert seen and seen[0] is not game.state


async def test_current_snapshot_is_broadcast_with_version_and_winner(monkeypatch):
    ws, game = _setup_lobby()
    game.version = 7
    monkeypatch.setattr(
        api,
        "compute_snapshot",
        lambda board: (compute_snapshot(board)[0], Player.BLACK),
    )
    await api._push_legal_moves("room", game)
    assert len(ws.sent) == 1
    assert ws.sent[0]["version"] == 7
    assert ws.sent[0]["winner"] == "black"
    assert "4,1" in ws.sent[0]["legal_moves"]


async def test_background_task_exception_is_logged(monkeypatch, caplog):
    ws, game = _setup_lobby()

    def broken(board):
        raise RuntimeError("engine exploded")

    monkeypatch.setattr(api, "compute_snapshot", broken)
    with caplog.at_level(logging.ERROR, logger="chakes.backend.api"):
        await api._handle_move(
            cast(WebSocket, ws), "room", "white", _move_msg(game.id, (4, 1), (4, 3))
        )
        await api.drain_background_tasks()

    errors = [r for r in caplog.records if r.levelno == logging.ERROR and r.exc_info]
    assert len(errors) == 1
    assert isinstance(errors[0].exc_info[1], RuntimeError)
    assert len(ws.sent) == 2  # move_result + board, no push
