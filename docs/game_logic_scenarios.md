# Game Logic & Win Scenarios

This document explains the exact rules used by `GameManager` (`server/gameManager.js`) and the local Pass-and-Play engines (`client/src/utils/passAndPlayEngine.js`, `mobile/lib/providers/pass_and_play_provider.dart`) to assign roles, resolve votes, handle **The gLiTcH** last-guess mechanic, and determine match winners.

---

## 🧠 Core Teams & Stylized Branding
* **Team Good (`'PACK'` — The Pack):** Knows `packWord`.
* **Team Bad (Imposters):**
  * `'SIGMA'` (**The Sigma**): Knows `sigmaWord`.
  * `'GLITCH'` (**The gLiTcH**): Receives `"You are The gLiTcH"` (no secret word).
* **Winner Strings:** `'PACK'`, `'SIGMA'`, `'GLITCH'` (displayed on game-over banners as **THE PACK WINS!**, **THE SIGMA WINS!**, and **"THE gLiTcH WINS!"**).

For standard elimination win math, **The Sigma** and **The gLiTcH** count together as the Imposter force.

---

## 🏆 Win Conditions (`checkWinCondition(room)`)

Evaluated after elimination (or after a Glitch last-guess miss/timeout/skip, or mid-game disconnect/leave/kick):

1. **The Pack Wins (`'PACK'`):**
   * `aliveImposters === 0` (all `SIGMA` and `GLITCH` players are eliminated).
2. **The Imposters Win (`'SIGMA'` or `'GLITCH'`):**
   * **Majority:** `aliveImposters > alivePack`
   * **1v1 Stalemate Breaker:** `aliveImposters === alivePack && alivePack === 1` *(in a 1v1, The Pack cannot outvote the Imposter)*.
   * `checkWinCondition(room)` returns `'SIGMA'` if `aliveSigmas > 0`, otherwise `'GLITCH'` (when only Glitch imposters remain and reach majority or 1v1 parity).
3. **The gLiTcH Solo / Survival Victory (`'GLITCH'`):**
   * Triggered immediately when an eliminated `GLITCH` enters `GLITCH_GUESS` and submits a case-insensitive trimmed exact match for `room.packWord`, **or** via `checkWinCondition(room)` when only `GLITCH` imposters remain (`aliveSigmas === 0`) and reach majority or 1v1 parity.
4. **Game Continues (`null`):**
   * Any other alive ratio — including **2v2** (`2 Pack vs 2 Imposters`), where The Pack can still win if they coordinate votes or imposters split.

---

## 🧪 Scenarios & Edge Cases

### Scenario A: Standard 3-Player Setup (1 Sigma, 2 Pack)
1. Start: `1 Bad vs 2 Good`.
2. Vote eliminates `SIGMA` -> `0 Bad vs 2 Good` -> **`PACK` wins**.
3. Vote eliminates `PACK` -> `1 Bad vs 1 Good` -> **`SIGMA` wins** (`1v1` rule).

### Scenario B: The gLiTcH Last-Guess Mechanic (`glitchLastGuess: true`)
**Setup:** 4 Players (`1 GLITCH`, `3 PACK`), `packWord = "Coffee"`.
1. Vote eliminates `GLITCH`.
2. Instead of immediately ending the match, `room.phase` transitions to `'GLITCH_GUESS'` (`glitchGuessState = { playerId, playerName }`) and `glitch_guess_prompt` is emitted.
3. **Path 1 (Exact Match):** Glitch submits `"  coffee "` -> matches `packWord` -> immediate **`'GLITCH'` victory** (`GAMEOVER`, `+3` scoreboard pts for Glitch, `+1` for any Sigma teammates).
4. **Path 2 (Miss / Timeout / Host `skip_glitch_guess` / Glitch Disconnect):** Treated as a failed guess; `checkWinCondition(room)` runs -> `0 Bad vs 3 Good` -> **`'PACK'` wins**.
5. **If `glitchLastGuess: false`:** Skipping `GLITCH_GUESS` checks `checkWinCondition` right after voting.

### Scenario C: The "Chaos" 2v2 Continuation
**Setup:** 4 Remaining (`1 SIGMA`, `1 GLITCH`, `2 PACK`).
* `aliveImposters = 2`, `alivePack = 2`.
* `2 > 2` is false; `alivePack === 1` is false -> **Game Continues**.

### Scenario D: First Speaker Never gLiTcH (`firstSpeakerNeverGlitch: true`)
* In Round 1 of `startGame`, the starting speaker (`roundStartPlayerId` / `turnOrder[0]`) is chosen uniformly from alive non-spectator players whose `role !== 'GLITCH'` (falling back to any alive player only if every player were Glitch).
* On subsequent rounds (`resolveVoting`), `turnOrder` rotates cleanly starting from the next alive player after `room.roundStartPlayerId`.

### Scenario E: Spectator / Late-Joiner Queue
* A player joining while `room.status === 'PLAYING'` enters with `isSpectator: true, isAlive: false`.
* Spectators are excluded from `turnOrder`, `votes`, `your_info`, and `checkWinCondition` counts.
* On Host `rematch` (or full `return_to_lobby` reset), connected spectators are promoted to active players (`isSpectator = false, isAlive = true, isEliminated = false`).

### Scenario F: Mid-Game Disconnect, Leave, or Host Kick
* `room.turnOrder` stores ordered **`player.id`** strings (not stale numeric array indices).
* On active-game removal (`disconnect`, `leave_room`, or `kick_player`):
  * If `player.isSpectator`, remove cleanly without affecting `turnOrder` or win checks.
  * Otherwise mark `isAlive = false` (and `isEliminated = true` on leave/kick; `isKicked = true` on kick), transfer host if needed, and remove `player.id` from `turnOrder` / `readyToVote`.
  * If `phase === 'VOTING'`, delete `room.votes[player.id]` **and** clear any existing votes targeting `player.id` (notifying affected voters so they can re-vote before `resolveVoting` runs).
  * If `phase === 'GLITCH_GUESS'` and the removed player was the guessing Glitch, resolve as a miss.
  * Re-evaluate `checkWinCondition(room)`; if a win threshold is met, cancel any pending 5s post-vote timer and transition directly to `GAMEOVER`.

---

## 📝 Canonical Functional Logic (`server/gameManager.js`)

```javascript
checkWinCondition(room) {
  const alivePack = room.players.filter(
    p => p.isAlive && !p.isSpectator && p.role === 'PACK'
  ).length;

  const aliveSigmas = room.players.filter(
    p => p.isAlive && !p.isSpectator && p.role === 'SIGMA'
  ).length;

  const aliveGlitches = room.players.filter(
    p => p.isAlive && !p.isSpectator && p.role === 'GLITCH'
  ).length;

  // Sigma and gLiTcH count as ONE imposter force
  const aliveImposters = aliveSigmas + aliveGlitches;

  // 1. Pack Victory
  if (aliveImposters === 0) return 'PACK';

  // 2. Imposter Victory (Majority or 1v1 Stalemate Breaker)
  if (aliveImposters > alivePack || (aliveImposters === alivePack && alivePack === 1)) {
    if (aliveSigmas > 0) return 'SIGMA';
    return 'GLITCH';
  }

  // 3. Continue (including 2v2)
  return null;
}
```

### Canonical Scoreboard Point Formula
At `GAMEOVER`, every active non-spectator player increments `gamesPlayed += 1`:
* **`'PACK'` win:** Each `PACK` player gets `+2` (if `isAlive`) or `+1` (if eliminated), and `wins += 1`.
* **`'SIGMA'` win:** Each `SIGMA` and `GLITCH` player gets `+2` (if `isAlive`) or `+1` (if eliminated), and `wins += 1`.
* **`'GLITCH'` win:** The winning `GLITCH` gets `+3` and `wins += 1`; any `SIGMA` teammates receive `+1`.
