"""End-to-end tests through the HTTP API using TestClient."""

import chakes.backend.api as api


# ---------------------------------------------------------------------------
# Happy path: create → move (over the WebSocket) → verify board changed
# ---------------------------------------------------------------------------


def test_happy_path_move_reflects_on_board(client, seated, ws_move):
    # Create lobby, seat both players, start a game
    name = client.post("/api/lobby", params={"name": "e2e-lobby"}).json()["lobby"]
    white, _ = seated(name)
    game_id = client.post(
        f"/api/lobby/{name}/game", params={"token": "tok-white"}
    ).json()["game_id"]

    def legal_moves(x: int, y: int) -> list[list[int]]:
        white.send_json(
            {"type": "legal_moves", "game_id": game_id, "pos": {"x": x, "y": y}}
        )
        while True:  # skip broadcasts until the per-square reply arrives
            msg = white.receive_json()
            if msg.get("type") == "legal_moves":
                moves: list[list[int]] = msg["moves"]
                return moves

    # Fetch legal moves for the e-pawn (x=4, y=1)
    moves = legal_moves(4, 1)
    assert len(moves) > 0
    dst_x, dst_y = moves[0]

    # Apply the move
    assert ws_move(white, game_id, (4, 1), (dst_x, dst_y))["ok"] is True

    # Source square is now empty; destination square is occupied
    assert legal_moves(4, 1) == []
    assert len(legal_moves(dst_x, dst_y)) > 0


# ---------------------------------------------------------------------------
# Illegal move: pawn jumping three squares → rejected
# ---------------------------------------------------------------------------


def test_illegal_move_is_rejected(client, seated, ws_move):
    name = client.post("/api/lobby", params={"name": "illegal-lobby"}).json()["lobby"]
    white, _ = seated(name)
    game_id = client.post(
        f"/api/lobby/{name}/game", params={"token": "tok-white"}
    ).json()["game_id"]

    result = ws_move(white, game_id, (4, 1), (4, 4))
    assert result["ok"] is False
    assert result["error"] == "illegal_move"


# ---------------------------------------------------------------------------
# Lobby browser: player / spectator counts via WebSocket
# ---------------------------------------------------------------------------


def test_lobby_list_players_count_reflects_ws_connections(client, ws_connect):
    client.post("/api/lobby", params={"name": "ws-count-lobby"})
    ws_connect("ws-count-lobby", token="tok-a")
    ws_connect("ws-count-lobby", token="tok-b")
    r = client.get("/api/lobby")
    entry = next(e for e in r.json()["lobbies"] if e["name"] == "ws-count-lobby")
    assert entry["players"] == 2


def test_lobby_list_spectator_count_reflects_extra_ws(client, ws_connect):
    client.post("/api/lobby", params={"name": "ws-spec-lobby"})
    ws_connect("ws-spec-lobby", token="tok-a")
    ws_connect("ws-spec-lobby", token="tok-b")
    ws_connect("ws-spec-lobby")  # anonymous
    r = client.get("/api/lobby")
    entry = next(e for e in r.json()["lobbies"] if e["name"] == "ws-spec-lobby")
    assert entry["players"] == 2
    assert entry["spectators"] == 1


def test_lobby_list_disconnect_destroys_empty_lobby_after_grace(client, clock):
    client.post("/api/lobby", params={"name": "ws-destroy-lobby"})
    with client.websocket_connect("/api/lobby/ws-destroy-lobby/ws"):
        pass  # connect then immediately disconnect

    def names() -> list[str]:
        return [e["name"] for e in client.get("/api/lobby").json()["lobbies"]]

    assert "ws-destroy-lobby" in names()  # kept for a reconnect
    clock.advance(api.lobbies.reconnect_grace)
    assert "ws-destroy-lobby" not in names()


def test_lobby_list_state_transitions_waiting_to_in_progress(client, ws_connect):
    client.post("/api/lobby", params={"name": "state-lobby"})
    r = client.get("/api/lobby")
    entry = next(e for e in r.json()["lobbies"] if e["name"] == "state-lobby")
    assert entry["state"] == "waiting"

    ws_connect("state-lobby", token="tok-white")
    client.post("/api/lobby/state-lobby/game", params={"token": "tok-white"})
    r = client.get("/api/lobby")
    entry = next(e for e in r.json()["lobbies"] if e["name"] == "state-lobby")
    assert entry["state"] == "in_progress"


def test_lobby_list_state_ended_after_checkmate(client, seated, ws_move):
    name = client.post("/api/lobby", params={"name": "mate-lobby"}).json()["lobby"]
    white, black = seated(name)
    game_id = client.post(
        f"/api/lobby/{name}/game", params={"token": "tok-white"}
    ).json()["game_id"]

    # Fool's mate: f2→f3, e7→e5, g2→g4, d8→h4#
    for ws, src, dst in [
        (white, (5, 1), (5, 2)),
        (black, (4, 6), (4, 4)),
        (white, (6, 1), (6, 3)),
        (black, (3, 7), (7, 3)),
    ]:
        assert ws_move(ws, game_id, src, dst)["ok"] is True

    # The winner is found by a background legal-moves computation; wait for
    # its push (which carries the winner) before asking for the summary.
    while "winner" not in (msg := black.receive_json()):
        pass
    assert msg["winner"] == "black"

    r = client.get("/api/lobby")
    entry = next(e for e in r.json()["lobbies"] if e["name"] == name)
    assert entry["state"] == "ended"
