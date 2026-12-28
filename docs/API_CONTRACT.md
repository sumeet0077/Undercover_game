# Sigma Bluff HTTP & Socket.IO API Contract
**Version:** 2.1.0  
**Web Default Endpoint:** `VITE_SERVER_URL` (fallback `http://localhost:3000`, runtime override via `?server=` with explicit confirmation or Landing Settings)  
**Mobile Default Endpoint:** `--dart-define=SERVER_URL` (fallback `https://undercover-backend-uezs.onrender.com`, runtime override via Server Settings or deep-link `&server=` confirmation)

---

## 🌐 HTTP Endpoints

| Method & Path | Response | Purpose |
| :--- | :--- | :--- |
| `GET /` | `200 text/plain`: `"Undercover Server is Running!"` | Legacy uptime string preserved for backward compatibility. |
| `GET /health` | `200 application/json`: `{ "ok": true, "status": "ok", "rooms": <number>, "uptime": <number> }` | Structured JSON health & room-count check used by clients and monitors. |

---

## 🔄 Connection, Authentication & Reconnection Flow
1. **Connect:** Client connects via Socket.IO (`['websocket', 'polling']`).
2. **Latency Heartbeat:** Client emits `ping` with acknowledgement callback to measure round-trip latency (`ms`).
3. **Session Token Issuance:** On `create_room` or `join_room`, the server generates an opaque 256-bit CSPRNG token (`crypto.randomBytes(32).toString('base64url')`, 43 chars) and sends it **privately** to the calling socket in `room_created` (`{ roomId, room, sessionToken }`).
   - Only the SHA-256 hex digest is stored server-side in a private non-broadcast map (`roomSessionHashes`).
   - Tokens are **never** included in `room_update`, `player_joined`, `full_sync`, `game_over.allRoles`, QR codes, or invite URLs.
   - Clients persist `{ roomId, playerName, sessionToken }` locally (Web `localStorage`: `uc_roomId`, `uc_getName`, `uc_sessionToken`; Mobile `SharedPreferences`: `lastRoomId`, `playerName`, `sessionToken`).
   - On Web `?server=<url>` or Mobile `&server=<url>` invite links, clients require explicit user confirmation before connecting/switching servers and clear any previously stored `roomId` and `sessionToken`.
4. **Authenticated Rejoin:** On `connect` (only when stored `roomId`, `playerName`, and `sessionToken` all exist), client emits `rejoin_game { roomId, playerName, sessionToken }`.
   - Server verifies the SHA-256 digest via `crypto.timingSafeEqual`, enforces sliding-window rate limiting (max 5 failed attempts per 15,000 ms per room+player), preserves the same `sessionToken` across valid reconnect retries, and evicts `oldSocket` from the Socket.IO room (`oldSocket.leave(roomId)`).
   - Tokens are revoked on `leave_room`, `kick_player`, disconnect-pruning, or room destruction.
5. **Foreground Resume:** On browser tab visibility restore or mobile lifecycle resume, client emits `request_sync { roomId }` to receive `full_sync` + server `timestamp` for timer clock-offset calibration.

---

## 📤 Client -> Server Events

| Event | Payload | Validation & Server Behavior |
| :--- | :--- | :--- |
| `create_room` | `{ playerName, avatar? }` | Trims `playerName` (non-empty, max 24 Unicode characters); creates room with default `config` (all timers `0` / Off) and `scoreboard`; issues `sessionToken` and emits `room_created { roomId, room, sessionToken }` privately to creator. |
| `join_room` | `{ roomId, playerName, avatar? }` | Case-insensitive `roomId`. Trims `playerName` (non-empty, max 24 characters). Rejects `"Room not found"`, kicked players (`room.kickedNames` across all phases: `"You were removed from this room"`), or case-insensitive duplicate names (`"Name taken"`). Joining during `PLAYING` adds player with `isSpectator: true, isAlive: false` and sends `full_sync` + `notification`. Issues `sessionToken` and emits `room_created { roomId, room, sessionToken }` **only** to joiner; `room_update` & `player_joined` to room. |
| `rejoin_game` | `{ roomId, playerName, sessionToken }` | Throttled (5 failures / 15s -> `rejoin_failed`: `"Too many rejoin attempts. Please wait."`). Verifies `sessionToken` via SHA-256 + `crypto.timingSafeEqual` (`"Invalid session token"`). Rejects kicked players (`isKicked` or `kickedNames`: `"You were removed from this room"`). Case-insensitive `playerName` match. Evicts `oldSocket` from room (`leave(roomId)`). Migrates `oldId -> socket.id` across `player.id`, `room.votes` (keys & targets), `room.turnOrder`, `room.roundStartPlayerId`, `room.readyToVote`, `room.descriptions[].playerId`, `room.lastVoteBallots.ballots[]` (`voterId` & `targetId`), and `room.glitchGuessState.playerId`. During `DESCRIPTION` (if not yet spoken in `descriptions`) or `ROUND_TRANSITION`, appends `socket.id` to the end of `turnOrder` if missing without displacing `turnOrder[0]`. Revives `isAlive = true` only if `!isEliminated && !isSpectator`. If rejoining as the disconnected Glitch during `GLITCH_GUESS`, cancels the 30s grace timer, unpauses `glitchGuessState`, reschedules remaining guess time (or clears deadline if untimed), broadcasts `timer_sync` + `room_update` + `full_sync`, and sends `glitch_guess_prompt`. Sends `your_info` (when active in `PLAYING`), `room_update`, `full_sync`, `timer_sync` (if `phaseDeadline` is active), `update_votes` broadcast (if `VOTING`), `vote_confirmed` (if already voted in `VOTING`), and `game_over` (if `GAMEOVER`, including `glitchGuess` when present). |
| `update_config` | `{ roomId, config }` | Host-only in `LOBBY`. Normalizes `config` via `normalizeConfig(rawConfig, activePlayerCount)` (imposter cap `Math.max(1, Math.floor((playerCount - 1) / 2))`, explicit `discussionEnabled` handling, deduplicated/length-bounded `customWords`) and emits `room_update`. |
| `update_avatar` | `{ roomId, avatar }` | Updates player's `avatar` (`0..9` or emoji string `<= 16` chars) and matching `scoreboard` entry; emits `room_update`. |
| `start_game` | `{ roomId, config? }` | Host-only; strictly enforces `room.status === 'LOBBY'`. Validates caller, `>= 3` active connected non-spectator players, `CUSTOM` category `>= 1` valid pair, and draws first pair **before** pruning disconnected players (revoking their session tokens) or mutating timers. Enforces `firstSpeakerNeverGlitch` on Round 1, initializes `roundStartPlayerId` & `turnOrder` (ordered `player.id` array), schedules turn timer if `turnTimerSeconds > 0`, and emits `game_started`, `full_sync`, `your_info` (per active player), `timer_sync` (only if timed), and `room_update`. |
| `submit_description` | `{ roomId, description }` | Valid in `phase === 'DESCRIPTION'` for alive `turnOrder[0]`. Appends clue (max 200 chars), advances `turnOrder`, or transitions to `DISCUSSION` (if `discussionEnabled`) or `VOTING`. |
| `advance_verbal_turn` | `{ roomId }` | Valid when `phase === 'DESCRIPTION' && config.verbalMode === true` and caller is Host or current speaker. Records `{ playerId, name, text: '🎙️ Spoken aloud', isVerbal: true }` and advances turn. |
| `toggle_ready_vote` | `{ roomId }` | Valid in `phase === 'DISCUSSION'` for alive non-spectators. Toggles caller in `room.readyToVote`; transitions to `VOTING` when all alive players are ready. |
| `force_start_vote` | `{ roomId }` | Host-only in `phase === 'DISCUSSION'`. Immediately transitions to `VOTING`. |
| `submit_vote` | `{ roomId, targetId }` | Valid **only** in `phase === 'VOTING'` for alive non-spectators; `targetId` must be `'SKIP'` or an alive non-spectator `player.id` **other than `voterId`** (self-votes rejected with `error`: `"You cannot vote for yourself"`). Emits redacted `update_votes`, `full_sync`, and private `vote_confirmed { targetId }`. Calls `resolveVoting` when all alive players have voted. |
| `submit_glitch_guess` | `{ roomId, guess }` | Valid in `phase === 'GLITCH_GUESS'` by `glitchGuessState.playerId`. Case-insensitive trimmed comparison against `packWord`. Exact match ends game with `winners = 'GLITCH'` (`+3` pts); miss continues via `checkWinCondition`. |
| `skip_glitch_guess` | `{ roomId }` | Host-only in `phase === 'GLITCH_GUESS'` (available when `glitchGuessTimerSeconds === 0` Off **or** when `glitchGuessState.paused === true` during the 30s disconnect grace window to end the wait immediately). Emits `glitch_guess_result` (`skipped: true`, plus `disconnected: true` if paused) and proceeds with `checkWinCondition`. |
| `kick_player` | `{ roomId, targetId }` | Host-only; cannot target self. Marks `target.isKicked = true`, records lowercased name in `room.kickedNames` (blocking rejoin/re-entry across all phases), revokes `sessionToken`, emits `kicked_from_room` to target, removes socket from room, and executes active-player recovery (turn/vote/host/win checks, isolated from aborting `GLITCH_GUESS` for unrelated players). |
| `transfer_host` | `{ roomId, targetId }` | Host-only; promotes connected target to `isHost = true`, emits `notification`, `room_update`, and `full_sync`. |
| `reshuffle_words` | `{ roomId }` | Host-only during `PLAYING`; rejected in `phase === 'GLITCH_GUESS'`. Validates `>= 1` active connected non-kicked non-spectator player and draws next non-repeating pair from `sessionDeck` **before** clearing timers. Keeps roles (preserving `"You are The gLiTcH"`), updates words and revives/places in `turnOrder` **only** active connected players (also refreshes `word` for non-eliminated disconnected players without reviving them), resets `round = 1`, and clears descriptions/votes/history. |
| `return_to_lobby` | `{ roomId }` | Valid in `GAMEOVER`. Marks caller `inLobby = true` **without** wiping `role`/`word`/`isAlive`/`isEliminated` while `room.status === 'GAMEOVER'`. When all connected players have `inLobby === true`, prunes disconnected players (revoking their session tokens), promotes host if needed, resets to `LOBBY` while **preserving `sessionDeck`, `scoreboard`, `matchCount`, `config`, and `avatar`s**, clears `room.glitchGuess`, and resets spectators to active players. |
| `rematch` | `{ roomId }` | Host-only in `GAMEOVER`. Validates `>= 3` connected players and `CUSTOM` `>= 1` pair **before** pruning disconnected players (revoking their session tokens), promoting connected spectators to active players, or wiping roles/words. Preserves `sessionDeck` & `scoreboard`, and starts the next match immediately. |
| `typing_start` / `typing_stop` | `{ roomId }` | Enforces active connected non-kicked non-spectator room membership & Socket.IO room membership; broadcasts `player_typing { playerId: socket.id, playerName, isTyping }` to other room sockets. |
| `send_reaction` | `{ roomId, emoji }` | Enforces active connected non-kicked room membership & Socket.IO room membership; validates `emoji` is a non-empty trimmed string of `1..8` Unicode codepoints; broadcasts `receive_reaction { emoji, id, senderName }` to room. |
| `request_sync` | `{ roomId }` | Enforces active connected non-kicked room membership & Socket.IO room membership; emits `full_sync { room: sanitizeRoom(room), timestamp: Date.now() }` + `vote_confirmed` if caller already voted in `VOTING`. |
| `ping` | `(cb)` | Invokes `cb()` for RTT latency measurement. |
| `leave_room` | `{ roomId }` | Revokes `sessionToken`, cleanly removes player (with active-game recovery, isolated from aborting `GLITCH_GUESS` for unrelated players), and emits `left_room_success`. |
| `end_game` | `{ roomId }` | Host-only. Cancels room timers, revokes all room session tokens & throttle state, destroys room, and emits `room_destroyed`. |

---

## 📥 Server -> Client Events

| Event | Payload | Description |
| :--- | :--- | :--- |
| `room_created` | `{ roomId, room, sessionToken }` | Sent **privately only** to the creating or joining socket with sanitized `room` and opaque 256-bit `sessionToken`. Never broadcast to other sockets. |
| `room_update` | `room` (Sanitized `Room`) | Authoritative room snapshot emitted on joins, leaves, kicks, config/avatar updates, disconnects, phase updates, and state resets. |
| `full_sync` | `{ room, timestamp }` | Authoritative sanitized `room` plus server `timestamp` (ms) for timer clock-offset calculation. |
| `player_joined` | `{ player }` | Notifies room members when a new player or spectator joins. |
| `your_info` | `{ role, word, showRole }` | Private secret assignment. `role` is `null` for `PACK`/`SIGMA` when `showRole === false`; `GLITCH` always receives `{ role: 'GLITCH', word: 'You are The gLiTcH', showRole }`. |
| `game_started` | `{ status, phase, currentTurn, phaseDeadline, timerDuration }` | Signals transition from Lobby to Game screen (and emitted on `reshuffle_words` / `rematch` / `rejoin_game` in `PLAYING`). |
| `update_descriptions` | `[{ playerId, name, text, isVerbal? }]` | Updated clue list for the current round. |
| `next_turn` | `{ currentTurn, phaseDeadline, timerDuration }` | Socket ID of the next active speaker (`turnOrder[0]`) plus updated turn deadline and timer duration (`null` / `0` if untimed). |
| `phase_change` | `{ phase, phaseDeadline, timerDuration }` | Transitioned phase (`'DESCRIPTION' | 'DISCUSSION' | 'VOTING' | 'GLITCH_GUESS' | 'GAMEOVER'`). |
| `timer_sync` | `{ phase, phaseDeadline, timerDuration, serverNow, paused?, graceDeadline? }` | Timer state emitted **only** when a timed phase starts (`timerDuration > 0` — **omitted** when timer is `0` / Off), on active `rejoin_game` when `phaseDeadline` is set, and on `GLITCH_GUESS` pause/resume (`paused: true/false`, `graceDeadline: number \| null`). |
| `update_votes` | `{ count, total, votes }` | Real-time vote count. During `VOTING`, `votes` is redacted (`{ [voterId]: 'VOTED' }`). |
| `vote_confirmed` | `{ targetId }` | Private confirmation sent only to the voting socket (`targetId` or `'SKIP'`). |
| `voting_result` | `{ result, eliminated, ballots, round }` | Post-vote outcome (`'Eliminated' | 'Tie' | 'Skipped'`), `eliminated: { id, name, role } | null`, and `ballots: [{ voterId, voterName, targetId, targetName }]`. |
| `glitch_guess_prompt` | `{ playerId, playerName, phaseDeadline, timerDuration, paused? }` | Sent when a `GLITCH` is voted out and `glitchLastGuess` is enabled (and privately on Glitch reconnect). Supersedes `voting_result` overlay. |
| `glitch_guess_result` | `{ playerId, playerName, guess, correct, timedOut?, skipped?, disconnected?, kicked? }` | Announces whether the Glitch guessed `packWord` correctly, or ended via timeout (`timedOut: true`), host skip/immediate-resume (`skipped: true`), unexpected disconnect grace expiry (`disconnected: true, timedOut: true`), explicit leave (`disconnected: true`), or kick (`disconnected: true, kicked: true`). |
| `new_round` | `{ phase, currentTurn, round, phaseDeadline, timerDuration }` | Emitted after the 5s `ROUND_TRANSITION` delay when no winner is reached. |
| `game_over` | `{ winners, allRoles, wordPair, scoreboard, glitchGuess? }` | Match end (`winners`: `'PACK' | 'SIGMA' | 'GLITCH'`). Reveals full roles, words, `wordPair`, cumulative `scoreboard`, and `glitchGuess` when Glitch won via guess. Never contains `sessionToken` or token hashes. |
| `player_typing` | `{ playerId, playerName, isTyping }` | Typing status indicator for player cards and clue feed. |
| `receive_reaction` | `{ emoji, id, senderName }` | Floating emoji reaction event. |
| `player_disconnected` | `player.name` (String) | Broadcast when an active player disconnects unexpectedly during `PLAYING`. |
| `kicked_from_room` | `{ roomId, reason, message }` | Sent privately to a kicked player. |
| `player_kicked` | `{ playerId, playerName }` | Broadcast to room when a player is kicked. |
| `rejoin_failed` | `message` (String) | Sent when `rejoin_game` fails (expired room, invalid/missing `sessionToken`, rate limit, or kicked player). |
| `room_destroyed` | `null` | Host ended room via `end_game`. |
| `left_room_success` | `undefined` | Acknowledges `leave_room`. |
| `notification` | `{ message }` | Informational toast (e.g., host transfer, vote target left, spectator queued). |
| `error` | `message` (String) | Validation/action error toast. |

---

## ⏱️ `GLITCH_GUESS` 30-Second Disconnect Grace Timer
1. **Unrelated Disconnect / Leave / Kick:** If any player *other than* `glitchGuessState.playerId` disconnects, leaves, or is kicked during `GLITCH_GUESS`, the server removes them from `turnOrder`, transfers host if needed, emits `room_update` + `full_sync`, and returns without aborting `GLITCH_GUESS` or checking win conditions prematurely.
2. **Glitch Leave / Kick:** If the guessing Glitch explicitly leaves (`leave_room`) or is kicked (`kick_player`), their session token is revoked, `glitch_guess_result` is emitted (`disconnected: true`, plus `kicked: true` on kick), and `_resolveGlitchGuessMiss` proceeds immediately.
3. **Glitch Unexpected Disconnect:**
   - Captures remaining active guess time (`pausedRemainingMs`, `pausedTimerDuration`) internally on the server.
   - Sets `glitchGuessState.paused = true` and `graceDeadline = Date.now() + 30000` (`room.phaseDeadline = graceDeadline`, `room.timerDuration = 30`).
   - Emits `timer_sync { phase: 'GLITCH_GUESS', phaseDeadline: graceDeadline, timerDuration: 30, paused: true, graceDeadline, serverNow }`, `room_update`, and `full_sync`.
4. **Glitch Reconnect Within 30s:**
   - Cancels the 30s grace timer, sets `paused = false` and `graceDeadline = null`, and restores `pausedRemainingMs` directly (without clamping short remaining durations up to 15s; untimed guesses restore `phaseDeadline = null, timerDuration = 0`).
   - Broadcasts `timer_sync { phase: 'GLITCH_GUESS', phaseDeadline, timerDuration, paused: false, graceDeadline: null, serverNow }`, `room_update`, and `full_sync`, and sends `glitch_guess_prompt` to the rejoining Glitch socket.
5. **Grace Expiry or Host Immediate-Resume:**
   - If 30s expire without reconnect, emits `glitch_guess_result { playerId, playerName, guess: null, correct: false, timedOut: true, disconnected: true }` and resolves as missed.
   - The host may end the wait immediately at any time while `paused === true` via `skip_glitch_guess`, emitting `glitch_guess_result { playerId, playerName, guess: null, correct: false, skipped: true, disconnected: true }`.

---

## 🧩 Canonical Data Schemas & Anti-Cheat Redaction

### `RoomConfig` (`room.config`)
```json
{
  "ucCount": 1,
  "mrWhiteCount": 0,
  "showRole": false,
  "turnTimerSeconds": 0,
  "voteTimerSeconds": 0,
  "discussionTimerSeconds": 0,
  "glitchGuessTimerSeconds": 0,
  "discussionEnabled": false,
  "category": "ALL",
  "customWords": [],
  "customWordCount": 0,
  "verbalMode": false,
  "firstSpeakerNeverGlitch": true,
  "glitchLastGuess": true,
  "preset": "CUSTOM"
}
```
* **Imposter Cap:** `maxImposters = Math.max(1, Math.floor((Math.max(3, playerCount) - 1) / 2))` so `PACK` strictly outnumbers `SIGMA + GLITCH` at match start (`3->1`, `4->1`, `5->2`, `6->2`, `7->3`, etc.). Values exceeding `maxImposters` or `< 1` total imposters are clamped/normalized across server, Web, and Mobile.
* **Pre-Vote Discussion (`discussionEnabled`):**
  * If `raw.discussionEnabled === false` explicitly -> `discussionEnabled = false` **and** `discussionTimerSeconds = 0`.
  * Else if `raw.discussionEnabled === true` -> `discussionEnabled = true` (retains normalized `discussionTimerSeconds`).
  * Else (`undefined`) -> `discussionEnabled = discussionTimerSeconds > 0`.
* **Timers:** `0` (Off) or clamped integer in `15..180` (`'off'`, `null`, `undefined`, `<= 0` normalize to `0`).
* **Categories:** `'ALL' | 'EASY' | 'MEDIUM' | 'TRICKY' | 'PLACES' | 'CONCEPTS' | 'CUSTOM'`.
* **Presets:** `'CUSTOM' | 'CLASSIC' | 'CHAOS' | 'BLITZ' | 'LIVING_ROOM'`.
* **Custom Words:** Max 100 pairs; each word trimmed & length-bounded (`<= 60` chars); empty or case-insensitively equal pairs rejected; case-insensitively deduplicated (`wordA.toLowerCase()::wordB.toLowerCase()`).
* **Custom Words Redaction:** During `PLAYING`, `room.config.customWords` is stripped to `[]` in broadcasts while `customWordCount` stays visible; restored in `LOBBY` and `GAMEOVER`.

### `Player` (`room.players[]`)
```json
{
  "id": "socket-id",
  "name": "Alice",
  "isHost": true,
  "role": null,
  "word": null,
  "isAlive": true,
  "isEliminated": false,
  "isSpectator": false,
  "isKicked": false,
  "isConnected": true,
  "inLobby": false,
  "avatar": 0
}
```
* **`avatar`:** Integer `0..9` (canonical pet index `['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯']`) or validated emoji string (max 16 chars).
* **Security:** `sessionToken` and `sessionTokenHash` are never stored on `Player` objects or broadcast in `sanitizePlayer` / `game_over.allRoles`.

### Sanitized `Room` Broadcast Shape
```json
{
  "id": "ABCD12",
  "status": "LOBBY | PLAYING | GAMEOVER",
  "phase": "null | DESCRIPTION | DISCUSSION | VOTING | GLITCH_GUESS | ROUND_TRANSITION | GAMEOVER",
  "players": [],
  "currentTurnIndex": 0,
  "roundStartPlayerId": "socket-id",
  "turnOrder": ["socket-id"],
  "descriptions": [{ "playerId": "...", "name": "...", "text": "...", "isVerbal": false }],
  "previousRounds": [],
  "votes": { "voterId": "VOTED" },
  "readyToVote": ["playerId1"],
  "lastVoteBallots": {
    "round": 1,
    "result": "Eliminated | Tie | Skipped",
    "eliminated": { "id": "...", "name": "...", "role": "PACK | SIGMA | GLITCH" },
    "ballots": [{ "voterId": "...", "voterName": "...", "targetId": "...", "targetName": "..." }]
  },
  "glitchGuessState": {
    "playerId": "...",
    "playerName": "...",
    "paused": false,
    "graceDeadline": null
  },
  "glitchGuess": null,
  "phaseDeadline": 1735400000000,
  "timerDuration": 45,
  "wordPair": null,
  "deckStatus": { "remaining": 120, "total": 121 },
  "round": 1,
  "matchCount": 1,
  "winners": null,
  "scoreboard": [
    { "name": "Alice", "avatar": 0, "points": 2, "wins": 1, "gamesPlayed": 1 }
  ],
  "config": {}
}
```
* During `PLAYING`: `players[].role` = `null`, `players[].word` = `null`, `wordPair` = `null`, `votes` = `{ [voterId]: 'VOTED' }`, `glitchGuessState.pausedRemainingMs` / `glitchGuessState.pausedTimerDuration` / `glitchGuessState.packWord` / `room.kickedNames` are never exposed.
* On `GAMEOVER`: `wordPair`, `players[].role`, `players[].word`, `config.customWords`, `glitchGuess` (when applicable), and `scoreboard` are unredacted. Kicked players (`isKicked: true`) are excluded from scoreboard points, wins, and `gamesPlayed`.

### Invite URL, Deep-Link & QR Contract
* **Web Invite URL:** `https://<host>/?room=<ROOM_ID>[&server=<ENCODED_SERVER_URL>]` (also accepts `?code=<ROOM_ID>`).
* **Mobile Deep Link:** `sigmabluff://join?room=<ROOM_ID>[&server=<ENCODED_SERVER_URL>]`.
* **Room Code Pattern:** `^[A-Z0-9]{4,12}$` unified across Web and Mobile.
* **QR Quiet Zone & Capacity:** `quietZone = 4` across Web and Mobile; payloads exceeding QR capacity (Web 152 bytes, Mobile 134 bytes) fall back gracefully without throwing uncaught UI errors. Never include `sessionToken` in invites or QR codes.
