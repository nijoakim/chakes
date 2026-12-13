import pytest
from pydantic import ValidationError

from chakes.engine.engine import Player
from chakes.backend.messages import GameStateMessage
from chakes.backend.models import ActiveGame, GameDef
from chakes.backend.services import DEFAULT_UNJOINED_TTL


def test_neutral_winner_serializes_as_draw():
    game = ActiveGame(GameDef())
    game.snapshot = lambda: ({}, Player.NEUTRAL)  # type: ignore
    msg = GameStateMessage.from_active_game(game)
    assert msg.winner == "draw"


def test_unknown_game_type_raises():
    with pytest.raises(ValidationError, match="game_type"):
        ActiveGame(GameDef(game_type="not-a-real-game"))


def test_lobby_created_without_ws_join_is_eventually_cleaned_up(client, clock):
    client.post("/api/lobby", params={"name": "ttl-lobby"})

    def names() -> list[str]:
        return [e["name"] for e in client.get("/api/lobby").json()["lobbies"]]

    assert "ttl-lobby" in names()
    clock.advance(DEFAULT_UNJOINED_TTL - 1)
    assert "ttl-lobby" in names()
    clock.advance(1)
    assert "ttl-lobby" not in names()
    assert client.get("/api/lobby/ttl-lobby").status_code == 404
