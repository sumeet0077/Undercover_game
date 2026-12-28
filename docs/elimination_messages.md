# Elimination Messages, Ballot Reveal & Glitch Last-Guess Logic

This document details how voting outcomes, post-vote ballots, elimination audio, and **The gLiTcH** last-guess prompts are constructed across Server, Web, and Mobile clients.

---

## 🛠️ Server Payload (`voting_result` & `glitch_guess_prompt`)

When voting completes in `server/gameManager.js`, the server emits `voting_result` (and stores `room.lastVoteBallots`):

```json
{
  "result": "Eliminated",
  "round": 1,
  "eliminated": {
    "id": "socket-2",
    "name": "Rahul",
    "role": "SIGMA"
  },
  "ballots": [
    { "voterId": "socket-1", "voterName": "Sumeet", "targetId": "socket-2", "targetName": "Rahul" },
    { "voterId": "socket-2", "voterName": "Rahul", "targetId": "SKIP", "targetName": "SKIP" }
  ]
}
```

### Canonical Role Values & Display Labels
| Server `role` | Display Name | Stylized / Secret Card Text | Elimination Audio (`civilian_win.wav` / `undercover_win.wav`) |
| :--- | :--- | :--- | :--- |
| `'PACK'` | **The Pack** | Secret word only (or Pack badge if `showRole`) | Plays `undercover_win.wav` / imposter sting (Pack member lost!) |
| `'SIGMA'` | **The Sigma** | Secret word only (or Sigma badge if `showRole`) | Plays `civilian_win.wav` / relief chime (Imposter caught!) |
| `'GLITCH'` | **The gLiTcH** | `"You are The gLiTcH"` | Plays `civilian_win.wav` / relief chime (Imposter caught!) |

* Note: Spectators are never eligible to vote or be eliminated, and `ballots` exposes **who voted for whom** (`"Voter ➔ Target / SKIP"`) without exposing any voter's or surviving player's secret `role` or `word`.

---

## 🌐 Website (`client/src/components/GameRoom.jsx`)

1. **Header:**
   * `result === 'Tie'` -> `TIE - NO ELIMINATION`
   * `result === 'Skipped'` -> `VOTE SKIPPED`
   * `result === 'Eliminated'` -> `ELIMINATED`
2. **Eliminated Player Block:**
   * Displays 💀, `eliminated.name`, and formatted role (`The Pack`, `The Sigma`, or `The gLiTcH`).
3. **Post-Vote Ballot Reveal:**
   * Iterates `eliminatedInfo.ballots` and renders each ballot row (`voterName ➔ targetName`) so the room can see who voted together or skipped.
4. **Elimination Audio (`client/src/utils/sound.js`):**
   * Calls `playRoleSound(eliminated.role, { muted: sfxMutedRef.current })`:
     * `'PACK'` -> plays dark/warning imposter tone (`'SIGMA'` sting).
     * `'SIGMA'` / `'GLITCH'` -> plays positive Pack tone.
5. **The gLiTcH Last-Guess Transition:**
   * If `eliminated.role === 'GLITCH'` and `room.config.glitchLastGuess !== false`, the server emits `glitch_guess_prompt` and switches `phase` to `'GLITCH_GUESS'`.
   * The Web client immediately dismisses/supersedes the `voting_result` modal and displays the Glitch Last-Guess overlay (`submit_glitch_guess` for the Glitch, waiting/skip view with Host `"Skip Guess"` button when `glitchGuessTimerSeconds === 0` for others).

---

## 📱 Mobile App (`mobile/lib/screens/game_screen.dart`)

1. **Header & Role Mapping:**
   * `_getRoleDisplayName(role)`:
     * `'PACK'` -> `'The Pack'`
     * `'SIGMA'` -> `'The Sigma'`
     * `'GLITCH'` -> `'The gLiTcH'`
   * Outcome header:
     * `'Tie'` -> `'TIE - NO ELIMINATION'`
     * `'Skipped'` -> `'VOTE SKIPPED'`
     * `'Eliminated'` -> `'ELIMINATED'`
2. **Output Examples:**
   * **`PACK` Eliminated:** `ELIMINATED` / 💀 / `Sumeet` / `was The Pack`
   * **`SIGMA` Eliminated:** `ELIMINATED` / 💀 / `Rahul` / `was The Sigma`
   * **`GLITCH` Eliminated:** `ELIMINATED` / 💀 / `Whitey` / `was The gLiTcH`
3. **Post-Vote Ballot Reveal & Audio:**
   * Renders the `ballots` breakdown (`voterName ➔ targetName`) inside the elimination overlay card.
   * When `eliminatedInfo` updates with `eliminated != null`, `AudioService.instance.playEliminationSound(role)` is triggered cleanly by `GameProvider` on elimination unless superseded by `game_over` (respecting `sfxMuted`):
     * `role == 'PACK'` -> plays `undercover_win.wav` (bad news for The Pack).
     * `role == 'SIGMA' || role == 'GLITCH'` -> plays `civilian_win.wav` (good news for The Pack).
4. **The gLiTcH Last-Guess Transition:**
   * Receiving `glitch_guess_prompt` (or `phase == 'GLITCH_GUESS'`) clears/supersedes the active `eliminatedInfo` modal so the Glitch's guess input (and Host `"Skip Guess"` control when timer is Off) is immediately interactive.
