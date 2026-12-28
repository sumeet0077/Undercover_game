# Sigma Bluff — Comprehensive Architecture, Protocol & Game Mechanics Deep Dive

> **Scope & Verification Basis:** This deep dive reflects the remediated v2.1.0 Sigma Bluff monorepo (`undercover-game/`) across the Node.js + Socket.IO backend (`server/`), React 19 + Vite 7 Web client (`client/`), and Flutter mobile/desktop client + iOS configuration (`mobile/`).
> **Intentional Styling Note:** The stylized spelling `"You are The gLiTcH"`, `"The gLiTcH"`, `"THE gLiTcH WINS!"`, and `"gLiTcH"` is intentional and preserved verbatim across server assignments, client/mobile UI, and protocol docs.

---

## 1. Executive Overview & Repository Context

**Sigma Bluff** is a real-time, room-based social deduction house-party game (adapted from *Undercover* / *Mr. White*) where players receive secret words (or no word for `"The gLiTcH"`), submit round-by-round verbal or text clues, discuss, and vote to eliminate hidden imposters — with an optional offline single-device Pass & Play mode on both Web and Mobile.

The codebase lives in a monorepo containing three tightly coupled applications:
1. **Shared Backend (`undercover-game/server/`)**: Stateful, single-process Node.js + Express + Socket.IO server managing all rooms, session-token authentication, timers, turns, votes, Glitch last-guess grace windows, scoreboards, and win logic in memory.
2. **Website Version (`undercover-game/client/`)**: React 19 + Vite 7 + Tailwind CSS v4 Single-Page Application with online multiplayer, offline Pass & Play, QR invites, Web Audio SFX, and `window.speechSynthesis` TTS.
3. **App Version (`undercover-game/mobile/`)**: Flutter/Dart multi-platform application (Android, iOS, Web, Linux, macOS, Windows scaffolds) sharing the exact same Socket.IO protocol, deep-link/QR invite parsing, offline Pass & Play, `audioplayers` SFX, and `flutter_tts` voice announcements.

### 1.1 Active Monorepo Structure (`undercover-game/`)

- **Root `undercover-game/package.json`**:
  - Name: `sigmabluff`, version `1.0.0`, repository `https://github.com/sumeet0077/Undercover.git`, license `ISC`.
  - Convenience scripts: `test:server`, `test:client`, `lint:client`, `build:client`.
  - `devDependencies`: `husky` `^9.1.7`, `lint-staged` `^16.2.7` (`npm run lint --prefix client` on `client/**/*.{js,jsx}`).
- **Git Hooks (`undercover-game/.husky/pre-commit`)**: Executes `npx lint-staged`.
- **CI Workflow (`undercover-game/.github/workflows/quality_check.yml`)**: Runs `audit-backend`, `audit-frontend`, and `analyze-mobile`.
- **Deployment Guide (`undercover-game/DEPLOYMENT.md`)**: Documents Render.com monorepo setup (`PORT`, `CORS_ORIGIN`, `VITE_SERVER_URL`).
- **Audio Synthesis Script (`undercover-game/generate_sounds.py`)**: Synthesizes 16-bit mono 44.1 kHz WAV files (`civilian_win.wav`, `undercover_win.wav`) into `mobile/assets/sounds/`.
- **Documentation (`undercover-game/docs/`)**:
  - `API_CONTRACT.md`: Authoritative v2.1.0 HTTP & Socket.IO wire protocol, schemas, token auth, and Glitch grace-timer contract.
  - `SIGMA_BLUFF_DEEP_DIVE.md`: Full architecture, protocol, security, cross-platform parity, and remediation reference.
  - `PROJECT_CONTEXT.md`, `elimination_messages.md`, `game_logic_scenarios.md`: Supporting design/scenario notes.

---

## 2. End-to-End System Architecture & Tech Stacks

### 2.1 System Topology

```text
+-----------------------------------+         +-----------------------------------+
|        Website Client             |         |         Mobile / App Client       |
|  undercover-game/client/          |         |  undercover-game/mobile/          |
|  React 19 + Vite 7 + Tailwind v4  |         |  Flutter 3 (Dart SDK ^3.10.8)     |
|  socket.io-client ^4.8.3          |         |  socket_io_client ^3.1.4          |
|  Web Audio API (shared AudioCtx)  |         |  audioplayers + flutter_tts       |
|  localStorage (uc_roomId,         |         |  SharedPreferences (lastRoomId,   |
|    uc_getName, uc_sessionToken)   |         |    playerName, sessionToken)      |
|  Pass & Play + QR Invites         |         |  Pass & Play + QR/Deep Links      |
+-----------------+-----------------+         +-----------------+-----------------+
                  |                                             |
                  | Socket.IO (['websocket', 'polling'])        | Socket.IO (['websocket', 'polling'])
                  | + VITE_SERVER_URL / confirmed ?server=      | + SERVER_URL / confirmed &server=
                  +----------------------+----------------------+
                                         |
                                         v
                  +---------------------------------------------+
                  |           Shared Backend Server             |
                  |  undercover-game/server/                    |
                  |  Node.js ESM + Express ^5.2.1               |
                  |  Socket.IO ^4.8.3 + cors ^2.8.6             |
                  |  HTTP: GET / (text) & GET /health (JSON)    |
                  |  Auth: 256-bit base64url token -> SHA-256   |
                  |        + crypto.timingSafeEqual + throttle  |
                  |  State: In-memory GameManager.rooms Map     |
                  |  Data: WORD_PAIRS (121 deduplicated pairs)  |
                  +---------------------------------------------+
```

All cross-platform online gameplay flows through **one shared Socket.IO server**. Web players and Mobile players join the same 6-character uppercase room codes simultaneously, share the same `turnOrder`, vote on each other, and exchange emoji reactions. There is **no database** and **no REST game API** (`GET /` and `GET /health` are health endpoints only).

### 2.2 Shared Backend (`undercover-game/server/`)

- **Module System**: Node.js ESM (`"type": "module"` in `server/package.json`).
- **Packages (`server/package.json`)**:
  - Runtime: `express` `^5.2.1`, `socket.io` `^4.8.3`, `cors` `^2.8.6`, `uuid` `^13.0.0`, `nodemon` `^3.1.11`, plus Node built-in `node:crypto`.
  - Dev: `jest` `^30.2.0`.
- **HTTP & Socket Setup (`server/index.js`)**:
  - Configures `parseCorsOrigin(process.env.CORS_ORIGIN)` for Express and Socket.IO CORS.
  - Exposes `GET /` (`"Undercover Server is Running!"`) and `GET /health` (`{ ok: true, status: 'ok', rooms, uptime }`).
  - Registers 25 custom client->server Socket.IO event handlers plus `disconnect` (`registerSocketHandlers`).
  - Exports `{ app, httpServer, io, gameManager }` and skips `httpServer.listen` under `NODE_ENV === 'test'` / `JEST_WORKER_ID`.
- **State & Auth Stores (`server/gameManager.js`)**:
  - `this.rooms = new Map()` (`roomId -> roomState`)
  - `this.roomTimers = new Map()` (`roomId -> Timeout` for phase timers and 30s Glitch grace timers)
  - `this.roomSessionHashes = new Map()` (`roomId -> Map<lowerPlayerName, sha256Hex>`), strictly segregated from `room.players[]` so session secrets/hashes can never be serialized or broadcast.
  - `this.rejoinAttempts = new Map()` (`"${roomId}:${lowerPlayerName}" -> { count, windowStart }` sliding-window rate limiter).
- **Word Bank (`server/words.js`)**:
  - Exports `WORD_CATEGORIES` and `WORD_PAIRS`: **121** deduplicated `[wordA, wordB]` pairs across 5 categories:
    - `EASY`: 25 pairs
    - `MEDIUM`: 30 pairs (using `["Shark", "Octopus"]` to eliminate duplicate `"Crocodile"`)
    - `TRICKY`: 30 pairs (using `["Pill", "Capsule"]` and `["Bridge", "Overpass"]` to eliminate duplicate `"Tablet"` and `"Tunnel"`)
    - `PLACES`: 16 pairs
    - `CONCEPTS`: 20 pairs
  - Exact total: `25 + 30 + 30 + 16 + 20 = 121` pairs with **zero duplicate words** across all 121 pairs, mirrored identically in `client/src/utils/wordPacks.js` and `mobile/lib/data/word_packs.dart`.

### 2.3 Website Version (`undercover-game/client/`)

- **Packages (`client/package.json`)**: `react` `^19.2.0`, `react-dom` `^19.2.0`, `socket.io-client` `^4.8.3`, `framer-motion` `^12.29.2`, `lucide-react` `^0.563.0`, `clsx` `^2.1.1`, `tailwind-merge` `^3.4.0`, `@tailwindcss/postcss` `^4.1.18`; tests/lint via `vitest` `^4.0.18`, `@testing-library/react` `^16.3.2`, `eslint` `^9.39.1`, `vite` `^7.2.4`.
- **Socket & `<StrictMode>` Lifecycle (`client/src/main.jsx`, `client/src/App.jsx`)**:
  - `main.jsx` wraps `<App />` in React 19 `<StrictMode>`.
  - `App.jsx` ensures inside `useEffect([socket])` that if `!socket.connected && typeof socket.connect === 'function'`, `socket.connect()` is invoked after `<StrictMode>`'s simulated unmount/remount cleanup (`socket.disconnect()`).
- **`?server=` Safety & `sessionToken` Persistence (`client/src/App.jsx`, `client/src/components/ErrorBoundary.jsx`)**:
  - Stores `uc_roomId`, `uc_getName`, and `uc_sessionToken` in `localStorage`; emits `rejoin_game` on `connect` only when all three exist; clears all three on `rejoin_failed`, `room_destroyed`, `left_room_success`, `kicked_from_room`, server URL switch (`applyServerUrl`), and `ErrorBoundary.handleReset()`.
  - When loaded with `?server=<url>` (`http:`/`https:`), defers connecting and displays an explicit confirmation prompt (`"Allow & Connect"`) before calling `applyServerUrl` so stored credentials (`uc_roomId`, `uc_sessionToken`) are never leaked to an untrusted server.
  - Routes `onRoomCreated` via `syncRoomState` (respecting `PLAYING` and `GAMEOVER` states instead of forcing `LOBBY`), clears stale `roleInfo` on `LOBBY`/`game_started`/`rejoin_failed`, replaces `window.alert` with `showToast`, and cleans up `errorTimerRef` on unmount.
- **Components & Utilities**:
  - `Lobby.jsx`: Config overrides keyed on `room?.config`, isolated custom word packs (explicit `"Load Saved Pack"` instead of silent injection into another host's room), explicit `Pre-Vote Discussion` OFF toggle setting `discussionEnabled: false, discussionTimerSeconds: 0`, unified imposter cap (`Math.max(1, Math.floor((playerCount - 1) / 2))`), `room.status !== 'LOBBY'` start guard, QR invite modal with `&server=` support, and tracked copy-toast timer.
  - `GameRoom.jsx`: Tap-to-Peek card (`wasRevealedAtDownRef` + `onPointerCancel`), `ROUND_TRANSITION` header/dock state, Re-roll hidden during `GLITCH_GUESS`, `.trim()` guard on Glitch guess submit, 30s Glitch disconnect grace UI + host `"Skip Wait & Resume"` (`skip_glitch_guess`), tracked timers, immediate `nowMs` refresh in timer/sync callbacks, sub-reference-keyed local overrides (including `localGameResult` keyed on `status:phase:matchCount` and `localVoteTarget` keyed on `room.votes` + `status:phase:round`), accurate `role: null` vs `'GLITCH'` Game Over labels + `glitchGuess` display, `'DISCONNECTED'` badge distinct from `'DEAD'`, `'Spectating match...'` bottom dock, toast notifications, and deduplicated TTS `"Round 1"` announcements across remounts, `rerollWords`, and `rematch`.
  - `PassAndPlay.jsx` & `passAndPlayEngine.js`: Unified imposter cap, `discussionEnabled: false` clearing `discussionTimerSeconds = 0`, `'(Timed out)'` preserved in verbal mode (`isVerbal: false` on timeout), no `packWord` leak on missed Glitch guess, vote timer gated on `voteRevealed`, `.trim()` + Enter-to-submit on Glitch guess, `maxLength={200}` on clues, tap-to-hide on revealed handoff card, `p.word` on Game Over, and `previousRounds` + clues in `DESCRIPTION`/`DISCUSSION`.
  - `sound.js`: Reuses a single module-level `sharedAudioCtx` (recreated only if closed/missing/constructor changed) and cleans up `pendingDingTimer` without leaking `AudioContext` instances.
  - `qrCode.js` & `QrInviteModal.jsx`: Unified `{4,12}` room code regex, `quietZone = 4`, `&server=` invite URL support, and `try/catch` fallback UI when payloads exceed 152 bytes.

### 2.4 Mobile / App Version (`undercover-game/mobile/`)

- **SDK & Packages (`mobile/pubspec.yaml`)**: Dart `^3.10.8`, `provider` `^6.1.5+1`, `socket_io_client` `^3.1.4`, `shared_preferences` `^2.5.4`, `google_fonts` `^8.0.0`, `flutter_animate` `^4.5.2`, `flutter_svg` `^2.2.3`, `fluttertoast` `^9.0.0`, `audioplayers` `^6.0.0`, `flutter_tts` `^4.2.5`.
- **iOS Configuration (`mobile/ios/Runner/Info.plist`)**:
  - `CFBundleDisplayName` and `CFBundleName` set to `SigmaBluff` (replacing template `Mobile`/`mobile`).
  - `NSAppTransportSecurity` configured with `NSAllowsLocalNetworking: true` so iOS builds can connect to local HTTP LAN/dev servers without ATS blocking while preserving HTTPS enforcement for public hosts.
  - `CFBundleURLTypes` registers the `sigmabluff://` custom URL scheme.
- **Theme & Dialog Contrast (`mobile/lib/core/theme.dart`)**:
  - `DialogThemeData` sets `backgroundColor: surface` (`#1E293B`) with white title/content text; `AlertDialog`s across `landing_screen.dart`, `lobby_screen.dart`, and `game_screen.dart` use dark surface backgrounds and readable light text.
- **Models & Word Bank (`room.dart`, `room_config.dart`, `player.dart`, `word_packs.dart`)**:
  - `RoomConfig`: `bounded` uses `math.max(1, (math.max(3, playerCount) - 1) ~/ 2)`; explicit `discussionEnabled == false` clears `discussionTimerSeconds = 0` in `fromJson` and `copyWith`; `customWords` deduplicated and `<= 60` chars.
  - `Room`: parses `glitchGuess`, `glitchGuessState` (`paused`, `graceDeadline`), `lastVoteBallots`, `deckStatus`, `scoreboard`, and `config`.
  - `WordPacks`: mirrors the 121 deduplicated pairs and supports `/`, `|`, `,`, `;`, `\t`, `->`, ` - ` separators with case-insensitive deduplication and `<= 60` char word bounds in `parseBulkCustomWords`.
- **Services & Providers (`socket_service.dart`, `tts_service.dart`, `game_provider.dart`, `pass_and_play_provider.dart`)**:
  - `SocketService`: uses `'reconnectionAttempts': double.infinity` (matching Web `Infinity`) and supports `off(event, [callback])` listener detachment.
  - `TtsService`: resets `_isSpeaking = false` and advances `_processQueue()` cleanly when retry returns `0`/`null` or muted.
  - `GameProvider`: persists/sends/clears `sessionToken` in `SharedPreferences`; enforces 24-char player name cap; registers listeners synchronously and awaits `_loadLocalState()` before `initSocket`; removes duplicate `rejoinGame()` from `onReconnect`; persists `lastRoomId` only after `room_created` ack (clearing on `onError` when `_room == null`); detaches singleton `SocketService` listeners in `dispose()`; clears `_gameResult` on `LOBBY`/`PLAYING` and `_myConfirmedVoteTarget` on deleted vote or non-`VOTING`; tracks `gameStartSeq` for reliable TTS `"Round 1"` announcements on `rerollWords` and `rematch`; tracks multi-player typing; handles `glitchGuessState.paused` / `graceDeadline`; manages `pendingInviteServerUrl` confirmation on deep links.
  - `PassAndPlayProvider` & `PassAndPlayScreen`: clears `_scoreboard` on new session from Setup, persists `customWords` in `SharedPreferences`, omits `packWord` on missed Glitch guess, sets `isVerbal: false` on clue timeout, caps imposter steppers, adds `BACK TO SETUP` on Game Over, `maxLength: 200` + `onSubmitted` on clue/guess fields, `previousRounds` in `clueRound`/`discussion`, and miss/timeout banners.
- **Invites & QR (`invite_parser.dart`, `qr_code.dart`, `qr_invite_dialog.dart`, `main.dart`)**:
  - Unified `4-12` alphanumeric room code bounds, `?code=` and `&server=` parsing (`parseRoomInviteDetails`), `buildDeepLink(roomId, { serverUrl })`, `buildWebInviteLink(roomId, { serverUrl })`, `quietZone = 4`, and graceful fallback UI when payloads exceed 134 bytes.

---

## 3. Security, Authentication & Protocol Mechanics

### 3.1 Session Token Lifecycle (`rejoin_game` Auth)
1. **Generation:** `GameManager.issueSessionToken(roomId, playerName)` generates `crypto.randomBytes(32).toString('base64url')` (256-bit CSPRNG, 43 URL-safe chars) on `create_room` and `join_room`.
2. **Storage:** Only `crypto.createHash('sha256').update(token).digest('hex')` is stored in `this.roomSessionHashes` (`Map<roomId, Map<lowerName, hexDigest>>`). `sanitizePlayer`, `sanitizeRoom`, and `game_over.allRoles` never contain tokens or hashes.
3. **Private Delivery:** `server/index.js` emits `room_created { roomId, room, sessionToken }` solely via `socket.emit` to the creating/joining socket.
4. **Verification & Throttling:** `rejoinGame` checks sliding-window rate limits (max 5 failed attempts per `15000` ms per `${roomId}:${lowerName}`), validates non-empty string token, and compares SHA-256 digests with `crypto.timingSafeEqual`.
5. **Socket Eviction & Token Stability:** Valid rejoins preserve the same `sessionToken` across reconnect retries and evict `oldSocketId` from the Socket.IO room (`oldSocket.leave(roomId)`).
6. **Revocation:** Tokens are revoked on `leaveRoom`, `kickPlayer` (plus `room.kickedNames` ban across all phases), disconnect-pruning (`startGame`, `rematch`, `returnToLobby`), and `destroyRoom`/empty-room cleanup.

### 3.2 Input Validation, Membership Guards & Anti-Cheat Boundaries
- **Player Names:** Trimmed non-empty, max **24 Unicode characters** (`Array.from(cleanName).length <= 24`), case-insensitive room uniqueness, and `room.kickedNames` enforcement across `LOBBY`, `PLAYING`, and `GAMEOVER`.
- **Self-Vote Rejection:** `submitVote` rejects `targetId === voterId` with `"You cannot vote for yourself"`.
- **Membership Checks:** `request_sync`, `typing_start`, `typing_stop`, and `send_reaction` ignore callers who are not active connected non-kicked members of the room and joined to its Socket.IO room (`typing_*` also ignores spectators; `send_reaction` validates `emoji` length `1..8` Unicode codepoints).
- **Redaction:** During `PLAYING`, `players[].role`, `players[].word`, `wordPair`, `config.customWords`, `votes` targets (`{ [voterId]: 'VOTED' }`), `room.kickedNames`, and internal `glitchGuessState` fields (`pausedRemainingMs`, `pausedTimerDuration`, `packWord`) are stripped from broadcasts.

---

## 4. Game Rules, Roles, Balance & State Machine

### 4.1 Roles & Imposter Cap Balance
1. **`PACK`**: Receives `packWord` (one word from the drawn pair). Wins when all `SIGMA` and `GLITCH` players are eliminated (`+2` pts alive, `+1` pt eliminated).
2. **`SIGMA`**: Receives `sigmaWord` (the complementary word). Wins when `aliveImposters > alivePack || (aliveImposters === alivePack && alivePack === 1)` with `aliveSigmas > 0` (`+2` pts alive, `+1` pt eliminated).
3. **`GLITCH`**: Receives no secret word; receives literal `"You are The gLiTcH"` across `startGame`, `rerollWords`, and `rejoinGame`. Wins via survival (`SIGMA` win if Sigmas remain, else `GLITCH` win) or by correctly guessing `packWord` during `GLITCH_GUESS` (`+3` pts; Sigmas receive `+1` pt).
4. **Unified Imposter Cap:** Across server, Web, and Mobile, total imposters (`ucCount + mrWhiteCount`) are bounded by:
   ```js
   maxImposters = Math.max(1, Math.floor((Math.max(3, playerCount) - 1) / 2))
   ```
   This guarantees `PACK` strictly outnumbers `SIGMA + GLITCH` at the start of every match (`3->1`, `4->1`, `5->2`, `6->2`, `7->3`, `8->3`).

### 4.2 Phase Lifecycle & `GLITCH_GUESS` Grace Timer
```text
  [LOBBY] --(start_game, status==='LOBBY' guard)--> [PLAYING / DESCRIPTION]
                                                         |        ^
                                        turnOrder empty  |        | 5s ROUND_TRANSITION
                                                         v        | (no winner)
                                  [DISCUSSION (if discussionEnabled)]
                                                         |
                                                         v
                                                     [VOTING]
                                                         |
                          +------------------------------+------------------------------+
                          | Glitch eliminated & glitchLastGuess                         | Otherwise
                          v                                                             v
                    [GLITCH_GUESS] <----(30s pause/resume if Glitch disconnects)----> checkWinCondition()
                          |                                                             |
               guess / timeout / skip                                            winner !== null
                          |                                                             v
                          +--------------------------------------------------------> [GAMEOVER]
                                                                               (rematch / return_to_lobby)
```

- **State & Lifecycle Guarantees:**
  - `start_game`: Enforces `room.status === 'LOBBY'`; validates players (`>= 3`), `CUSTOM` pack, and word draw before mutating `room.players` or timers.
  - `rematch`: Validates `GAMEOVER`, host, `>= 3` connected players, and `CUSTOM` pack before pruning disconnected players or wiping roles.
  - `rerollWords`: Forbidden during `GLITCH_GUESS`; validates active connected players (`>= 1`) and draws next pair before clearing timers; updates `turnOrder` with active connected players only (never reviving disconnected, left, or kicked players).
  - `returnToLobby`: Preserves `role`, `word`, `isAlive`, `isEliminated` on `GAMEOVER` until all connected players have `inLobby === true` and `_resetRoomToLobby` runs.
  - `_updateScoreboardOnWin`: Excludes `isSpectator` and `isKicked` players from points, wins, and `gamesPlayed`.
  - `ROUND_TRANSITION`: Emits `room_update` and `full_sync` immediately upon entering `ROUND_TRANSITION`, and `rejoinGame` preserves `turnOrder` membership (appending to end without displacing `turnOrder[0]`) and migrates `descriptions[].playerId` and `lastVoteBallots.ballots[]`.
  - **`GLITCH_GUESS` 30s Grace Timer:** Unrelated disconnects/leaves/kicks never abort `GLITCH_GUESS`. When the guessing Glitch disconnects unexpectedly, the countdown pauses for 30 seconds (`paused: true`, `graceDeadline`, `timer_sync`); reconnecting within 30s resumes the remaining guess timer and re-sends `glitch_guess_prompt`; expiry or host `skip_glitch_guess` resolves the guess as missed.
  - **Spectator Disconnects:** Transient spectator disconnects during `PLAYING` set `isConnected = false` instead of splicing them mid-match (only `leave_room` or `kick_player` splices them).

---

## 5. Verification & Quality Suites

All components have automated test and static-analysis suites run from `undercover-game/`:

| Target | Command | Scope |
| :--- | :--- | :--- |
| **Server Tests** | `npm run test:server` | Jest ESM suites (`tests/regression.test.js`, `tests/features.test.js`, `tests/sanity.test.js`) covering game state machine, token auth, Glitch grace timer, imposter cap, validation, and zero-duplicate word bank. |
| **Web Client Tests** | `npm run test:client` | Vitest + React Testing Library (`src/App.test.jsx`, `src/features.test.jsx`) covering socket lifecycle, `?server=` safety, UI/timer sync, Pass & Play, QR capacity, and shared `AudioContext`. |
| **Web Lint & Build** | `npm run lint:client && npm run build:client` | ESLint (0 errors/warnings) and Vite production bundle. |
| **Mobile Static Analysis** | `cd mobile && flutter analyze --no-pub` | Dart/Flutter analyzer (`No issues found!`). |
| **Mobile Unit & Widget Tests** | `cd mobile && NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost flutter test --no-pub` | `test/features_test.dart` & `test/widget_test.dart` covering models, `GameProvider`, `PassAndPlayProvider`, QR/invite parsing, and UI widgets. |
