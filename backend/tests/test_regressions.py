"""Regression tests for bugs found in review (one section per bug)."""

import asyncio
import logging
from typing import cast
from urllib.parse import quote

import pytest
from pydantic import BaseModel, ValidationError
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
from chakes.backend.services import (
    ChakesService,
    ConnectionManager,
    EngineError,
    InvalidPromotionError,
    LobbyService,
)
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
    assert summarize(lobby, "srv").state == "ended"


# ---------------------------------------------------------------------------
# Invalid game settings are rejected with 422 (never a 500 or a silent
# fallback); fractional cooldowns are kept.
# ---------------------------------------------------------------------------


def _start(client, body=None, content=None):
    client.post("/api/lobby", params={"name": "cfg"})
    api.lobbies["cfg"].assign_color("tok-white")
    url, params = "/api/lobby/cfg/game", {"token": "tok-white"}
    if content is None:
        return client.post(url, params=params, json=body)
    headers = {"content-type": "application/json"}
    return client.post(url, params=params, content=content, headers=headers)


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


# ---------------------------------------------------------------------------
# Moves after the game is decided are rejected with game_over.
# ---------------------------------------------------------------------------


def _start_game(client, name: str, token: str = "tok-white") -> str:
    r = client.post(f"/api/lobby/{name}/game", params={"token": token})
    assert r.status_code == 200, r.text
    game_id: str = r.json()["game_id"]
    return game_id


@pytest.mark.parametrize("winner", [Player.WHITE, Player.NEUTRAL])
def test_move_after_game_over_is_rejected(client, seated, ws_move, winner):
    client.post("/api/lobby", params={"name": "over"})
    white, _ = seated("over")
    game_id = _start_game(client, "over")
    game = api.lobbies["over"].game
    assert game is not None
    game.record_winner(winner)

    result = ws_move(white, game_id, (4, 1), (4, 3))

    assert result == {
        "type": "move_result",
        "ok": False,
        "error": "game_over",
        "client_move_id": None,
    }
    assert game.state.piece_at(EnginePos(4, 1)) is not None
    assert game.state.piece_at(EnginePos(4, 3)) is None
    assert game.version == 0


# ---------------------------------------------------------------------------
# Promotion: the server lists the promotable pieces and rejects anything else
# (a bogus name used to corrupt the board and break serialization).
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("game_type", "expected"),
    [
        ("orthodox", ["Queen", "Rook", "Bishop", "Knight"]),
        ("chess960", ["Queen", "Rook", "Bishop", "Knight"]),
        ("berolina", ["Queen", "Rook", "Bishop", "Knight"]),
        ("anti_king", ["Queen", "Rook", "Bishop", "Knight"]),
        ("knighted", ["Queen", "Rook", "Bishop", "Knight", "Archbishop", "Chancellor"]),
    ],
)
def test_promotion_pieces_per_game_type(game_type, expected):
    game = ActiveGame(GameDef(game_type=game_type))
    assert game.promotion_pieces == expected
    msg = GameStateMessage.from_active_game(game)
    assert msg.promotion_pieces == expected


def test_promotion_pieces_only_sent_with_immutables():
    game = ActiveGame(GameDef())
    msg = GameStateMessage.from_active_game(
        game, include_immutables=False, include_legal_moves=False
    )
    assert "promotion_pieces" not in msg.model_dump(exclude_none=True)


@pytest.mark.parametrize(
    "bad", ["Bogus", "King", "Anti-King", "Pawn", "Berolina Pawn", "Archbishop"]
)
def test_invalid_promotion_is_rejected_and_board_untouched(bad):
    svc, game = _promotion_game()
    move = MoveRequest(src=Pos(x=0, y=6), dst=Pos(x=0, y=7), promotion=bad)
    with pytest.raises(InvalidPromotionError):
        svc.move("promo", game.id, move, color="white")
    pawn = game.state.piece_at(EnginePos(0, 6))
    assert pawn is not None and pawn.name == "Pawn"
    assert game.version == 0
    GameStateMessage.from_active_game(game).model_dump_json()  # still serializes


@pytest.mark.parametrize(
    ("promotion", "expected"), [("Rook", "Rook"), ("Knight", "Knight"), ("", "Queen")]
)
def test_valid_promotion_is_applied(promotion, expected):
    svc, game = _promotion_game()
    move = MoveRequest(src=Pos(x=0, y=6), dst=Pos(x=0, y=7), promotion=promotion)
    assert svc.move("promo", game.id, move, color="white") is game
    promoted = game.state.piece_at(EnginePos(0, 7))
    assert promoted is not None and promoted.name == expected


def test_ws_invalid_promotion_reply(client, seated):
    client.post("/api/lobby", params={"name": "promo-ws"})
    white, _ = seated("promo-ws")
    game_id = _start_game(client, "promo-ws")
    white.receive_json()  # game state broadcast
    white.send_json(
        {
            "type": "move",
            "game_id": game_id,
            "src": {"x": 4, "y": 1},
            "dst": {"x": 4, "y": 3},
            "promotion": "Bogus",
            "client_move_id": "c1",
        }
    )
    assert white.receive_json() == {
        "type": "move_result",
        "ok": False,
        "error": "invalid_promotion",
        "client_move_id": "c1",
    }
    assert client.get("/api/lobby").status_code == 200


# ---------------------------------------------------------------------------
# An unexpected engine exception is reported as engine_error and the board
# is restored.
# ---------------------------------------------------------------------------


def test_engine_exception_is_reported_and_board_restored(caplog, monkeypatch):
    svc, game = _promotion_game()

    def broken(src, dst, info=""):
        game.state.remove_piece_at(src)  # mutate, then fail half-way
        raise KeyError("engine bug")

    monkeypatch.setattr(game.state, "move_piece", broken)
    move = MoveRequest(src=Pos(x=0, y=6), dst=Pos(x=0, y=5))
    with caplog.at_level(logging.ERROR, logger="chakes.backend.services"):
        with pytest.raises(EngineError):
            svc.move("promo", game.id, move, color="white")
    assert game.state.piece_at(EnginePos(0, 6)) is not None
    assert game.version == 0
    assert any(r.exc_info for r in caplog.records)


def test_ws_engine_exception_reply(client, seated, ws_move, monkeypatch):
    client.post("/api/lobby", params={"name": "boom"})
    white, _ = seated("boom")
    game_id = _start_game(client, "boom")
    game = api.lobbies["boom"].game
    assert game is not None

    def broken(src, dst, info=""):
        raise RuntimeError("engine bug")

    monkeypatch.setattr(game.state, "move_piece", broken)
    result = ws_move(white, game_id, (4, 1), (4, 3))
    assert result["ok"] is False
    assert result["error"] == "engine_error"
    assert game.version == 0


# ---------------------------------------------------------------------------
# Player / spectator counts follow live connections, not tokens ever seated.
# ---------------------------------------------------------------------------


def test_player_count_drops_when_player_disconnects_and_seat_is_kept(
    client, ws_connect
):
    client.post("/api/lobby", params={"name": "leave"})
    ws_connect("leave", token="tok-a").receive_json()
    with client.websocket_connect("/api/lobby/leave/ws?token=tok-b") as ws:
        assert ws.receive_json() == {"color": "black"}
        assert _lobby_entry(client, "leave")["players"] == 2
    assert _lobby_entry(client, "leave")["players"] == 1
    # Same token reconnecting gets its colour back.
    assert ws_connect("leave", token="tok-b").receive_json() == {"color": "black"}


def test_second_tab_of_a_player_is_not_a_spectator(client, ws_connect):
    client.post("/api/lobby", params={"name": "tabs"})
    ws_connect("tabs", token="tok-a").receive_json()
    assert ws_connect("tabs", token="tok-a").receive_json() == {"color": "white"}
    ws_connect("tabs").receive_json()
    entry = _lobby_entry(client, "tabs")
    assert (entry["players"], entry["spectators"]) == (1, 1)


def test_tokenless_connections_are_spectators(client, ws_connect):
    client.post("/api/lobby", params={"name": "anon"})
    ws_connect("anon").receive_json()
    ws_connect("anon").receive_json()
    entry = _lobby_entry(client, "anon")
    assert (entry["players"], entry["spectators"]) == (0, 2)


# ---------------------------------------------------------------------------
# Only seated players may start a game.
# ---------------------------------------------------------------------------


def test_start_game_requires_a_seated_token(client, ws_connect):
    client.post("/api/lobby", params={"name": "start"})
    assert ws_connect("start", token="tok-a").receive_json() == {"color": "white"}
    assert ws_connect("start", token="tok-b").receive_json() == {"color": "black"}
    assert ws_connect("start", token="tok-c").receive_json() == {"color": "spectator"}

    for params in ({}, {"token": ""}, {"token": "tok-c"}, {"token": "stranger"}):
        r = client.post("/api/lobby/start/game", params=params)
        assert r.status_code == 403
        assert r.json() == {"detail": "Only seated players can start a game."}
    assert client.get("/api/lobby/start").json()["game_id"] is None

    assert (
        client.post("/api/lobby/start/game", params={"token": "tok-a"}).status_code
        == 200
    )
    # Black is seated too, but may not replace the game in progress ...
    assert (
        client.post("/api/lobby/start/game", params={"token": "tok-b"}).status_code
        == 409
    )
    # ... only start the next one once it has ended.
    game = api.lobbies["start"].game
    assert game is not None
    game.record_winner(Player.WHITE)
    assert (
        client.post("/api/lobby/start/game", params={"token": "tok-b"}).status_code
        == 200
    )


FOOLS_MATE = [((5, 1), (5, 2)), ((4, 6), (4, 4)), ((6, 1), (6, 3)), ((3, 7), (7, 3))]


def _play_fools_mate(client, seated, ws_move, name):
    """Seat both players, start a game and let black mate. Returns the sockets
    and game id once the winner push has arrived (i.e. it is latched)."""
    client.post("/api/lobby", params={"name": name})
    white, black = seated(name)
    game_id = client.post(
        f"/api/lobby/{name}/game", params={"token": "tok-white"}
    ).json()["game_id"]
    for i, (src, dst) in enumerate(FOOLS_MATE):
        assert ws_move(white if i % 2 == 0 else black, game_id, src, dst)["ok"] is True
    while "winner" not in black.receive_json():
        pass
    return white, black, game_id


def test_new_game_is_refused_while_one_is_in_progress(client, seated, ws_move):
    client.post("/api/lobby", params={"name": "busy"})
    white, black = seated("busy")
    game_id = client.post("/api/lobby/busy/game", params={"token": "tok-white"}).json()[
        "game_id"
    ]
    assert ws_move(white, game_id, (4, 1), (4, 3))["ok"] is True

    for token in ("tok-white", "tok-black"):
        r = client.post("/api/lobby/busy/game", params={"token": token})
        assert r.status_code == 409
        assert "in progress" in r.json()["detail"]
    assert client.get("/api/lobby/busy").json()["game_id"] == game_id


def test_either_player_may_start_a_new_game_after_mate(client, seated, ws_move):
    _, _, game_id = _play_fools_mate(client, seated, ws_move, "again")
    r = client.post("/api/lobby/again/game", params={"token": "tok-white"})
    assert r.status_code == 200
    assert r.json()["game_id"] != game_id


def test_join_latches_a_winner_its_snapshot_finds(client, seated, ws_move, ws_connect):
    """A joiner computes a fresh snapshot; if it shows the game decided, the
    server must agree (latch it), or the joiner would see a result while the
    server still refuses a new game and accepts moves."""
    _play_fools_mate(client, seated, ws_move, "late")
    game = api.lobbies["late"].game
    assert game is not None
    game.winner = None  # as if the background push had not latched it yet
    spectator = ws_connect("late", token="tok-late")
    assert spectator.receive_json() == {"color": "spectator"}
    assert spectator.receive_json()["winner"] == "black"
    assert game.winner == "black"
    assert (
        client.post("/api/lobby/late/game", params={"token": "tok-black"}).status_code
        == 200
    )


def test_start_game_on_unknown_lobby_is_404_even_with_token(client):
    r = client.post("/api/lobby/nope/game", params={"token": "tok-a"})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# Lobby lifecycle: an emptied lobby survives a reconnect grace period (same
# game, same seat); lobbies nobody joins expire.
# ---------------------------------------------------------------------------


def test_reconnect_within_grace_resumes_game_and_seat(client, clock, ws_move):
    client.post("/api/lobby", params={"name": "resume"})
    with (
        client.websocket_connect("/api/lobby/resume/ws?token=tok-white") as white,
        client.websocket_connect("/api/lobby/resume/ws?token=tok-black") as black,
    ):
        assert white.receive_json() == {"color": "white"}
        assert black.receive_json() == {"color": "black"}
        game_id = _start_game(client, "resume")
        assert ws_move(white, game_id, (4, 1), (4, 3))["ok"] is True
    # Both gone: the lobby is empty but kept.
    assert _lobby_entry(client, "resume")["state"] == "in_progress"
    clock.advance(api.lobbies.reconnect_grace - 1)

    with client.websocket_connect("/api/lobby/resume/ws?token=tok-black") as black:
        assert black.receive_json() == {"color": "black"}
        state = black.receive_json()
        assert state["game_id"] == game_id
        assert state["version"] == 1
        assert state["board"][3][4] == {"name": "Pawn", "owner": "white"}
        clock.advance(10 * api.lobbies.reconnect_grace)  # connected: never expires
        assert _lobby_entry(client, "resume") is not None
    assert client.get("/api/lobby/resume").json()["game_id"] == game_id


def test_seat_is_reserved_for_disconnected_player_during_game(client, ws_connect):
    client.post("/api/lobby", params={"name": "reserve"})
    ws_connect("reserve", token="tok-white").receive_json()
    with client.websocket_connect("/api/lobby/reserve/ws?token=tok-black") as b:
        assert b.receive_json() == {"color": "black"}
        _start_game(client, "reserve")
    assert ws_connect("reserve", token="tok-new").receive_json() == {
        "color": "spectator"
    }
    assert ws_connect("reserve", token="tok-black").receive_json() == {"color": "black"}


def test_empty_lobby_is_removed_after_grace(client, clock):
    with client.websocket_connect("/api/lobby/gone/ws?token=t") as ws:
        ws.receive_json()
    clock.advance(api.lobbies.reconnect_grace - 1)
    assert _lobby_entry(client, "gone") is not None
    clock.advance(1)
    assert _lobby_entry(client, "gone") is None
    assert client.get("/api/lobby/gone").status_code == 404


def test_rejoin_after_grace_gets_a_fresh_lobby(client, clock, ws_connect):
    client.post("/api/lobby", params={"name": "fresh"})
    with client.websocket_connect("/api/lobby/fresh/ws?token=t") as ws:
        ws.receive_json()
        _start_game(client, "fresh", token="t")
    clock.advance(api.lobbies.reconnect_grace)
    ws = ws_connect("fresh", token="someone-else")
    assert ws.receive_json() == {"color": "white"}
    assert client.get("/api/lobby/fresh").json()["game_id"] is None


def test_expired_name_can_be_created_again(client, clock):
    client.post("/api/lobby", params={"name": "again"})
    assert client.post("/api/lobby", params={"name": "again"}).status_code == 409
    clock.advance(api.lobbies.unjoined_ttl)
    assert client.post("/api/lobby", params={"name": "again"}).status_code == 200


def test_joined_lobby_does_not_use_unjoined_ttl(client, clock, ws_connect):
    client.post("/api/lobby", params={"name": "busy"})
    ws_connect("busy", token="tok").receive_json()
    clock.advance(api.lobbies.unjoined_ttl * 2)
    assert _lobby_entry(client, "busy") is not None


async def test_background_sweeper_removes_expired_lobbies(monkeypatch):
    fake = {"now": 0.0}
    monkeypatch.setattr(api.lobbies, "clock", lambda: fake["now"])
    api.lobbies.create("idle")
    task = asyncio.create_task(api.run_lobby_sweeper(interval=0.001))
    try:
        await asyncio.sleep(0.01)
        assert api.lobbies.get("idle") is not None
        fake["now"] = api.lobbies.unjoined_ttl
        for _ in range(100):
            if api.lobbies.get("idle") is None:
                break
            await asyncio.sleep(0.001)
        assert api.lobbies.get("idle") is None
    finally:
        task.cancel()


# ---------------------------------------------------------------------------
# Broadcasts are concurrent and bounded: a slow or broken client is dropped
# instead of stalling the lobby.
# ---------------------------------------------------------------------------


class _Msg(BaseModel):
    text: str


class _SlowWS:
    def __init__(self, delay: float) -> None:
        self.delay = delay
        self.received: list[str] = []
        self.closed_with: int | None = None

    async def send_text(self, payload: str) -> None:
        await asyncio.sleep(self.delay)
        self.received.append(payload)

    async def close(self, code: int = 1000) -> None:
        self.closed_with = code


class _BrokenWS(_SlowWS):
    async def send_text(self, payload: str) -> None:
        raise RuntimeError("half-closed")


async def test_broadcast_sends_concurrently():
    mgr = ConnectionManager(send_timeout=5)
    sockets = [_SlowWS(0.2) for _ in range(5)]
    mgr._connections["room"] = cast(list[WebSocket], sockets)
    loop = asyncio.get_running_loop()
    start = loop.time()
    await mgr.broadcast("room", _Msg(text="hi"))
    assert loop.time() - start < 0.6  # sequential would take >= 1 s
    assert all(len(ws.received) == 1 for ws in sockets)
    assert mgr.connection_count("room") == 5


async def test_broadcast_drops_and_closes_slow_and_broken_clients():
    mgr = ConnectionManager(send_timeout=0.05)
    good, slow, broken = _SlowWS(0), _SlowWS(60), _BrokenWS(0)
    mgr._connections["room"] = cast(list[WebSocket], [slow, broken, good])
    loop = asyncio.get_running_loop()
    start = loop.time()
    await mgr.broadcast("room", _Msg(text="hi"))
    assert loop.time() - start < 1
    assert len(good.received) == 1
    assert mgr._connections["room"] == [good]
    assert slow.closed_with == 1011 and broken.closed_with == 1011
    assert good.closed_with is None


@pytest.mark.parametrize("name", [".", ".."])
def test_dot_segment_lobby_names_are_rejected(client, name):
    """'.'/'..' are resolved away by browsers as URL dot segments, so a lobby
    with such a name could never be opened by link."""
    r = client.post("/api/lobby", params={"name": name})
    assert r.status_code == 422


def test_lobby_state_is_only_touched_on_the_event_loop(client, monkeypatch):
    """Lobby bookkeeping (sweep, create, get) is shared with the WebSocket
    handlers, which run on the event loop. A plain `def` route would run in
    FastAPI's threadpool and race them (e.g. a sweep removing a lobby a player
    just reconnected to, or iterating a Counter the loop is mutating)."""
    off_loop: list[str] = []
    original_sweep = api.lobbies.sweep

    def checked_sweep() -> None:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            off_loop.append("sweep")
        original_sweep()

    monkeypatch.setattr(api.lobbies, "sweep", checked_sweep)
    assert client.post("/api/lobby", params={"name": "loop-check"}).status_code == 200
    assert client.get("/api/lobby").status_code == 200
    assert client.get("/api/lobby/loop-check").status_code == 200
    assert (
        client.post("/api/lobby/loop-check/game", params={"token": "x"}).status_code
        == 403
    )
    assert off_loop == []
