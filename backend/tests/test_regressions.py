"""Regression tests for bugs found in review (one section per bug)."""

from typing import cast
from urllib.parse import quote

import pytest
from pydantic import ValidationError
from fastapi import WebSocket
from starlette.websockets import WebSocketDisconnect

import chakes.backend.api as api
from chakes.backend.messages import GameStateMessage
from chakes.backend.models import (
    ActiveGame,
    GameDef,
    Lobby,
    MoveRequest,
    Pos,
    compute_snapshot,
    summarize,
)
from chakes.backend.services import ChakesService, ConnectionManager, LobbyService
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


# ---------------------------------------------------------------------------
# Invalid game settings are rejected with 422 (never a 500 or a silent
# fallback); fractional cooldowns are kept.
# ---------------------------------------------------------------------------


def _start(client, body=None, content=None):
    client.post("/api/lobby", params={"name": "cfg"})
    kwargs = {"json": body} if content is None else {"content": content}
    if content is not None:
        kwargs["headers"] = {"content-type": "application/json"}
    return client.post("/api/lobby/cfg/game", **kwargs)


@pytest.mark.parametrize(
    "body",
    [
        {"game_type": "not-a-real-game"},
        {"cooldowns": {"Pawn": -1}},
        {"cooldowns": {"Pawn": 3600.5}},
        {"cooldowns": {"Pawn": 1e308}},
        {"cooldowns": {"Bogus": 1}},
        {"cooldowns": {"Archbishop": 1}},  # exists, but not in orthodox
        {"cooldowns": {"Pawn": "soon"}},
    ],
)
def test_invalid_game_settings_return_422(client, body):
    r = _start(client, body)
    assert r.status_code == 422
    assert client.get("/api/lobby/cfg").json()["game_id"] is None


@pytest.mark.parametrize("literal", ["NaN", "Infinity", "-Infinity"])
def test_non_finite_cooldown_returns_422(client, literal):
    r = _start(client, content='{"cooldowns": {"Pawn": %s}}' % literal)
    assert r.status_code == 422


def test_cooldowns_for_extra_pieces_of_the_game_type_are_accepted(client):
    r = _start(client, {"game_type": "knighted", "cooldowns": {"Archbishop": 0}})
    assert r.status_code == 200


def test_cooldown_bounds_are_inclusive(client):
    assert _start(client, {"cooldowns": {"Pawn": 0, "Queen": 3600}}).status_code == 200


def test_fractional_cooldown_is_kept(client):
    assert _start(client, {"cooldowns": {"Pawn": 0.5}}).status_code == 200
    entry = _lobby_entry(client, "cfg")
    pieces = {p["name"]: p["cooldown"] for p in entry["settings"]["pieces"]}
    assert pieces["Pawn"] == 0.5
    lobby = api.lobbies["cfg"]
    assert lobby.game is not None
    assert lobby.game.max_cooldowns["Pawn"] == 0.5
    pawns = [p for p in lobby.game.state.all_pieces() if p.name == "Pawn"]
    assert all(p.value == 0.5 for p in pawns)


def test_unknown_game_type_never_falls_back_to_orthodox():
    with pytest.raises(ValidationError):
        GameDef(game_type="nope")


def _promotion_game(cooldowns=None) -> tuple[ChakesService, ActiveGame]:
    lobbies = LobbyService()
    svc = ChakesService(lobbies)
    lobbies.create("promo")
    game = svc.create_game("promo", GameDef(cooldowns=cooldowns))
    board = Board()
    board.add_new_piece("King", Player.WHITE, EnginePos(4, 0))
    board.add_new_piece("King", Player.BLACK, EnginePos(7, 7))
    board.add_new_piece("Pawn", Player.WHITE, EnginePos(0, 6))
    game.state = board
    return svc, game


def test_promoted_piece_gets_the_configured_cooldown():
    svc, game = _promotion_game({"Queen": 7})
    move = MoveRequest(src=Pos(x=0, y=6), dst=Pos(x=0, y=7), promotion="Queen")
    assert svc.move("promo", game.id, move, color="white") is not None
    queen = game.state.piece_at(EnginePos(0, 7))
    assert queen is not None and queen.name == "Queen"
    assert queen.value == 7
