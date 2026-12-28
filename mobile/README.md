# Sigma Bluff — Mobile & Cross-Platform App (`mobile/`)

Flutter / Dart client for **Sigma Bluff**, sharing the real-time Socket.IO v2.0.0 protocol with the Web client and supporting offline single-device Pass-and-Play.

## Features
- **Online Multiplayer:** Real-time rooms with `PACK` / `SIGMA` / `GLITCH` (`"You are The gLiTcH"`) roles, synced countdown timers (with explicit **Off** option), pre-vote discussion & ready lock, post-vote ballot reveal, Glitch last-guess, host kick/transfer-host, typing indicators, and spectator queue.
- **Single-Device Pass-and-Play:** Offline local party mode (`PassAndPlayScreen` + `PassAndPlayProvider`) with privacy-curtained secret card & voting handoffs and cumulative match scoreboard.
- **QR Code & Deep-Link Invites:** Built-in `CustomPainter` QR generator and `sigmabluff://join?room=<ROOM_ID>` native deep-link support (Android `MainActivity.kt` & iOS `AppDelegate.swift` via `MethodChannel`).
- **Audio & Shoulder-Surfing Protection:** Custom WAV sound effects (`assets/sounds/civilian_win.wav`, `undercover_win.wav`), `flutter_tts` voice cues, independent SFX/TTS mute toggles, and Hold-to-Reveal / Tap-to-Peek 4s auto-hide `SecretWordCard`.

## Setup & Server Configuration
```bash
cd mobile
flutter pub get
flutter run --dart-define=SERVER_URL=http://localhost:3000
```
- **Default Endpoint:** `https://undercover-backend-uezs.onrender.com` (override at build time via `--dart-define=SERVER_URL=...`).
- **In-App Server Settings:** Tap the Server Settings button on the Landing Screen to switch between Production, Localhost (iOS/macOS), Android Emulator (`http://10.0.2.2:3000`), or a Custom URL (persisted in `SharedPreferences`), and test connectivity against `GET /health`.

## Sound Assets
To regenerate `mobile/assets/sounds/*.wav`, run from the repository root:
```bash
python3 generate_sounds.py
```

## Verification Commands
```bash
flutter analyze --no-pub
NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost flutter test --no-pub
```
