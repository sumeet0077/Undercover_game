import React, { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';
import { Settings, Gamepad2, X, Wifi, WifiOff } from 'lucide-react';
import Lobby from './components/Lobby';
import GameRoom from './components/GameRoom';
import PassAndPlay from './components/PassAndPlay';
import ErrorBoundary from './components/ErrorBoundary';
import { SOCKET_EVENTS } from './utils/socketEvents';
import { CURATED_AVATAR_EMOJIS, getSavedAvatar, saveAvatar, resolveAvatar } from './utils/avatars';
import { parseRoomInvite } from './utils/qrCode';
import { getSfxMuted, setSfxMuted as persistSfxMuted, getTtsMuted, setTtsMuted as persistTtsMuted } from './utils/sound';

const SERVER_URL_KEY = 'uc_serverUrl';

function getDefaultServerUrl() {
  return import.meta.env.VITE_SERVER_URL || 'http://localhost:3000';
}

function sanitizeServerUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // Invalid URL
  }
  return '';
}

function clearStoredSession() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('uc_roomId');
      localStorage.removeItem('uc_getName');
      localStorage.removeItem('uc_sessionToken');
    }
  } catch {
    // Ignore storage errors
  }
}

function getInitialParams() {
  const defaultUrl = getDefaultServerUrl();
  let savedUrl = '';
  try {
    if (typeof localStorage !== 'undefined') {
      savedUrl = sanitizeServerUrl(localStorage.getItem(SERVER_URL_KEY) || '');
    }
  } catch {
    savedUrl = '';
  }

  let inviteRoom = '';
  let paramServer = '';
  if (typeof window !== 'undefined' && window.location?.search) {
    try {
      const params = new URLSearchParams(window.location.search);
      const r = params.get('room') || params.get('code');
      const s = params.get('server');
      if (r) inviteRoom = r.trim().toUpperCase();
      if (s) paramServer = sanitizeServerUrl(s);
    } catch {
      // Ignore URL parse errors
    }
  }

  const baseServerUrl = savedUrl || defaultUrl;
  const pendingServerUrl = paramServer && paramServer !== baseServerUrl ? paramServer : '';

  return {
    serverUrl: baseServerUrl,
    inviteRoom,
    pendingServerUrl,
  };
}

function createSocket(url) {
  return io(url, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000,
  });
}

function App() {
  const initialParams = useState(() => getInitialParams())[0];
  const [serverUrl, setServerUrl] = useState(initialParams.serverUrl);
  const [socket, setSocket] = useState(() => createSocket(initialParams.serverUrl));
  const [gameState, setGameState] = useState('LANDING'); // LANDING, LOBBY, PLAYING, PASS_AND_PLAY
  const [room, setRoom] = useState(null);
  const [playerName, setPlayerName] = useState('');
  const [avatar, setAvatar] = useState(() => getSavedAvatar());
  const [roomCodeInput, setRoomCodeInput] = useState(initialParams.inviteRoom);
  const [myId, setMyId] = useState(() => socket?.id || '');
  const [roleInfo, setRoleInfo] = useState(null);
  const [gameResult, setGameResult] = useState(null);
  const [myVoteTarget, setMyVoteTarget] = useState(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [isConnected, setIsConnected] = useState(() => Boolean(socket?.connected));
  const [connectionError, setConnectionError] = useState('');
  const [latency, setLatency] = useState(0);
  const [sfxMuted, setSfxMutedState] = useState(() => getSfxMuted());
  const [ttsMuted, setTtsMutedState] = useState(() => getTtsMuted());

  const [showServerModal, setShowServerModal] = useState(false);
  const [serverInput, setServerInput] = useState(initialParams.serverUrl);
  const [pendingServerUrl, setPendingServerUrl] = useState(initialParams.pendingServerUrl);
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [customAvatarInput, setCustomAvatarInput] = useState('');

  const gameStateRef = useRef(gameState);
  const playerNameRef = useRef(playerName);
  const pendingInviteServerRef = useRef(null);
  const pendingJoinRef = useRef(null);
  const toastTimerRef = useRef(null);
  const errorTimerRef = useRef(null);
  const pendingFreshRoleRef = useRef(false);
  const expectingPostStartInfoRef = useRef(false);

  useEffect(() => {
    gameStateRef.current = gameState;
    playerNameRef.current = playerName;
  }, [gameState, playerName]);

  const toggleSfxMuted = () => {
    setSfxMutedState((prev) => persistSfxMuted(!prev));
  };

  const toggleTtsMuted = () => {
    setTtsMutedState((prev) => {
      const next = persistTtsMuted(!prev);
      if (next && typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      return next;
    });
  };

  const showToast = (msg) => {
    if (!msg) return;
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast('');
      toastTimerRef.current = null;
    }, 3500);
  };

  const showError = (msg, durationMs = 3500) => {
    if (!msg) {
      setError('');
      return;
    }
    setError(msg);
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => {
      setError('');
      errorTimerRef.current = null;
    }, durationMs);
  };

  const applyServerUrl = (nextUrl) => {
    const raw = (nextUrl || '').trim();
    const cleanUrl = raw ? sanitizeServerUrl(raw) : getDefaultServerUrl();
    if (!cleanUrl) {
      showError('Enter a valid http:// or https:// server URL.');
      return;
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SERVER_URL_KEY, cleanUrl);
        localStorage.removeItem('uc_roomId');
        localStorage.removeItem('uc_sessionToken');
        if (!pendingJoinRef.current) {
          localStorage.removeItem('uc_getName');
        }
      }
    } catch {
      // Ignore storage failures
    }
    pendingFreshRoleRef.current = false;
    expectingPostStartInfoRef.current = false;
    setPendingServerUrl('');
    setRoom(null);
    setGameResult(null);
    setMyVoteTarget(null);
    setRoleInfo(null);
    setGameState('LANDING');
    setServerUrl(cleanUrl);
    setServerInput(cleanUrl);
    setConnectionError('');
    setIsConnected(false);
    setSocket(createSocket(cleanUrl));
    setShowServerModal(false);
  };

  const handleSelectAvatar = (nextAvatar) => {
    const saved = saveAvatar(nextAvatar);
    setAvatar(saved);
    setShowAvatarPicker(false);
    setCustomAvatarInput('');
    if (room?.id && socket?.connected) {
      socket.emit(SOCKET_EVENTS.UPDATE_AVATAR, { roomId: room.id, avatar: saved });
    }
  };

  useEffect(() => {
    if (!socket) return undefined;
    if (!socket.connected && typeof socket.connect === 'function') {
      socket.connect();
    }

    const syncRoomState = (roomData) => {
      if (!roomData) return;
      setRoom(roomData);
      if (roomData.status === 'LOBBY') {
        pendingFreshRoleRef.current = false;
        expectingPostStartInfoRef.current = false;
        setGameResult(null);
        setMyVoteTarget(null);
        setRoleInfo(null);
      } else if (roomData.status === 'PLAYING') {
        setGameResult(null);
        if (roomData.phase !== 'VOTING' || !roomData.votes?.[socket.id]) {
          setMyVoteTarget(null);
        }
      } else if (roomData.status === 'GAMEOVER') {
        expectingPostStartInfoRef.current = false;
        setMyVoteTarget(null);
        setGameResult((prev) => prev || {
          winners: roomData.winners,
          allRoles: roomData.players || [],
          wordPair: roomData.wordPair,
          scoreboard: roomData.scoreboard,
          glitchGuess: roomData.glitchGuess || null,
        });
      } else if (roomData.phase !== 'VOTING' || !roomData.votes?.[socket.id]) {
        setMyVoteTarget(null);
      }
      setGameState((current) => {
        if (current === 'PASS_AND_PLAY') return current;
        if (roomData.status === 'PLAYING') return 'PLAYING';
        if (roomData.status === 'LOBBY') return 'LOBBY';
        if (roomData.status === 'GAMEOVER') {
          const currentName = playerNameRef.current || (typeof localStorage !== 'undefined' ? localStorage.getItem('uc_getName') : '') || '';
          const me = roomData.players?.find(
            (p) => p.id === socket.id || (currentName && p.name === currentName)
          );
          if (me && me.inLobby) return 'LOBBY';
          return 'PLAYING';
        }
        if (current === 'LANDING') return 'LOBBY';
        return current;
      });
    };

    const onConnect = () => {
      setMyId(socket.id);
      setIsConnected(true);
      setConnectionError('');

      if (pendingJoinRef.current) {
        const pendingJoin = pendingJoinRef.current;
        pendingJoinRef.current = null;
        socket.emit(SOCKET_EVENTS.JOIN_ROOM, pendingJoin);
        return;
      }

      try {
        const savedRoom = typeof localStorage !== 'undefined' ? localStorage.getItem('uc_roomId') : null;
        const savedName = typeof localStorage !== 'undefined' ? localStorage.getItem('uc_getName') : null;
        const savedToken = typeof localStorage !== 'undefined' ? localStorage.getItem('uc_sessionToken') : null;
        if (savedRoom && savedName && savedToken) {
          pendingFreshRoleRef.current = false;
          expectingPostStartInfoRef.current = false;
          socket.emit(SOCKET_EVENTS.REJOIN_GAME, {
            roomId: savedRoom,
            playerName: savedName,
            sessionToken: savedToken,
          });
        } else if (savedRoom && !savedToken) {
          localStorage.removeItem('uc_roomId');
        }
      } catch {
        // Ignore storage read errors
      }
    };

    const onDisconnect = () => {
      setIsConnected(false);
    };

    const onRejoinFailed = (err) => {
      console.log('Rejoin failed:', err);
      pendingFreshRoleRef.current = false;
      expectingPostStartInfoRef.current = false;
      clearStoredSession();
      setGameState('LANDING');
      setRoom(null);
      setGameResult(null);
      setMyVoteTarget(null);
      setRoleInfo(null);
    };

    const onConnectError = (err) => {
      console.error('Connection error:', err);
      setIsConnected(false);
      if (gameStateRef.current === 'LANDING') {
        setConnectionError(`Connection Failed: ${err.message}. Check Server URL.`);
      }
    };

    const onRoomCreated = ({ roomId, room: createdRoom, sessionToken }) => {
      const rId = createdRoom ? createdRoom.id : roomId;
      const currentName = playerNameRef.current || (typeof localStorage !== 'undefined' ? localStorage.getItem('uc_getName') : '') || '';
      try {
        localStorage.setItem('uc_roomId', rId);
        localStorage.setItem('uc_getName', currentName);
        if (sessionToken) {
          localStorage.setItem('uc_sessionToken', sessionToken);
        }
      } catch {
        // Ignore
      }

      syncRoomState(
        createdRoom || {
          id: roomId,
          status: 'LOBBY',
          players: [{ name: currentName, id: socket.id, isHost: true, avatar }],
        }
      );
    };

    const onRoomUpdate = (roomData) => {
      expectingPostStartInfoRef.current = false;
      syncRoomState(roomData);
    };

    const onYourInfo = (info) => {
      if (expectingPostStartInfoRef.current) {
        expectingPostStartInfoRef.current = false;
      } else {
        pendingFreshRoleRef.current = true;
      }
      setRoleInfo(info);
    };

    const onError = (msg) => {
      const text = typeof msg === 'string' ? msg : msg?.message || 'Error';
      showError(text, 3500);
    };

    const onGameStarted = () => {
      if (pendingFreshRoleRef.current) {
        pendingFreshRoleRef.current = false;
        expectingPostStartInfoRef.current = false;
      } else {
        setRoleInfo(null);
        expectingPostStartInfoRef.current = true;
      }
      setGameResult(null);
      setMyVoteTarget(null);
      setGameState('PLAYING');
    };

    const onGameOver = (payload) => {
      expectingPostStartInfoRef.current = false;
      if (payload) {
        setGameResult(payload);
      }
      setMyVoteTarget(null);
    };

    const onUpdateVotes = ({ votes }) => {
      setRoom((prev) => {
        if (!prev) return prev;
        return { ...prev, votes: votes || prev.votes };
      });
    };

    const onVoteConfirmed = ({ targetId }) => {
      setMyVoteTarget(targetId || null);
    };

    const onPhaseChange = ({ phase }) => {
      if (phase !== 'VOTING') {
        setMyVoteTarget(null);
      }
    };

    const onTimerSync = ({ phase: syncPhase, phaseDeadline, timerDuration, serverNow, paused, graceDeadline }) => {
      if (typeof serverNow === 'number') {
        setClockOffset(serverNow - Date.now());
      }
      setRoom((prev) => {
        if (!prev) return prev;
        const next = { ...prev, phaseDeadline, timerDuration };
        if (syncPhase === 'GLITCH_GUESS' && typeof paused === 'boolean') {
          next.glitchGuessState = prev.glitchGuessState
            ? { ...prev.glitchGuessState, paused, graceDeadline: graceDeadline ?? null }
            : { paused, graceDeadline: graceDeadline ?? null };
        }
        return next;
      });
    };

    const onRoomDestroyed = () => {
      showToast('The host has ended the game.');
      pendingFreshRoleRef.current = false;
      expectingPostStartInfoRef.current = false;
      clearStoredSession();
      setRoom(null);
      setGameResult(null);
      setMyVoteTarget(null);
      setRoleInfo(null);
      setGameState('LANDING');
    };

    const onLeftRoomSuccess = () => {
      pendingFreshRoleRef.current = false;
      expectingPostStartInfoRef.current = false;
      clearStoredSession();
      setRoom(null);
      setGameResult(null);
      setMyVoteTarget(null);
      setRoleInfo(null);
      setGameState('LANDING');
    };

    const onKickedFromRoom = (payload) => {
      pendingFreshRoleRef.current = false;
      expectingPostStartInfoRef.current = false;
      clearStoredSession();
      setRoom(null);
      setGameResult(null);
      setMyVoteTarget(null);
      setRoleInfo(null);
      setGameState('LANDING');
      showError(payload?.reason || payload?.message || 'You were removed from the room by the host.', 4000);
    };

    const onPlayerKicked = (payload) => {
      const name = typeof payload === 'string' ? payload : payload?.playerName;
      if (name) {
        showToast(`${name} was removed from the room.`);
      }
    };

    const onPlayerDisconnected = (payload) => {
      const name = typeof payload === 'string' ? payload : payload?.playerName;
      if (name) {
        showToast(`${name} disconnected.`);
      }
    };

    const onPlayerJoined = ({ player }) => {
      setRoom((prev) => {
        if (!prev || !player) return prev;
        if (prev.players.some((p) => p.id === player.id)) return prev;
        return { ...prev, players: [...prev.players, player] };
      });
    };

    const onFullSync = ({ room: syncedRoom, timestamp }) => {
      if (typeof timestamp === 'number') {
        setClockOffset(timestamp - Date.now());
      }
      syncRoomState(syncedRoom);
    };

    socket.on(SOCKET_EVENTS.CONNECT, onConnect);
    socket.on(SOCKET_EVENTS.DISCONNECT, onDisconnect);
    socket.on(SOCKET_EVENTS.REJOIN_FAILED, onRejoinFailed);
    socket.on(SOCKET_EVENTS.CONNECT_ERROR, onConnectError);
    socket.on(SOCKET_EVENTS.ROOM_CREATED, onRoomCreated);
    socket.on(SOCKET_EVENTS.ROOM_UPDATE, onRoomUpdate);
    socket.on(SOCKET_EVENTS.YOUR_INFO, onYourInfo);
    socket.on(SOCKET_EVENTS.ERROR, onError);
    socket.on(SOCKET_EVENTS.GAME_STARTED, onGameStarted);
    socket.on(SOCKET_EVENTS.GAME_OVER, onGameOver);
    socket.on(SOCKET_EVENTS.UPDATE_VOTES, onUpdateVotes);
    socket.on(SOCKET_EVENTS.VOTE_CONFIRMED, onVoteConfirmed);
    socket.on(SOCKET_EVENTS.PHASE_CHANGE, onPhaseChange);
    socket.on(SOCKET_EVENTS.TIMER_SYNC, onTimerSync);
    socket.on(SOCKET_EVENTS.ROOM_DESTROYED, onRoomDestroyed);
    socket.on(SOCKET_EVENTS.LEFT_ROOM_SUCCESS, onLeftRoomSuccess);
    socket.on(SOCKET_EVENTS.KICKED_FROM_ROOM, onKickedFromRoom);
    socket.on(SOCKET_EVENTS.PLAYER_KICKED, onPlayerKicked);
    socket.on(SOCKET_EVENTS.PLAYER_DISCONNECTED, onPlayerDisconnected);
    socket.on(SOCKET_EVENTS.PLAYER_JOINED, onPlayerJoined);
    socket.on(SOCKET_EVENTS.FULL_SYNC, onFullSync);

    const pingInterval = setInterval(() => {
      if (socket.connected && document.visibilityState === 'visible') {
        const start = Date.now();
        socket.volatile.emit(SOCKET_EVENTS.PING, () => {
          setLatency(Date.now() - start);
        });
      }
    }, 5000);

    return () => {
      clearInterval(pingInterval);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (errorTimerRef.current) {
        clearTimeout(errorTimerRef.current);
        errorTimerRef.current = null;
      }
      socket.off(SOCKET_EVENTS.CONNECT, onConnect);
      socket.off(SOCKET_EVENTS.DISCONNECT, onDisconnect);
      socket.off(SOCKET_EVENTS.REJOIN_FAILED, onRejoinFailed);
      socket.off(SOCKET_EVENTS.CONNECT_ERROR, onConnectError);
      socket.off(SOCKET_EVENTS.ROOM_CREATED, onRoomCreated);
      socket.off(SOCKET_EVENTS.ROOM_UPDATE, onRoomUpdate);
      socket.off(SOCKET_EVENTS.YOUR_INFO, onYourInfo);
      socket.off(SOCKET_EVENTS.ERROR, onError);
      socket.off(SOCKET_EVENTS.GAME_STARTED, onGameStarted);
      socket.off(SOCKET_EVENTS.GAME_OVER, onGameOver);
      socket.off(SOCKET_EVENTS.UPDATE_VOTES, onUpdateVotes);
      socket.off(SOCKET_EVENTS.VOTE_CONFIRMED, onVoteConfirmed);
      socket.off(SOCKET_EVENTS.PHASE_CHANGE, onPhaseChange);
      socket.off(SOCKET_EVENTS.TIMER_SYNC, onTimerSync);
      socket.off(SOCKET_EVENTS.ROOM_DESTROYED, onRoomDestroyed);
      socket.off(SOCKET_EVENTS.LEFT_ROOM_SUCCESS, onLeftRoomSuccess);
      socket.off(SOCKET_EVENTS.KICKED_FROM_ROOM, onKickedFromRoom);
      socket.off(SOCKET_EVENTS.PLAYER_KICKED, onPlayerKicked);
      socket.off(SOCKET_EVENTS.PLAYER_DISCONNECTED, onPlayerDisconnected);
      socket.off(SOCKET_EVENTS.PLAYER_JOINED, onPlayerJoined);
      socket.off(SOCKET_EVENTS.FULL_SYNC, onFullSync);
      if (typeof socket.disconnect === 'function') {
        socket.disconnect();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);

  // VISIBILITY SYNC
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && socket?.connected && room) {
        socket.emit(SOCKET_EVENTS.REQUEST_SYNC, { roomId: room.id });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [room, socket]);

  const createRoom = () => {
    const trimmedName = playerName.trim();
    if (!trimmedName) return showError('Enter name first!');
    if (Array.from(trimmedName).length > 24) return showError('Name must be 24 characters or fewer.');
    setError('');
    try {
      localStorage.setItem('uc_getName', trimmedName);
    } catch {
      // Ignore
    }
    socket.emit(SOCKET_EVENTS.CREATE_ROOM, { playerName: trimmedName, avatar });
  };

  const joinRoom = (rawInput) => {
    const trimmedName = playerName.trim();
    if (!trimmedName) return showError('Enter name first!');
    if (Array.from(trimmedName).length > 24) return showError('Name must be 24 characters or fewer.');
    const parsed = parseRoomInvite(rawInput);
    const targetServerUrl = sanitizeServerUrl(parsed?.serverUrl || pendingInviteServerRef.current || '');
    if (!parsed?.roomId) return showError('Enter a valid room code!');
    setError('');
    pendingInviteServerRef.current = null;
    try {
      localStorage.setItem('uc_getName', trimmedName);
    } catch {
      // Ignore
    }
    if (targetServerUrl && targetServerUrl !== serverUrl) {
      pendingJoinRef.current = { roomId: parsed.roomId, playerName: trimmedName, avatar };
      applyServerUrl(targetServerUrl);
      return;
    }
    socket.emit(SOCKET_EVENTS.JOIN_ROOM, { roomId: parsed.roomId, playerName: trimmedName, avatar });
  };

  const connectionProps = {
    isConnected,
    latency,
    sfxMuted,
    ttsMuted,
    serverUrl,
    showToast,
    onToggleSfx: toggleSfxMuted,
    onToggleTts: toggleTtsMuted,
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        {error && (
          <div className="fixed top-4 bg-red-500 text-white px-6 py-3 rounded-full shadow-lg z-50 animate-bounce font-semibold text-sm">
            {error}
          </div>
        )}
        {toast && (
          <div className="fixed top-16 bg-slate-800 border border-amber-500/60 text-amber-200 px-5 py-2.5 rounded-full shadow-lg z-50 font-semibold text-xs">
            {toast}
          </div>
        )}

        {gameState === 'LANDING' && (
          <div className="max-w-md w-full space-y-6 text-center flex flex-col items-center">
            <div className="w-full flex items-center justify-between gap-2">
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold font-mono transition-colors ${
                  isConnected ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'
                }`}
              >
                {isConnected ? <Wifi size={13} /> : <WifiOff size={13} />}
                {isConnected ? `CONNECTED (${latency}ms)` : 'DISCONNECTED'}
              </div>

              <button
                type="button"
                onClick={() => {
                  setServerInput(serverUrl);
                  setShowServerModal(true);
                }}
                aria-label="Server settings"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono bg-slate-800 hover:bg-slate-700 text-gray-300 border border-gray-700"
              >
                <Settings size={13} /> Server URL
              </button>
            </div>

            {connectionError && (
              <div className="text-xs text-red-400 bg-red-900/30 p-2 rounded w-full">
                Server Error: {connectionError}
              </div>
            )}

            <div className="relative group">
              <div className="absolute -inset-1 bg-gradient-to-r from-primary to-secondary rounded-[2.5rem] blur opacity-25 group-hover:opacity-50 transition duration-1000 group-hover:duration-200"></div>
              <img
                src="/logo_landing.png"
                alt="SigmaBluff Logo"
                className="relative w-56 md:w-64 h-auto rounded-[2rem] shadow-2xl hover:scale-105 transition-transform duration-300"
              />
            </div>

            {pendingServerUrl && (
              <div
                role="region"
                aria-label="Server change confirmation"
                className="w-full bg-amber-950/70 border border-amber-500/60 text-amber-100 text-xs rounded-xl p-3.5 text-left space-y-2.5"
              >
                <div className="font-bold text-amber-300">Invite requests a custom server:</div>
                <div className="font-mono break-all bg-slate-900/70 px-2.5 py-1.5 rounded border border-amber-500/30">
                  {pendingServerUrl}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => applyServerUrl(pendingServerUrl)}
                    className="flex-1 bg-amber-500 hover:bg-amber-400 text-black font-bold py-2 px-3 rounded-lg"
                  >
                    Allow &amp; Connect
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingServerUrl('')}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-gray-300 font-semibold border border-gray-700"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {initialParams.inviteRoom && (
              <div className="w-full bg-primary/20 border border-primary/50 text-primary-200 text-xs font-mono px-4 py-2 rounded-xl">
                Invite ready for room <span className="font-black text-white">{initialParams.inviteRoom}</span>
              </div>
            )}

            <div className="w-full space-y-4 bg-card p-6 rounded-2xl shadow-2xl border border-gray-700">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowAvatarPicker((prev) => !prev)}
                  title="Pick your avatar"
                  aria-label="Pick avatar"
                  className="w-12 h-12 rounded-xl bg-slate-700 hover:bg-slate-600 text-2xl flex items-center justify-center shrink-0 border border-gray-600"
                >
                  {resolveAvatar(avatar)}
                </button>
                <input
                  type="text"
                  placeholder="Your Name"
                  className="flex-1 bg-slate-700 text-white px-4 py-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  maxLength={24}
                />
              </div>

              {showAvatarPicker && (
                <div className="bg-slate-800 border border-gray-700 rounded-xl p-3 space-y-2 text-left">
                  <div className="text-[11px] font-bold text-gray-400 uppercase">Choose Emoji Avatar</div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {CURATED_AVATAR_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleSelectAvatar(emoji)}
                        className="text-xl py-1.5 rounded-lg bg-slate-900/70 hover:bg-primary/30 transition-colors"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      placeholder="Custom emoji..."
                      value={customAvatarInput}
                      onChange={(e) => setCustomAvatarInput(e.target.value)}
                      className="flex-1 bg-slate-900 text-white text-xs px-3 py-2 rounded-lg border border-gray-700"
                      maxLength={8}
                    />
                    <button
                      type="button"
                      onClick={() => customAvatarInput.trim() && handleSelectAvatar(customAvatarInput.trim())}
                      className="bg-primary px-3 py-1.5 rounded-lg text-xs font-bold text-white"
                    >
                      Use
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={createRoom}
                className="w-full bg-primary hover:bg-violet-600 text-white font-bold py-3 px-4 rounded-lg transition-all"
              >
                Create New Room
              </button>

              <div className="relative my-2">
                <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-600"></div></div>
                <div className="relative flex justify-center text-sm"><span className="px-2 bg-card text-gray-400">Or join existing</span></div>
              </div>

              <div className="flex gap-2">
                <input
                  id="roomCodeInput"
                  type="text"
                  placeholder="Room Code or Invite Link"
                  value={roomCodeInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.includes('://') || val.includes('?') || val.includes('/')) {
                      const parsed = parseRoomInvite(val);
                      if (parsed?.roomId) {
                        pendingInviteServerRef.current = parsed.serverUrl || null;
                        setRoomCodeInput(parsed.roomId);
                      } else {
                        pendingInviteServerRef.current = null;
                        setRoomCodeInput(val);
                      }
                    } else {
                      pendingInviteServerRef.current = null;
                      setRoomCodeInput(val.toUpperCase());
                    }
                  }}
                  className="w-full bg-slate-700 text-white px-4 py-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-secondary font-mono"
                />
                <button
                  type="button"
                  onClick={() => joinRoom(roomCodeInput)}
                  className="bg-secondary hover:bg-pink-600 text-white font-bold py-3 px-6 rounded-lg transition-all"
                >
                  Join
                </button>
              </div>

              <button
                type="button"
                onClick={() => setGameState('PASS_AND_PLAY')}
                className="w-full bg-slate-800 hover:bg-slate-700 border border-accent/40 text-accent font-bold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-sm"
              >
                <Gamepad2 size={18} /> PASS &amp; PLAY (1 DEVICE)
              </button>
            </div>
          </div>
        )}

        {gameState === 'PASS_AND_PLAY' && (
          <PassAndPlay onExit={() => setGameState('LANDING')} />
        )}

        {gameState === 'LOBBY' && room && (
          <Lobby
            room={room}
            socket={socket}
            myId={myId}
            avatar={avatar}
            onSelectAvatar={handleSelectAvatar}
            {...connectionProps}
          />
        )}

        {gameState === 'PLAYING' && room && (
          <GameRoom
            room={room}
            socket={socket}
            myId={myId}
            roleInfo={roleInfo}
            gameResult={gameResult}
            myVoteTarget={myVoteTarget}
            clockOffset={clockOffset}
            {...connectionProps}
          />
        )}

        {showServerModal && (
          <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label="Server URL Settings">
            <div className="bg-slate-900 border border-gray-700 rounded-2xl p-6 max-w-md w-full space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-lg text-white">Server Endpoint</h3>
                <button type="button" onClick={() => setShowServerModal(false)} className="text-gray-400 hover:text-white">
                  <X size={18} />
                </button>
              </div>
              <input
                type="url"
                value={serverInput}
                onChange={(e) => setServerInput(e.target.value)}
                placeholder="http://localhost:3000"
                className="w-full bg-slate-800 border border-gray-600 rounded-xl px-4 py-3 text-sm text-white font-mono"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setServerInput('http://localhost:3000')}
                  className="text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg border border-gray-700 text-gray-300"
                >
                  Localhost (3000)
                </button>
                <button
                  type="button"
                  onClick={() => setServerInput(getDefaultServerUrl())}
                  className="text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg border border-gray-700 text-gray-300"
                >
                  Default Env
                </button>
              </div>
              <button
                type="button"
                onClick={() => applyServerUrl(serverInput)}
                className="w-full bg-primary hover:bg-violet-600 text-white font-bold py-3 rounded-xl"
              >
                Save &amp; Reconnect
              </button>
            </div>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}

export default App;
