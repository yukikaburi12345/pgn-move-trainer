# First Move Audit

A private, browser-based review of your recent Chess.com games. It checks the latest 10, 15, or 20 public games, finds the first move in each game that falls below your selected Stockfish threshold, and lets you browse every move in each game.

## Open it

Open `index.html` in a current browser, or serve this folder over localhost if the browser restricts workers on local files. For example, from this folder run `python -m http.server 8000` and visit `http://localhost:8000`.

An internet connection is needed to read Chess.com's public game archive and load chess.js 1.4.0, the Stockfish 19 Lite WebAssembly engine, and the page fonts. Stockfish analyzes positions on your device. This app reads public game data only and is not affiliated with Chess.com.

## Use it

1. Enter your Chess.com username.
2. Choose the latest 10, 15, or 20 games.
3. Optionally import a repertoire PGN for White and another for Black. PGN variations are included when skipping covered opening moves.
4. Choose the Stockfish depth and pawn-loss threshold, then click **Fetch & analyze games**.
5. Select a game in the recent-games list. Click any move in its score to jump to that point, or use the board navigation controls. If the game has a qualifying miss, its first one is highlighted and compared with Stockfish's top choice.

The threshold is the minimum evaluation loss for a move to count as a miss. For example, `0.30` means a move must score at least 0.30 pawns below Stockfish's top choice. The site reports the earliest move in each game that crosses that threshold.

## Chess.com data

The app uses Chess.com's [public read-only Published-Data API](https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it) and its documented [monthly PGN archive endpoint](https://support.chess.com/en/articles/8705305-how-do-i-get-a-pgn-of-my-game). It requests archive months one at a time, starting with the latest, until it has the selected number of games.

## Credits and licenses

- The board colors and piece PNGs are reused from the user's PGN Move Trainer.
- [chess.js 1.4.0](https://github.com/jhlywa/chess.js) is distributed under the BSD-2-Clause license.
- [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19 Lite is loaded from jsDelivr and distributed under GPL-3.0.
