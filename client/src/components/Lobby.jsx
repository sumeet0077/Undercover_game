import React, { useState, useRef, useEffect } from 'react';
import { Users, Play, Copy, QrCode, Volume2, VolumeX, Crown, UserX, Sparkles, Wifi, WifiOff, BookOpen } from 'lucide-react';
import { SOCKET_EVENTS } from '../utils/socketEvents';
import { CURATED_AVATAR_EMOJIS, resolveAvatar, saveAvatar } from '../utils/avatars';
import {
    CATEGORY_OPTIONS,
    getSavedCustomWords,
    saveCustomWords,
    parseCustomWordsText,
    validateCustomPair,
} from '../utils/wordPacks';
import {
    PRESET_OPTIONS,
    TIMER_CHOICES,
    DEFAULT_ROOM_CONFIG,
    normalizeLobbyConfig,
    computeSmartPresetConfig,
} from '../utils/passAndPlayEngine';
import QrInviteModal from './QrInviteModal';
import ScoreboardPanel from './ScoreboardPanel';

const Lobby = ({
    room,
    socket,
    myId,
    serverUrl = '',
    onSelectAvatar,
    isConnected = true,
    latency = 0,
    sfxMuted = false,
    ttsMuted = false,
    onToggleSfx,
    onToggleTts,
}) => {
    const players = room?.players || [];
    const activePlayers = players.filter((p) => !p.isSpectator);
    const me = players.find((p) => p.id === myId);
    const isHost = Boolean(me?.isHost);

    const [codeCopied, setCodeCopied] = useState(false);
    const [showQrModal, setShowQrModal] = useState(false);
    const [showAvatarModal, setShowAvatarModal] = useState(false);
    const [customEmoji, setCustomEmoji] = useState('');
    const [showCustomPackModal, setShowCustomPackModal] = useState(false);
    const [wordAInput, setWordAInput] = useState('');
    const [wordBInput, setWordBInput] = useState('');
    const [bulkText, setBulkText] = useState('');
    const [savedCustomWords, setSavedCustomWords] = useState(() => getSavedCustomWords());
    const [localConfigOverride, setLocalConfigOverride] = useState(null);
    const copyTimerRef = useRef(null);

    useEffect(() => {
        return () => {
            if (copyTimerRef.current) {
                clearTimeout(copyTimerRef.current);
                copyTimerRef.current = null;
            }
        };
    }, []);

    const rawServerConfig = room?.config || {};
    const mergedRawConfig = {
        ...DEFAULT_ROOM_CONFIG,
        ...rawServerConfig,
        customWords: Array.isArray(rawServerConfig.customWords) ? rawServerConfig.customWords : [],
        ...(localConfigOverride && localConfigOverride.roomConfig === room?.config ? localConfigOverride.config : {}),
    };

    const config = normalizeLobbyConfig(mergedRawConfig, Math.max(3, activePlayers.length));

    const pushConfig = (nextRaw) => {
        const normalized = normalizeLobbyConfig(nextRaw, Math.max(3, activePlayers.length));
        setLocalConfigOverride({ roomConfig: room?.config, config: normalized });
        socket.emit(SOCKET_EVENTS.UPDATE_CONFIG, { roomId: room.id, config: normalized });
    };

    const copyCode = () => {
        navigator.clipboard?.writeText(room.id);
        setCodeCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
            setCodeCopied(false);
            copyTimerRef.current = null;
        }, 2000);
    };

    const startGame = () => {
        if (room?.status !== 'LOBBY') return;
        socket.emit(SOCKET_EVENTS.START_GAME, { roomId: room.id, config });
    };

    const handlePickAvatar = (value) => {
        const saved = saveAvatar(value);
        if (onSelectAvatar) {
            onSelectAvatar(saved);
        } else {
            socket.emit(SOCKET_EVENTS.UPDATE_AVATAR, { roomId: room.id, avatar: saved });
        }
        setShowAvatarModal(false);
        setCustomEmoji('');
    };

    const handleAddCustomPair = () => {
        const pair = validateCustomPair(wordAInput, wordBInput);
        if (!pair) return;
        const nextWords = saveCustomWords([...config.customWords, pair]);
        setSavedCustomWords(nextWords);
        setWordAInput('');
        setWordBInput('');
        pushConfig({ ...config, category: 'CUSTOM', customWords: nextWords });
    };

    const handleImportBulk = () => {
        const parsed = parseCustomWordsText(bulkText);
        if (parsed.length === 0) return;
        const nextWords = saveCustomWords([...config.customWords, ...parsed]);
        setSavedCustomWords(nextWords);
        setBulkText('');
        pushConfig({ ...config, category: 'CUSTOM', customWords: nextWords });
    };

    const maxImposters = Math.max(1, Math.floor((Math.max(3, activePlayers.length) - 1) / 2));
    const hasScoreboardActivity =
        Array.isArray(room?.scoreboard) &&
        room.scoreboard.length > 0 &&
        ((room.matchCount || 0) > 0 || room.scoreboard.some((s) => (s.points || 0) > 0 || (s.gamesPlayed || 0) > 0));

    return (
        <div className="max-w-4xl w-full space-y-8">
            {/* HEADER */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-3 flex-wrap">
                        <h2 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-primary to-accent">
                            LOBBY
                        </h2>
                        <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold ${
                                isConnected ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'
                            }`}
                        >
                            {isConnected ? <Wifi size={12} /> : <WifiOff size={12} />}
                            {isConnected ? `${latency}ms` : 'OFFLINE'}
                        </span>
                        {room?.deckStatus && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-slate-800 text-gray-300 border border-gray-700">
                                <BookOpen size={12} /> Deck: {room.deckStatus.remaining}/{room.deckStatus.total}
                            </span>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={() => confirm('Leave room?') && socket.emit(SOCKET_EVENTS.LEAVE_ROOM, { roomId: room.id })}
                            className="px-3 py-1 bg-red-900/50 hover:bg-red-900 text-red-200 text-xs rounded border border-red-800"
                        >
                            LEAVE
                        </button>
                        {isHost && (
                            <button
                                type="button"
                                onClick={() => confirm('End game for everyone?') && socket.emit(SOCKET_EVENTS.END_GAME, { roomId: room.id })}
                                className="px-3 py-1 bg-red-600 hover:bg-red-500 text-white text-xs rounded font-bold"
                            >
                                END ROOM
                            </button>
                        )}
                        {onToggleSfx && (
                            <button
                                type="button"
                                onClick={onToggleSfx}
                                className={`px-2.5 py-1 text-xs rounded border flex items-center gap-1 font-mono ${
                                    sfxMuted ? 'bg-slate-800 text-gray-400 border-gray-700' : 'bg-slate-700 text-emerald-300 border-emerald-700/50'
                                }`}
                            >
                                {sfxMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                                {sfxMuted ? 'SFX OFF' : 'SFX ON'}
                            </button>
                        )}
                        {onToggleTts && (
                            <button
                                type="button"
                                onClick={onToggleTts}
                                className={`px-2.5 py-1 text-xs rounded border font-mono ${
                                    ttsMuted ? 'bg-slate-800 text-gray-400 border-gray-700' : 'bg-slate-700 text-cyan-300 border-cyan-700/50'
                                }`}
                            >
                                {ttsMuted ? 'TTS OFF' : 'TTS ON'}
                            </button>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-2 self-stretch md:self-auto">
                    <div
                        onClick={copyCode}
                        className="bg-card px-5 py-3 rounded-full flex items-center gap-3 cursor-pointer hover:bg-slate-700 transition-colors border border-gray-700 flex-1 md:flex-initial justify-center"
                    >
                        <span className="text-gray-400 text-xs">ROOM CODE:</span>
                        <span className="text-xl font-mono font-bold tracking-widest text-white min-w-[90px] text-center">
                            {codeCopied ? <span className="text-green-400">COPIED!</span> : room.id}
                        </span>
                        <Copy size={16} className="text-gray-400" />
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowQrModal(true)}
                        aria-label="Open QR invite"
                        className="bg-primary hover:bg-violet-600 text-white px-4 py-3 rounded-full font-bold text-xs flex items-center gap-1.5 shadow-lg"
                    >
                        <QrCode size={18} /> QR Invite
                    </button>
                </div>
            </div>

            {/* PLAYERS GRID */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {players.map((player, idx) => {
                    const isSelf = player.id === myId;
                    return (
                        <div
                            key={player.id}
                            className={`bg-card rounded-2xl p-4 flex flex-col items-center justify-center border shadow-xl relative ${
                                player.isConnected === false ? 'border-amber-700/60 opacity-70' : 'border-gray-700'
                            }`}
                        >
                            {isSelf ? (
                                <button
                                    type="button"
                                    onClick={() => setShowAvatarModal(true)}
                                    title="Change your avatar"
                                    className="bg-gradient-to-br from-primary to-secondary w-16 h-16 rounded-full flex items-center justify-center text-3xl mb-3 hover:scale-105 transition-transform ring-2 ring-primary/40"
                                >
                                    {resolveAvatar(player.avatar, idx)}
                                </button>
                            ) : (
                                <div className="bg-gradient-to-br from-slate-700 to-slate-800 w-16 h-16 rounded-full flex items-center justify-center text-3xl mb-3">
                                    {resolveAvatar(player.avatar, idx)}
                                </div>
                            )}

                            <div className="font-bold text-base text-center truncate max-w-full">
                                {player.name} {isSelf && <span className="text-xs text-primary">(You)</span>}
                            </div>

                            {player.isHost && (
                                <span className="absolute top-2 right-2 text-[10px] bg-yellow-500 text-black px-2 py-0.5 rounded-full font-bold">
                                    HOST
                                </span>
                            )}
                            {player.isSpectator && (
                                <span className="mt-1 text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-2 py-0.5 rounded-full font-mono">
                                    QUEUED
                                </span>
                            )}
                            {player.isConnected === false && (
                                <span className="mt-1 text-[10px] bg-red-500/20 text-red-300 px-2 py-0.5 rounded-full font-mono">
                                    DISCONNECTED
                                </span>
                            )}

                            {isHost && !isSelf && (
                                <div className="flex gap-1.5 mt-3">
                                    <button
                                        type="button"
                                        onClick={() =>
                                            confirm(`Transfer host to ${player.name}?`) &&
                                            socket.emit(SOCKET_EVENTS.TRANSFER_HOST, { roomId: room.id, targetId: player.id })
                                        }
                                        title="Make Host"
                                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-amber-600/30 border border-gray-700 text-[11px] text-amber-300 flex items-center gap-1"
                                    >
                                        <Crown size={12} /> Host
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            confirm(`Kick ${player.name} from the room?`) &&
                                            socket.emit(SOCKET_EVENTS.KICK_PLAYER, { roomId: room.id, targetId: player.id })
                                        }
                                        title="Kick Player"
                                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-red-600/30 border border-gray-700 text-[11px] text-red-300 flex items-center gap-1"
                                    >
                                        <UserX size={12} /> Kick
                                    </button>
                                </div>
                            )}
                        </div>
                    );
                })}
                {Array.from({ length: Math.max(0, 4 - players.length) }).map((_, i) => (
                    <div
                        key={`empty-${i}`}
                        className="min-h-[148px] bg-slate-800/50 rounded-2xl flex items-center justify-center border border-dashed border-gray-700"
                    >
                        <Users className="text-gray-600" size={32} />
                    </div>
                ))}
            </div>

            {/* HOST CONFIGURATION */}
            {isHost ? (
                <div className="p-6 bg-slate-800/60 rounded-2xl border border-gray-700 w-full space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xl font-bold">Game Configuration</h3>
                        <span className="text-xs font-mono text-gray-400">
                            Active Players: {activePlayers.length}
                        </span>
                    </div>

                    {/* Smart Presets */}
                    <div>
                        <div className="text-xs font-bold text-gray-400 uppercase mb-2 flex items-center gap-1">
                            <Sparkles size={14} className="text-amber-400" /> Smart Presets
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {PRESET_OPTIONS.map((preset) => (
                                <button
                                    key={preset}
                                    type="button"
                                    onClick={() => pushConfig(computeSmartPresetConfig(preset, activePlayers.length, config))}
                                    className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                                        config.preset === preset
                                            ? 'bg-primary text-white border-primary'
                                            : 'bg-slate-900 text-gray-300 border-gray-700 hover:bg-slate-700'
                                    }`}
                                >
                                    {preset.replace('_', ' ')}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Bounded Role Sliders / Steppers */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="bg-slate-900/60 p-4 rounded-xl border border-gray-700">
                            <div className="flex justify-between mb-2">
                                <span className="text-gray-300 font-semibold text-sm">Sigmas</span>
                                <span className="font-bold text-primary">{config.ucCount}</span>
                            </div>
                            <input
                                type="range"
                                min={config.mrWhiteCount === 0 ? 1 : 0}
                                max={Math.max(config.mrWhiteCount === 0 ? 1 : 0, maxImposters - config.mrWhiteCount)}
                                value={config.ucCount}
                                onChange={(e) =>
                                    pushConfig({
                                        ...config,
                                        preset: 'CUSTOM',
                                        ucCount: parseInt(e.target.value, 10),
                                    })
                                }
                                className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-primary"
                            />
                        </div>

                        <div className="bg-slate-900/60 p-4 rounded-xl border border-gray-700">
                            <div className="flex justify-between mb-2">
                                <span className="text-gray-300 font-semibold text-sm">gLiTcHes</span>
                                <span className="font-bold text-secondary">{config.mrWhiteCount}</span>
                            </div>
                            <input
                                type="range"
                                min={config.ucCount === 0 ? 1 : 0}
                                max={Math.max(0, maxImposters - config.ucCount)}
                                value={config.mrWhiteCount}
                                onChange={(e) =>
                                    pushConfig({
                                        ...config,
                                        preset: 'CUSTOM',
                                        mrWhiteCount: parseInt(e.target.value, 10),
                                    })
                                }
                                className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-secondary"
                            />
                        </div>
                    </div>

                    {/* Word Category & Custom Pack */}
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-bold text-gray-400 uppercase">Word Category</span>
                            <button
                                type="button"
                                onClick={() => setShowCustomPackModal(true)}
                                className="text-xs font-bold text-accent hover:underline"
                            >
                                Edit Custom Pack ({config.customWords.length})
                            </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {CATEGORY_OPTIONS.map((cat) => (
                                <button
                                    key={cat}
                                    type="button"
                                    onClick={() => pushConfig({ ...config, category: cat })}
                                    className={`px-3 py-1 rounded-full text-xs font-bold border ${
                                        config.category === cat
                                            ? 'bg-accent text-slate-900 border-accent'
                                            : 'bg-slate-900 text-gray-300 border-gray-700 hover:bg-slate-700'
                                    }`}
                                >
                                    {cat}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Timers with Explicit Off */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {[
                            { key: 'turnTimerSeconds', label: 'Turn Timer' },
                            { key: 'voteTimerSeconds', label: 'Vote Timer' },
                            { key: 'discussionTimerSeconds', label: 'Discussion Timer' },
                            { key: 'glitchGuessTimerSeconds', label: 'gLiTcH Guess Timer' },
                        ].map(({ key, label }) => (
                            <div key={key} className="bg-slate-900/60 p-3 rounded-xl border border-gray-700">
                                <div className="text-xs text-gray-400 mb-2 font-semibold">{label}</div>
                                <div className="flex flex-wrap gap-1.5">
                                    {TIMER_CHOICES.map((sec) => (
                                        <button
                                            key={sec}
                                            type="button"
                                            onClick={() =>
                                                pushConfig({
                                                    ...config,
                                                    preset: 'CUSTOM',
                                                    [key]: sec,
                                                    ...(key === 'discussionTimerSeconds' && sec > 0 ? { discussionEnabled: true } : {}),
                                                })
                                            }
                                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                                config[key] === sec
                                                    ? 'bg-primary text-white border-primary'
                                                    : 'bg-slate-800 text-gray-400 border-gray-700 hover:text-white'
                                            }`}
                                        >
                                            {sec === 0 ? 'Off' : `${sec}s`}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Feature Toggles */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {[
                            { key: 'showRole', label: 'Show Role Labels', desc: 'Except The gLiTcH (always shown)' },
                            { key: 'discussionEnabled', label: 'Pre-Vote Discussion', desc: 'Lock voting until ready' },
                            { key: 'verbalMode', label: 'Verbal / Living-Room Clues', desc: 'Speak clues aloud' },
                            { key: 'firstSpeakerNeverGlitch', label: 'First Speaker Never gLiTcH', desc: 'Fair Round 1 start' },
                            { key: 'glitchLastGuess', label: 'The gLiTcH Last-Guess', desc: 'Eliminated Glitch guesses Pack word' },
                        ].map(({ key, label, desc }) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() =>
                                    pushConfig({
                                        ...config,
                                        preset: 'CUSTOM',
                                        [key]: !config[key],
                                        ...(key === 'discussionEnabled' && config.discussionEnabled
                                            ? { discussionTimerSeconds: 0 }
                                            : {}),
                                    })
                                }
                                className={`flex items-center justify-between p-3 rounded-xl border text-left transition-colors ${
                                    config[key]
                                        ? 'bg-emerald-900/30 border-emerald-600/60 text-emerald-100'
                                        : 'bg-slate-900/60 border-gray-700 text-gray-400'
                                }`}
                            >
                                <div>
                                    <div className="text-xs font-bold">{label}</div>
                                    <div className="text-[11px] opacity-75">{desc}</div>
                                </div>
                                <span
                                    className={`px-2.5 py-1 rounded-full font-bold text-[11px] ${
                                        config[key] ? 'bg-green-600 text-white' : 'bg-gray-700 text-gray-300'
                                    }`}
                                >
                                    {config[key] ? 'ON' : 'OFF'}
                                </span>
                            </button>
                        ))}
                    </div>
                </div>
            ) : (
                <div className="p-4 bg-slate-800/40 rounded-2xl border border-gray-700 text-center space-y-2">
                    <div className="text-xs font-mono text-gray-400">
                        Category: <span className="text-accent font-bold">{config.category}</span>
                        {' · '}Sigmas: <span className="text-primary font-bold">{config.ucCount}</span>
                        {' · '}gLiTcHes: <span className="text-secondary font-bold">{config.mrWhiteCount}</span>
                        {' · '}Turn Timer: <span className="text-white font-bold">{config.turnTimerSeconds === 0 ? 'Off' : `${config.turnTimerSeconds}s`}</span>
                        {config.verbalMode && ' · Verbal Mode'}
                        {config.discussionEnabled && ' · Discussion'}
                    </div>
                    <div className="text-lg animate-pulse text-gray-400">
                        Waiting for host to start...
                    </div>
                </div>
            )}

            {isHost && (
                <div className="flex flex-col items-center gap-2">
                    <button
                        type="button"
                        onClick={startGame}
                        disabled={
                            room?.status !== 'LOBBY' ||
                            activePlayers.length < 3 ||
                            (config.category === 'CUSTOM' && config.customWords.length === 0)
                        }
                        className="bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-400 hover:to-emerald-500 text-white text-xl font-bold py-4 px-12 rounded-2xl shadow-lg transition-transform hover:scale-105 disabled:opacity-50 disabled:hover:scale-100 flex items-center gap-3"
                    >
                        <Play fill="currentColor" /> START GAME
                    </button>
                    {room?.status !== 'LOBBY' && (
                        <p className="text-center text-sm text-amber-400">Waiting for all players to return to lobby...</p>
                    )}
                    {activePlayers.length < 3 && (
                        <p className="text-center text-sm text-gray-500">Need at least 3 players to start.</p>
                    )}
                    {config.category === 'CUSTOM' && config.customWords.length === 0 && (
                        <p className="text-center text-sm text-amber-400">Add at least 1 custom word pair to start with CUSTOM category.</p>
                    )}
                </div>
            )}

            {hasScoreboardActivity && <ScoreboardPanel scoreboard={room.scoreboard} />}

            {showQrModal && <QrInviteModal roomId={room.id} serverUrl={serverUrl} onClose={() => setShowQrModal(false)} />}

            {showAvatarModal && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label="Choose Avatar">
                    <div className="bg-slate-900 border border-gray-700 rounded-2xl p-5 max-w-sm w-full space-y-3">
                        <div className="flex justify-between items-center">
                            <h3 className="font-bold">Pick Your Avatar</h3>
                            <button type="button" onClick={() => setShowAvatarModal(false)} className="text-gray-400 hover:text-white text-sm">
                                Close
                            </button>
                        </div>
                        <div className="grid grid-cols-5 gap-2">
                            {CURATED_AVATAR_EMOJIS.map((emoji) => (
                                <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => handlePickAvatar(emoji)}
                                    className="text-2xl py-2 rounded-xl bg-slate-800 hover:bg-primary/30"
                                >
                                    {emoji}
                                </button>
                            ))}
                        </div>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                placeholder="Custom emoji..."
                                value={customEmoji}
                                onChange={(e) => setCustomEmoji(e.target.value)}
                                className="flex-1 bg-slate-800 border border-gray-700 rounded-xl px-3 py-2 text-sm"
                                maxLength={8}
                            />
                            <button
                                type="button"
                                onClick={() => customEmoji.trim() && handlePickAvatar(customEmoji.trim())}
                                className="bg-primary px-4 py-2 rounded-xl text-xs font-bold text-white"
                            >
                                Save
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showCustomPackModal && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label="Custom Word Pack">
                    <div className="bg-slate-900 border border-gray-700 rounded-2xl p-5 max-w-md w-full space-y-3">
                        <div className="flex justify-between items-center">
                            <h3 className="font-bold text-lg">Custom Word Pack</h3>
                            <button type="button" onClick={() => setShowCustomPackModal(false)} className="text-gray-400 hover:text-white text-sm">
                                Close
                            </button>
                        </div>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                placeholder="Word A"
                                value={wordAInput}
                                onChange={(e) => setWordAInput(e.target.value)}
                                maxLength={60}
                                className="flex-1 bg-slate-800 border border-gray-700 rounded-lg px-3 py-2 text-sm"
                            />
                            <input
                                type="text"
                                placeholder="Word B"
                                value={wordBInput}
                                onChange={(e) => setWordBInput(e.target.value)}
                                maxLength={60}
                                className="flex-1 bg-slate-800 border border-gray-700 rounded-lg px-3 py-2 text-sm"
                            />
                            <button type="button" onClick={handleAddCustomPair} className="bg-primary px-3 rounded-lg text-sm font-bold">
                                Add
                            </button>
                        </div>
                        <textarea
                            rows={3}
                            placeholder="Bulk paste (one pair per line: Coffee / Tea)"
                            value={bulkText}
                            onChange={(e) => setBulkText(e.target.value)}
                            className="w-full bg-slate-800 border border-gray-700 rounded-lg p-2.5 text-xs"
                        />
                        <div className="flex gap-2">
                            <button type="button" onClick={handleImportBulk} className="flex-1 bg-slate-700 hover:bg-slate-600 py-2 rounded-lg text-xs font-bold">
                                Import Bulk Pairs
                            </button>
                            {isHost && savedCustomWords.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => pushConfig({ ...config, category: 'CUSTOM', customWords: savedCustomWords })}
                                    className="flex-1 bg-accent/20 hover:bg-accent/30 text-accent border border-accent/40 py-2 rounded-lg text-xs font-bold"
                                >
                                    Load Saved Pack ({savedCustomWords.length})
                                </button>
                            )}
                        </div>
                        <div className="max-h-40 overflow-y-auto space-y-1 text-xs">
                            {config.customWords.map((pair, idx) => (
                                <div key={`${pair[0]}-${idx}`} className="flex justify-between items-center bg-slate-800 px-2.5 py-1.5 rounded">
                                    <span>{pair[0]} / {pair[1]}</span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const nextWords = saveCustomWords(config.customWords.filter((_, i) => i !== idx));
                                            setSavedCustomWords(nextWords);
                                            pushConfig({ ...config, customWords: nextWords });
                                        }}
                                        className="text-red-400"
                                    >
                                        Remove
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Lobby;
