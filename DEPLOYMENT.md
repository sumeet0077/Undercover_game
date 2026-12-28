# Deployment Guide for Sigma Bluff

## 1. Prerequisites
- **Node.js** `v20+` (recommended for backend & web build)
- **NPM**
- **Flutter SDK** (`stable`, Dart `^3.10.8`) for mobile/desktop builds
- A Node/Static hosting provider (e.g., Render, Railway, Fly.io, Vercel)

---

## 2. Environment Variables & Endpoint Configuration

### Server (`server/`)
- `PORT`: HTTP/Socket.IO port (default `3000`, or injected by your host).
- `CORS_ORIGIN`: Comma-separated list or single origin allowed for Express & Socket.IO CORS (e.g. `https://sigmabluff.onrender.com,http://localhost:5173`). Defaults to `'*'` when unset.

### Health Check Endpoints
- `GET /` -> `200 text/plain`: `Undercover Server is Running!` (legacy uptime probe)
- `GET /health` -> `200 application/json`:
  ```json
  { "ok": true, "status": "ok", "rooms": 2, "uptime": 123.45 }
  ```

### Web Client (`client/`)
- `VITE_SERVER_URL`: Build-time URL of your deployed Sigma Bluff backend (e.g., `https://sigmabluff-server.onrender.com`). Defaults to `http://localhost:3000` in development.
- **Runtime Override:** Players can also pass `?server=<url>` in the browser URL or configure the endpoint via the Landing Screen **Server URL** settings modal (persisted in `localStorage` under `uc_serverUrl`), which disconnects and reconnects cleanly without rebuilding.

### Mobile App (`mobile/`)
- **Build-time Override:** Pass `--dart-define=SERVER_URL=https://your-server.example.com` to `flutter run` or `flutter build`. Defaults to `https://undercover-backend-uezs.onrender.com`.
- **In-App Server Settings & Connectivity Check:** Players can switch between **Production**, **Localhost (iOS/macOS)**, **Android Emulator (`10.0.2.2:3000`)**, or a **Custom URL** directly from the Landing Screen Server Settings dialog (persisted in `SharedPreferences` as `serverUrl`), and run a live `GET /health` check via the **"Test Connectivity"** button located on the Mobile Landing Screen.

---

## 3. Deep-Link Configuration (`sigmabluff://`)

Room invite QR codes and share links support:
- **Web URLs:** `https://<your-web-host>/?room=<ROOM_ID>`
- **Mobile Custom Scheme:** `sigmabluff://join?room=<ROOM_ID>`

Verify platform manifests before publishing native mobile builds:
- **Android (`mobile/android/app/src/main/AndroidManifest.xml`):** Registers an `<intent-filter>` on `.MainActivity` with `android:scheme="sigmabluff"` and `android:host="join"`, delivered on cold/warm launch to `MainActivity.kt` via `MethodChannel('com.sigmabluff.mobile/deep_link')`.
- **iOS (`mobile/ios/Runner/Info.plist`):** Registers `sigmabluff` under `CFBundleURLTypes` (`CFBundleURLSchemes`), handled in `AppDelegate.swift` via `MethodChannel('com.sigmabluff.mobile/deep_link')`.

---

## 4. Deployment Steps

### Option A: Monorepo Deployment (Render.com)

#### Backend Service
1. Create a **Web Service**.
2. **Root Directory**: `server`
3. **Build Command**: `npm ci`
4. **Start Command**: `npm start`
5. **Environment Variables**:
   - `CORS_ORIGIN` = `https://your-frontend-domain.onrender.com`
6. **Health Check Path**: `/health`

#### Frontend Service
1. Create a **Static Site**.
2. **Root Directory**: `client`
3. **Build Command**: `npm ci && npm run build`
4. **Publish Directory**: `dist`
5. **Environment Variable**:
   - `VITE_SERVER_URL` = `https://your-backend-domain.onrender.com`

### Option B: Manual Local / Self-Hosted Build
1. **Server**:
   ```bash
   cd server
   npm ci
   CORS_ORIGIN="http://localhost:5173" npm start
   ```

2. **Web Client**:
   ```bash
   cd client
   npm ci
   VITE_SERVER_URL="http://localhost:3000" npm run build
   npx serve dist
   ```

3. **Mobile App (Android / iOS)**:
   ```bash
   cd mobile
   flutter pub get
   flutter build apk --dart-define=SERVER_URL=https://your-backend-domain.onrender.com
   ```

---

## 5. Troubleshooting
- **WebSocket Connection Failed**: Confirm `VITE_SERVER_URL` (Web) or `SERVER_URL` / in-app Server Settings (Mobile) points to the HTTPS URL of the backend and check `GET /health`.
- **CORS Issues**: Ensure `process.env.CORS_ORIGIN` on the backend includes your deployed frontend origin (comma-separated if hosting multiple domains) or leave unset for `'*'`.
- **Deep Link Not Opening App**: Verify `sigmabluff://join?room=ABCD12` works via `adb shell am start -a android.intent.action.VIEW -d "sigmabluff://join?room=ABCD12"` (Android) or `xcrun simctl openurl booted "sigmabluff://join?room=ABCD12"` (iOS).
