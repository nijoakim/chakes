"""Regression tests for bugs found in review (one section per bug)."""

from typing import cast
from urllib.parse import quote

import pytest
from fastapi import WebSocket
from starlette.websockets import WebSocketDisconnect

import chakes.backend.api as api
from chakes.backend.messages import GameStateMessage
from chakes.backend.models import (
    ActiveGame,
    GameDef,
    Lobby,
    compute_snapshot,
    summarize,
)
from chakes.backend.services import ConnectionManager
from chakes.engine.engine import Board, Player, Pos as EnginePos


def _lobby_entry(client, name):
    lobbies = client.get("/api/lobby").json()["lobbies"]
    return next((e for e in lobbies if e["name"] == name), None)


# ---------------------------------------------------------------------------
# Binary frames get an error reply instead of killing the handler, and the
# connection is always unregistered however the handler ends.
# ---------------------------------------------------------------------------


def test_binary_frame_gets_invalid_message_error_and_connection_survives(client):
    client.post("/api/lobby", params={"name": "bin"})
    with client.websocket_connect("/api/lobby/bin/ws?token=t") as ws:
        assert ws.receive_json() == {"color": "white"}
        ws.send_bytes(b"\x00\x01")
        err = ws.receive_json()
        assert err["type"] == "error"
        assert err["error"] == "invalid_message"
        ws.send_json({"type": "ping", "id": "p"})
        assert ws.receive_json() == {"type": "pong", "id": "p"}
    assert api.connections.connection_count("bin") == 0


def test_connection_is_unregistered_when_handler_raises(client, monkeypatch):
    async def broken(ws, msg):
        raise RuntimeError("handler bug")

    monkeypatch.setattr(api, "_handle_ping", broken)
    with client.websocket_connect("/api/lobby/crash/ws?token=t") as ws:
        assert ws.receive_json() == {"color": "white"}
        assert api.connections.connection_count("crash") == 1
        ws.send_json({"type": "ping", "id": "p"})
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    assert api.connections.connection_count("crash") == 0


def test_disconnect_of_unregistered_socket_is_a_noop():
    api.connections.disconnect(cast(WebSocket, object()), "nowhere")


# ---------------------------------------------------------------------------
# A WebSocket join to an invalid lobby name is closed with 4400 and creates
# nothing.
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("bad", ["x" * 41, "<script>", " padded", "semi;colon"])
def test_ws_join_with_invalid_lobby_name_is_closed_with_4400(client, bad):
    with client.websocket_connect(f"/api/lobby/{quote(bad)}/ws?token=t") as ws:
        with pytest.raises(WebSocketDisconnect) as excinfo:
            ws.receive_json()
    assert excinfo.value.code == 4400
    assert excinfo.value.reason
    assert api.lobbies.get(bad) is None
    assert client.get("/api/lobby").json()["lobbies"] == []
    assert api.connections.connection_count(bad) == 0


# ---------------------------------------------------------------------------
# A draw (engine winner Player.NEUTRAL) is reported as "draw", not "black".
# ---------------------------------------------------------------------------


def _stalemate_board() -> Board:
    # White king a1 has no legal move and is not in check.
    board = Board()
    board.add_new_piece("King", Player.WHITE, EnginePos(0, 0))
    board.add_new_piece("Queen", Player.BLACK, EnginePos(1, 2))
    board.add_new_piece("King", Player.BLACK, EnginePos(2, 2))
    return board


def _drawn_game() -> ActiveGame:
    game = ActiveGame(GameDef())
    game.state = _stalemate_board()
    return game


def test_stalemate_snapshot_is_neutral():
    assert compute_snapshot(_stalemate_board())[1] == Player.NEUTRAL


def test_draw_serializes_as_draw_in_game_state():
    msg = GameStateMessage.from_active_game(_drawn_game())
    assert msg.winner == "draw"
    assert '"winner":"draw"' in msg.model_dump_json(exclude_none=True)


def test_draw_is_latched_as_draw():
    game = _drawn_game()
    assert game.record_winner(compute_snapshot(game.state)[1])
    assert game.winner == "draw"


async def test_draw_is_pushed_as_draw_with_legal_moves(monkeypatch):
    lobby = api.lobbies.create("draw")
    game = lobby.create_game(GameDef())
    game.state = _stalemate_board()
    sent: list[str] = []

    class _WS:
        async def send_text(self, payload: str) -> None:
            sent.append(payload)

    api.connections._connections["draw"] = [cast(WebSocket, _WS())]
    await api._push_legal_moves("draw", game)
    assert len(sent) == 1 and '"winner":"draw"' in sent[0]


def test_drawn_game_lobby_state_is_ended():
    lobby = Lobby("drawn")
    game = lobby.create_game(GameDef())
    game.record_winner(Player.NEUTRAL)
    assert summarize(lobby, ConnectionManager(), "srv").state == "ended"
