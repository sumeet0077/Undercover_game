# Sigma Bluff Project Context

**Brand Name:** SigmaBluff (One word for brand, "Sigma Bluff" for SEO)

## 🎨 Branding & Design
* **Theme:** "Cool, Independent, Mastermind." Dark mode, neon accents, sleek UI.
* **Colors (Web & Mobile Theme):**
  * **Background:** Dark Slate/Black (`#0f172a` / `bg-slate-900`)
  * **Primary:** Violet/Purple (`#8b5cf6` / `text-primary`)
  * **Secondary:** Pink/Rose (`#ec4899`)
  * **Accents:** Cyan (`#06b6d4` — The Pack), Red (`#ef4444` — The Sigma / Eliminated), Orange (`#f97316` — The gLiTcH).
* **Typography:** Modern Sans-serif (Inter / Roboto).
* **Intentional Stylized Spelling:**
  * Canonical server role keys are `'PACK'`, `'SIGMA'`, `'GLITCH'` (and winner values `'PACK'`, `'SIGMA'`, `'GLITCH'`).
  * Display names use **The Pack**, **The Sigma**, and the intentional stylized **"The gLiTcH"**, **"You are The gLiTcH"**, and **"THE gLiTcH WINS!"** across Web and Mobile UIs.

---

## 🎮 Game Rules & Core Loop
1. **Roles:**
   * **`PACK` (The Pack):** Knows the majority word (`packWord`). Goal: Identify and eliminate all imposters.
   * **`SIGMA` (The Sigma):** Knows a slightly different minority word (`sigmaWord`). Goal: Blend in and outlast/outnumber The Pack.
   * **`GLITCH` (The gLiTcH):** Knows NO word (`"You are The gLiTcH"`). Goal: Bluff clues without being caught, or win immediately by guessing the Pack word if voted out (`GLITCH_GUESS`).
2. **Phases:**
   * **`LOBBY`:** Players join with emoji avatars, host configures role counts/presets/timers/word category/custom packs, or shares QR code / `sigmabluff://` invite links.
   * **`DESCRIPTION`:** Active players give 1-word/short clues in `turnOrder` (typed or spoken aloud in **Verbal Mode**). Round 1 respects `firstSpeakerNeverGlitch` when enabled.
   * **`DISCUSSION` *(Optional)*:** Pre-vote discussion phase when `discussionEnabled` or `discussionTimerSeconds > 0`. Players toggle Ready-to-Vote (`toggle_ready_vote`), or the host triggers `force_start_vote`.
   * **`VOTING`:** Alive non-spectators vote to eliminate a player or `'SKIP'`. Mid-vote target identities are redacted (`{ [voterId]: 'VOTED' }`); voters receive private `vote_confirmed`.
   * **`GLITCH_GUESS` *(Optional)*:** If `glitchLastGuess !== false` and a `GLITCH` is eliminated by vote, the game pauses for one guess at `packWord` (with optional timer or Host `skip_glitch_guess`).
   * **`GAMEOVER`:** Full roles, words, `wordPair`, and cumulative `scoreboard` are revealed. Host can trigger **Instant Rematch** (`rematch`) or players can return to lobby (`return_to_lobby`).
3. **Win Conditions:**
   * **The Pack Wins (`'PACK'`):** All `SIGMA` and `GLITCH` players are eliminated (`aliveImposters === 0`).
   * **The Imposters Win (`'SIGMA'` or `'GLITCH'`):** When `aliveImposters > alivePack` OR `1v1` stalemate (`aliveImposters === 1 && alivePack === 1`), `checkWinCondition(room)` returns `'SIGMA'` if `aliveSigmas > 0`, otherwise `'GLITCH'` (when only Glitch imposters remain and reach parity/1v1).
   * **The gLiTcH Wins (`'GLITCH'`):** An eliminated `GLITCH` guesses `packWord` correctly during `GLITCH_GUESS`, or only `GLITCH` imposters remain (`aliveSigmas === 0`) and reach majority/1v1 parity.
   * **2v2 Continuation:** If `2 Pack vs 2 Imposters`, the game **CONTINUES** (custom rule).

---

## 🛡️ Anti-Cheat Secret State Redaction
During `room.status === 'PLAYING'`, all room-wide server broadcasts (`room_created`, `room_update`, `full_sync`, `update_votes`, `player_joined`) pass through `GameManager.sanitizeRoom(room)` and strictly redact:
* Every player's `role` (`null`) and `word` (`null`).
* `room.wordPair` (`null`), `packWord` / `sigmaWord` (omitted), and raw `sessionDeck` indices (exposing only `deckStatus: { remaining, total }`).
* `room.config.customWords` (emptied to `[]` during `PLAYING`, exposing `customWordCount` instead).
* Mid-vote `room.votes` targets during `phase === 'VOTING'` (replaced with `'VOTED'`).
* `room.glitchGuessState.packWord` (omitted; only `{ playerId, playerName }` is broadcast).

Secret role/word data is delivered **only** to the owning socket via `your_info` (respecting `config.showRole === false` for `PACK`/`SIGMA`, while always identifying `GLITCH` with `"You are The gLiTcH"`). Spectators never receive `your_info`. Full unredacted state is revealed on `GAMEOVER`.

---

## ✨ House-Party Features & Cross-Platform Parity
Both Web (`client/`) and Mobile (`mobile/`) stay synchronized via the shared Socket.IO server and feature parity modules:
1. **Turn, Voting, Discussion & Glitch-Guess Timers (with Explicit Off Option):** Every timer (`turnTimerSeconds`, `voteTimerSeconds`, `discussionTimerSeconds`, `glitchGuessTimerSeconds`) supports explicit `0` (Off, default for new lobbies) or `15..180` seconds, synchronized via `phaseDeadline` and server `clockOffset`.
2. **Word Category Selector, Custom Word Packs & Non-Repeating Session Deck:** Categories (`ALL`, `EASY`, `MEDIUM`, `TRICKY`, `PLACES`, `CONCEPTS`, `CUSTOM`) + custom word pair editor + `sessionDeck` tracking across rounds, rerolls, and rematches.
3. **QR Code & Deep-Link Invites:** Zero-dependency ISO/IEC 18004 QR generator on Web (`/?room=`) and Mobile (`sigmabluff://join?room=`), plus smart invite parser.
4. **Single-Device Pass-and-Play Mode:** Offline local engine on both Web (`PassAndPlay.jsx`) and Mobile (`PassAndPlayScreen`) with privacy-curtained handoffs, timers (including Off), and cumulative scoreboard.
5. **The gLiTcH Last-Guess Mechanic:** Eliminated Glitch gets 1 chance to guess the Pack word (and Host can skip if `glitchGuessTimerSeconds === 0`).
6. **Host Kick & Transfer-Host Controls:** `kick_player` and `transfer_host` in Lobby and Game rooms with mid-game recovery.
7. **Live Typing Indicators:** Debounced `typing_start` / `typing_stop` events rendered in player cards and clue feed.
8. **Verbal / Living-Room Clues Mode:** `verbalMode` replaces typed clues with spoken prompts + `"Done Speaking"` / Host `"Next Speaker"` (`advance_verbal_turn`).
9. **Post-Vote Ballot Reveal:** `voting_result` and `room.lastVoteBallots` show `"Voter ➔ Target / SKIP"` without leaking secret roles.
10. **Pre-Vote Discussion & Ready-to-Vote Lock:** Optional `DISCUSSION` phase with `toggle_ready_vote`, `force_start_vote`, and Off timer option.
11. **Smart Role Presets & First Speaker Protection:** `CLASSIC`, `CHAOS`, `BLITZ`, `LIVING_ROOM` presets + `firstSpeakerNeverGlitch` (default `true`).
12. **Multi-Match Party Scoreboard & Instant Rematch:** Cumulative points/wins/gamesPlayed across matches + Host `rematch` promoting spectators.
13. **Cross-Platform Emoji Avatars & Independent SFX/TTS Mutes:** Shared 10-emoji canonical list + 20-emoji curated picker + custom emoji input (`update_avatar`), persisted locally alongside separate SFX & TTS mute toggles.
14. **Shoulder-Surfing Auto-Hide Word Card:** Hold-to-Reveal and Tap-to-Peek with 4-second auto-collapse countdown.
15. **Spectator / Late-Joiner Queue:** Players joining mid-game enter as `isSpectator: true`, view clues and send reactions, and automatically join the active roster on `rematch` or lobby reset.

---

## 📂 Project Structure
* `server/`: Node.js ESM + Express 5 + Socket.IO 4 backend (`GameManager`, `words.js`, Jest suite).
* `client/`: React 19 + Vite 7 + Tailwind v4 Web client (Online + Pass-and-Play + Vitest suite).
* `mobile/`: Flutter / Dart multi-platform client (Online + Pass-and-Play + deep links + Flutter test suite).

## 🛠️ Critical Sync Notes
* **Rejoin & Resume:** Server migrates `oldSocketId -> newSocketId` across `turnOrder`, `votes`, `roundStartPlayerId`, `readyToVote`, and `glitchGuessState`. Clients emit `rejoin_game` on reconnect and `request_sync` on app/tab resume.
* **Source of Truth:** Always treat sanitized `room_update` and `full_sync` as the authoritative state (`room.status`, `room.phase`, `room.turnOrder`, `room.phaseDeadline`).
* **Configurable Server Endpoint:** Web reads `VITE_SERVER_URL`, `?server=<url>`, or `localStorage` (`uc_serverUrl`). Mobile reads `--dart-define=SERVER_URL` or `SharedPreferences` (`serverUrl`) via the Landing Server Settings dialog.
