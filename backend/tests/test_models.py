import pytest

from chakes.backend.models import (
    ActiveGame,
    GameDef,
    Lobby,
    GAME_TYPES,
    game_type_piece_names,
)


# ---------------------------------------------------------------------------
# Lobby.assign_color
# ---------------------------------------------------------------------------


def test_assign_color_first_tokened_joiner_gets_white():
    lobby = Lobby("test")
    assert lobby.assign_color("token-a") == "white"


def test_assign_color_second_tokened_joiner_gets_black():
    lobby = Lobby("test")
    lobby.assign_color("token-a")
    assert lobby.assign_color("token-b") == "black"


def test_assign_color_third_tokened_joiner_becomes_spectator():
    lobby = Lobby("test")
    lobby.assign_color("token-a")
    lobby.assign_color("token-b")
    assert lobby.assign_color("token-c") == "spectator"


def test_assign_color_same_token_rejoining_is_idempotent():
    lobby = Lobby("test")
    first = lobby.assign_color("token-a")
    second = lobby.assign_color("token-a")
    assert first == second == "white"


def test_assign_color_anonymous_is_always_spectator():
    # A tokenless join can't be recognised on rejoin, so it never gets a seat.
    lobby = Lobby("test")
    assert lobby.assign_color(None) == "spectator"
    assert lobby.assign_color("") == "spectator"
    lobby.assign_color("token-a")
    assert lobby.assign_color(None) == "spectator"


def test_assign_color_anonymous_does_not_block_tokened_joiner():
    lobby = Lobby("test")
    lobby.assign_color(None)  # anonymous join
    assert lobby.assign_color("token-a") == "white"


# ---------------------------------------------------------------------------
# Piece names and max cooldowns
# ---------------------------------------------------------------------------

ORTHODOX_NAMES = ["Pawn", "Rook", "Knight", "Bishop", "Queen", "King"]


def test_game_type_piece_names_orthodox_in_engine_order():
    assert list(game_type_piece_names("orthodox")) == ORTHODOX_NAMES


def test_game_type_piece_names_knighted_adds_compounds_in_engine_order():
    assert list(game_type_piece_names("knighted")) == [
        *ORTHODOX_NAMES,
        "Archbishop",
        "Chancellor",
    ]


@pytest.mark.parametrize("game_type", list(GAME_TYPES.keys()))
def test_active_game_piece_names_match_game_type_and_are_deterministic(game_type):
    names = ActiveGame(GameDef(game_type=game_type)).piece_names
    assert names == list(game_type_piece_names(game_type))
    assert names == ActiveGame(GameDef(game_type=game_type)).piece_names


def test_max_cooldowns_cover_every_piece_with_engine_defaults():
    game = ActiveGame(GameDef())
    assert list(game.max_cooldowns) == ORTHODOX_NAMES
    assert game.max_cooldowns["Pawn"] == 3.0


def test_max_cooldowns_reflect_override():
    game = ActiveGame(GameDef(cooldowns={"Queen": 5}))
    assert game.max_cooldowns["Queen"] == 5.0
    assert game.max_cooldowns["Pawn"] == 3.0


def test_setup_preview_and_game_board_serialize_identically(client):
    preview = client.get("/api/setup-preview", params={"game_type": "orthodox"})
    assert preview.json()["board"] == ActiveGame(GameDef()).serialize_board()


# ---------------------------------------------------------------------------
# ActiveGame construction
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("game_type", list(GAME_TYPES.keys()))
def test_active_game_instantiates_for_all_game_types(game_type):
    game = ActiveGame(GameDef(game_type=game_type))
    assert game.id is not None
    assert game.state is not None


def test_active_game_upside_down_swaps_starting_ranks():
    normal = ActiveGame(GameDef(game_type="orthodox"))
    flipped = ActiveGame(GameDef(game_type="orthodox", upside_down=True))

    def owner_at(game, x, y):
        from chakes.backend.models import Pos

        piece = game._get_piece(Pos(x=x, y=y))
        return piece.owner.name if piece else None

    # Normal: row 0 is WHITE, row 7 is BLACK
    assert owner_at(normal, 0, 0) == "WHITE"
    assert owner_at(normal, 0, 7) == "BLACK"
    # Flipped: row 0 is BLACK, row 7 is WHITE
    assert owner_at(flipped, 0, 0) == "BLACK"
    assert owner_at(flipped, 0, 7) == "WHITE"


def test_active_game_cooldown_override_mutates_live_pieces():
    game = ActiveGame(GameDef(cooldowns={"Queen": 99}))
    queens = [p for p in game.state.all_pieces() if p.name == "Queen"]
    assert len(queens) > 0
    assert all(p.value == 99 for p in queens)


def test_active_game_cooldown_override_does_not_affect_other_pieces():
    game = ActiveGame(GameDef(cooldowns={"Queen": 99}))
    pawns = [p for p in game.state.all_pieces() if p.name == "Pawn"]
    assert all(p.value != 99 for p in pawns)


# ---------------------------------------------------------------------------
# ActiveGame winner caching (initial state)
# ---------------------------------------------------------------------------


def test_active_game_winner_starts_as_none():
    game = ActiveGame(GameDef())
    assert game.winner is None


def test_active_game_timestamp_end_starts_as_none():
    game = ActiveGame(GameDef())
    assert game.timestamp_end is None
