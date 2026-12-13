# High priority:
- engine: rust implementation

# Medium priority:
- frontend: display check and anti-check messages
- backend+frontend: refuse POST /api/lobby/{name}/game (409) while a game is in progress (in progress in another session, 2026-12-13)
- backend+frontend: send an explicit has_game / game_id: null in the lobby-joined message; the client currently infers "no game" from the first typed reply after joining (only works because rtt.ts pings on open)
- backend+frontend: seat tokens travel in query strings (POST game, WS join), so they end up in uvicorn/Fly access logs; move them to a header / the first WS message
- backend: full legal-move snapshots are still computed on the event loop at WS join and game start; lobby and connection counts are unbounded
- frontend: no connect timeout for a socket stuck in CONNECTING (gameSocket.ts)

# Low priority:
+ engine: Generalize en passant moves
+ engine: Support locusts
    + The two items above are tricky because captures don't occur at destination and is therefore potentially not uniquely determined from destination
- frontend: hotkeys
    - letter:      selects first piece on the file whose letter was pushed above currently selected piece
    - number:      selects piece that started on base row based on which file it started on
    - ctrl+number: reassigns numer hotkey
    - space:       if only one legal move, perform said move
- frontend a11y:
    - board-level deselect event wired to game.deselect instead of relying on LobbyView's global Escape shortcut
    - include the moving and captured piece in RecentMove so move announcements can name captures
    - say why a move was rejected (cooldown, illegal, game over) instead of just "Move rejected"
    - restore focus after Rematch / Change settings (it falls to <body>)
- cleanup: PieceGuideCard.vue duplicates setup/useLatestRequest; unused GameStateMessage.from_active_game(snapshot=) and Lobby.created_at
- CI: runs twice when a branch push also has an open PR; engine lint/format are not enforced yet (the engine does not pass them)

# Bugs:
- backend: a move can still be accepted between the deciding move and _push_legal_moves latching the winner (ChakesService.move only checks game.winner); the join-time snapshot computes a winner without latching it
- frontend: "Change settings" wipes local game state; on any reconnect the gameId handler re-adopts the running game and throws the host out of setup, losing their edits (use a view-level showSetup flag)
- frontend: catalog.load() is all-or-nothing: if /api/piece-defs (needed only by the variant editor palette) fails, the game setup shows the catalog error too; load pieceDefs separately or when the editor opens
