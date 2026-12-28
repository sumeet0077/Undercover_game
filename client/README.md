# Sigma Bluff — Web Client (`client/`)

React 19 + Vite 7 + Tailwind CSS v4 web client for **Sigma Bluff** (supporting both live Socket.IO multiplayer and offline single-device Pass-and-Play).

## Features
- **Online Multiplayer:** Real-time Socket.IO gameplay with `full_sync`, clock-offset synced countdown timers (or explicit **Off** mode), live typing indicators, emoji reactions, host kick/transfer-host, and spectator queue.
- **Pass-and-Play Mode:** Offline local single-device mode (`PassAndPlay.jsx` + `passAndPlayEngine.js`) with privacy-curtained handoffs, timers (including Off), verbal/typed clues, Glitch last-guess, and cumulative party scoreboard.
- **QR & Shareable Invites:** Zero-dependency SVG QR generator (`/?room=<CODE>`) and invite code parser.
- **Shoulder-Surfing Protection & Audio:** Hold-to-reveal / tap-to-peek secret card with 4-second auto-collapse, Web Audio SFX, Web Speech TTS, and independent SFX/TTS mute toggles persisted in `localStorage`.

## Setup & Development
```bash
cd client
npm ci
npm run dev
```

### Server Endpoint Configuration
- **Build/Dev Env:** Set `VITE_SERVER_URL` (defaults to `http://localhost:3000`).
- **Runtime Override:** Append `?server=https://your-server.example.com` to the URL or click the Landing Screen **Server Settings** icon (stored in `localStorage` under `uc_serverUrl`).

## Verification Commands
```bash
npm run lint         # ESLint check
npx vitest run       # Unit & component tests (Vitest + Testing Library)
npm run build        # Production Vite bundle -> client/dist/
```
