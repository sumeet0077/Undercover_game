import React, { useState, useEffect, useRef } from 'react';
import { Eye, EyeOff, Users, Play, ArrowLeft, Plus, Trash2, Mic, Send, SkipForward, RotateCcw, Sparkles } from 'lucide-react';
import { CANONICAL_AVATARS, resolveAvatar } from '../utils/avatars';
import { CATEGORY_OPTIONS, getSavedCustomWords, saveCustomWords, parseCustomWordsText, validateCustomPair } from '../utils/wordPacks';
import {
    PRESET_OPTIONS,
    TIMER_CHOICES,
    DEFAULT_ROOM_CONFIG,
    computeSmartPresetConfig,
    normalizeLobbyConfig,
    createPassAndPlaySession,
    startPassAndPlayMatch,
    revealHandoffCard,
    advanceHandoffCard,
    submitPassAndPlayClue,
    togglePassAndPlayReady,
    startPassAndPlayVoting,
    revealPassAndPlayVoteScreen,
    submitPassAndPlayVote,
    submitPassAndPlayGlitchGuess,
    advancePassAndPlayNextRound,
} from '../utils/passAndPlayEngine';
import { playWinSound, playRoleSound } from '../utils/sound';
import ScoreboardPanel from './ScoreboardPanel';

const PassAndPlay = ({ onExit }) => {
    const [setupPlayers, setSetupPlayers] = useState([
        { id: 'pp-1', name: 'Player 1', avatar: 0 },
        { id: 'pp-2', name: 'Player 2', avatar: 1 },
        { id: 'pp-3', name: 'Player 3', avatar: 2 },
        { id: 'pp-4', name: 'Player 4', avatar: 3 },
    ]);
    const [setupConfig, setSetupConfig] = useState(() => ({
        ...DEFAULT_ROOM_CONFIG,
        customWords: getSavedCustomWords(),
    }));
    const [session, setSession] = useState(null);
    const [clueInput, setClueInput] = useState('');
    const [glitchGuessInput, setGlitchGuessInput] = useState('');
    const [secondsLeft, setSecondsLeft] = useState(null);
    const [showCustomModal, setShowCustomModal] = useState(false);
    const [wordAInput, setWordAInput] = useState('');
    const [wordBInput, setWordBInput] = useState('');
    const [bulkText, setBulkText] = useState('');
    const [peekAutoHideMs, setPeekAutoHideMs] = useState(0);
    const lastExpiredKeyRef = useRef('');

    const activeConfig = normalizeLobbyConfig(setupConfig, setupPlayers.length);
    const trimmedNames = setupPlayers.map((p) => p.name.trim());
    const hasEmptyName = trimmedNames.some((n) => !n);
    const hasDuplicateNames = new Set(trimmedNames.map((n) => n.toLowerCase())).size !== trimmedNames.length;
    const isCustomPackEmpty = activeConfig.category === 'CUSTOM' && activeConfig.customWords.length === 0;
    const canStartSession = !hasEmptyName && !hasDuplicateNames && !isCustomPackEmpty;

    const handleAddPlayer = () => {
        if (setupPlayers.length >= 12) return;
        const nextNum = setupPlayers.length + 1;
        setSetupPlayers((prev) => [
            ...prev,
            { id: `pp-${Date.now()}-${nextNum}`, name: `Player ${nextNum}`, avatar: (nextNum - 1) % CANONICAL_AVATARS.length },
        ]);
    };

    const handleRemovePlayer = (idx) => {
        if (setupPlayers.length <= 3) return;
        setSetupPlayers((prev) => prev.filter((_, i) => i !== idx));
    };

    const handleCycleAvatar = (idx) => {
        setSetupPlayers((prev) =>
            prev.map((p, i) =>
                i === idx ? { ...p, avatar: ((Number(p.avatar) || 0) + 1) % CANONICAL_AVATARS.length } : p
            )
        );
    };

    const handleAddCustomPair = () => {
        const pair = validateCustomPair(wordAInput, wordBInput);
        if (!pair) return;
        const next = saveCustomWords([...(setupConfig.customWords || []), pair]);
        setSetupConfig((prev) => ({ ...prev, customWords: next, customWordCount: next.length, category: 'CUSTOM' }));
        setWordAInput('');
        setWordBInput('');
    };

    const handleImportBulk = () => {
        const parsed = parseCustomWordsText(bulkText);
        if (parsed.length === 0) return;
        const next = saveCustomWords([...(setupConfig.customWords || []), ...parsed]);
        setSetupConfig((prev) => ({ ...prev, customWords: next, customWordCount: next.length, category: 'CUSTOM' }));
        setBulkText('');
    };

    const handleStartSession = () => {
        if (!canStartSession) return;
        const cleanedPlayers = setupPlayers.map((p) => ({ ...p, name: p.name.trim() }));
        const base = createPassAndPlaySession(cleanedPlayers, activeConfig);
        const started = startPassAndPlayMatch(base);
        setSession(started);
        setClueInput('');
        setGlitchGuessInput('');
    };

    // Optional countdown timer for Pass-and-Play phases (only runs if timer > 0, never when 0 = Off)
    const activePhaseTimerSeconds = session
        ? session.phase === 'DESCRIPTION'
            ? session.config.turnTimerSeconds
            : session.phase === 'DISCUSSION'
                ? session.config.discussionTimerSeconds
                : session.phase === 'HANDOFF_VOTE'
                    ? (session.voteRevealed ? session.config.voteTimerSeconds : 0)
                    : session.phase === 'GLITCH_GUESS'
                        ? session.config.glitchGuessTimerSeconds
                        : 0
        : 0;

    const timerResetKey = session
        ? `${session.matchCount}-${session.round}-${session.phase}-${session.turnOrder?.[0] || ''}-${session.voteHandoffIndex}-${session.voteRevealed ? '1' : '0'}`
        : '';

    useEffect(() => {
        if (!session || activePhaseTimerSeconds <= 0) {
            setSecondsLeft(null);
            return undefined;
        }
        lastExpiredKeyRef.current = '';
        setSecondsLeft(activePhaseTimerSeconds);
        const interval = setInterval(() => {
            setSecondsLeft((prev) => {
                if (prev === null) return null;
                if (prev <= 1) return 0;
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(interval);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [timerResetKey, activePhaseTimerSeconds]);

    // Auto-advance on timer expiry
    useEffect(() => {
        if (secondsLeft !== 0 || !session || activePhaseTimerSeconds <= 0) return;
        if (lastExpiredKeyRef.current === timerResetKey) return;
        lastExpiredKeyRef.current = timerResetKey;
        if (session.phase === 'DESCRIPTION') {
            setSession((prev) => (prev ? submitPassAndPlayClue(prev, '(Timed out)') : prev));
            setClueInput('');
        } else if (session.phase === 'DISCUSSION') {
            setSession((prev) => (prev ? startPassAndPlayVoting(prev) : prev));
        } else if (session.phase === 'HANDOFF_VOTE') {
            setSession((prev) => {
                if (!prev || prev.phase !== 'HANDOFF_VOTE') return prev;
                const next = submitPassAndPlayVote(prev, 'SKIP');
                if (next.phase === 'VOTE_RESULT' && next.lastVoteResult?.eliminated) {
                    playRoleSound(next.lastVoteResult.eliminated.role);
                } else if (next.phase === 'GAMEOVER' && next.winners) {
                    playWinSound(next.winners);
                }
                return next;
            });
        } else if (session.phase === 'GLITCH_GUESS') {
            setSession((prev) => {
                if (!prev) return prev;
                const next = submitPassAndPlayGlitchGuess(prev, '');
                if (next.phase === 'GAMEOVER' && next.winners) playWinSound(next.winners);
                return next;
            });
        }
    }, [secondsLeft, session, activePhaseTimerSeconds, timerResetKey]);

    // 4-second auto-hide on Tap-to-Peek during HANDOFF_REVEAL
    useEffect(() => {
        if (!session || session.phase !== 'HANDOFF_REVEAL' || !session.cardRevealed) {
            setPeekAutoHideMs(0);
            return undefined;
        }
        setPeekAutoHideMs(4000);
        const start = Date.now();
        const interval = setInterval(() => {
            const remaining = Math.max(0, 4000 - (Date.now() - start));
            setPeekAutoHideMs(remaining);
            if (remaining === 0) {
                setSession((prev) => (prev && prev.phase === 'HANDOFF_REVEAL' ? { ...prev, cardRevealed: false } : prev));
            }
        }, 100);
        return () => clearInterval(interval);
    }, [session]);

    // SETUP VIEW
    if (!session) {
        return (
            <div className="max-w-3xl w-full space-y-6">
                <div className="flex items-center justify-between">
                    <button
                        onClick={onExit}
                        className="flex items-center gap-2 text-sm text-gray-300 hover:text-white bg-slate-800 px-3 py-2 rounded-xl border border-gray-700"
                    >
                        <ArrowLeft size={16} /> Back
                    </button>
                    <h2 className="text-2xl font-black bg-clip-text text-transparent bg-gradient-to-r from-primary to-secondary">
                        PASS &amp; PLAY (1 DEVICE)
                    </h2>
                    <span className="text-xs font-mono text-gray-400">{setupPlayers.length}/12 PLAYERS</span>
                </div>

                {/* Players */}
                <div className="bg-card border border-gray-700 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between">
                        <h3 className="font-bold flex items-center gap-2 text-sm uppercase tracking-wider text-gray-300">
                            <Users size={16} /> Players (3–12)
                        </h3>
                        <button
                            onClick={handleAddPlayer}
                            disabled={setupPlayers.length >= 12}
                            className="bg-primary hover:bg-violet-600 disabled:opacity-40 text-white text-xs font-bold px-3 py-1.5 rounded-lg flex items-center gap-1"
                        >
                            <Plus size={14} /> Add Player
                        </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {setupPlayers.map((p, idx) => (
                            <div key={p.id} className="flex items-center gap-2 bg-slate-800/80 border border-gray-700 rounded-xl p-2">
                                <button
                                    type="button"
                                    onClick={() => handleCycleAvatar(idx)}
                                    title="Tap to change avatar"
                                    className="w-10 h-10 rounded-xl bg-slate-700 hover:bg-slate-600 text-xl flex items-center justify-center shrink-0"
                                >
                                    {resolveAvatar(p.avatar, idx)}
                                </button>
                                <input
                                    type="text"
                                    value={p.name}
                                    onChange={(e) =>
                                        setSetupPlayers((prev) =>
                                            prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                                        )
                                    }
                                    className="flex-1 bg-slate-900/70 text-white text-sm px-3 py-2 rounded-lg border border-gray-700 focus:outline-none focus:ring-1 focus:ring-primary"
                                    maxLength={24}
                                />
                                {setupPlayers.length > 3 && (
                                    <button
                                        type="button"
                                        onClick={() => handleRemovePlayer(idx)}
                                        aria-label={`Remove ${p.name}`}
                                        className="text-red-400 hover:text-red-300 p-1.5"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                </div>

                {/* Presets & Config */}
                <div className="bg-card border border-gray-700 rounded-2xl p-5 space-y-4">
                    <div>
                        <div className="text-xs font-bold text-gray-400 uppercase mb-2 flex items-center gap-1">
                            <Sparkles size={14} className="text-amber-400" /> Smart Presets
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {PRESET_OPTIONS.map((preset) => (
                                <button
                                    key={preset}
                                    type="button"
                                    onClick={() => setSetupConfig(computeSmartPresetConfig(preset, setupPlayers.length, activeConfig))}
                                    className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                                        activeConfig.preset === preset
                                            ? 'bg-primary text-white border-primary'
                                            : 'bg-slate-800 text-gray-300 border-gray-700 hover:bg-slate-700'
                                    }`}
                                >
                                    {preset.replace('_', ' ')}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div className="bg-slate-800/70 rounded-xl p-3 border border-gray-700">
                            <div className="text-xs text-gray-400 mb-1">Sigmas</div>
                            <div className="flex items-center justify-between">
                                <button
                                    type="button"
                                    onClick={() =>
                                        setSetupConfig((prev) =>
                                            normalizeLobbyConfig({ ...prev, preset: 'CUSTOM', ucCount: Math.max(0, activeConfig.ucCount - 1) }, setupPlayers.length)
                                        )
                                    }
                                    className="px-2.5 py-1 bg-slate-700 rounded-lg font-bold"
                                >
                                    -
                                </button>
                                <span className="font-bold text-primary text-lg">{activeConfig.ucCount}</span>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setSetupConfig((prev) =>
                                            normalizeLobbyConfig({ ...prev, preset: 'CUSTOM', ucCount: activeConfig.ucCount + 1 }, setupPlayers.length)
                                        )
                                    }
                                    className="px-2.5 py-1 bg-slate-700 rounded-lg font-bold"
                                >
                                    +
                                </button>
                            </div>
                        </div>
                        <div className="bg-slate-800/70 rounded-xl p-3 border border-gray-700">
                            <div className="text-xs text-gray-400 mb-1">The gLiTcH</div>
                            <div className="flex items-center justify-between">
                                <button
                                    type="button"
                                    onClick={() =>
                                        setSetupConfig((prev) =>
                                            normalizeLobbyConfig({ ...prev, preset: 'CUSTOM', mrWhiteCount: Math.max(0, activeConfig.mrWhiteCount - 1) }, setupPlayers.length)
                                        )
                                    }
                                    className="px-2.5 py-1 bg-slate-700 rounded-lg font-bold"
                                >
                                    -
                                </button>
                                <span className="font-bold text-secondary text-lg">{activeConfig.mrWhiteCount}</span>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setSetupConfig((prev) =>
                                            normalizeLobbyConfig({ ...prev, preset: 'CUSTOM', mrWhiteCount: activeConfig.mrWhiteCount + 1 }, setupPlayers.length)
                                        )
                                    }
                                    className="px-2.5 py-1 bg-slate-700 rounded-lg font-bold"
                                >
                                    +
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Word Category */}
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-bold text-gray-400 uppercase">Word Category</span>
                            <button
                                type="button"
                                onClick={() => setShowCustomModal(true)}
                                className="text-xs text-accent hover:underline font-bold"
                            >
                                Edit Custom Pack ({activeConfig.customWords.length})
                            </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {CATEGORY_OPTIONS.map((cat) => (
                                <button
                                    key={cat}
                                    type="button"
                                    onClick={() => setSetupConfig((prev) => ({ ...prev, category: cat }))}
                                    className={`px-3 py-1 rounded-full text-xs font-bold border ${
                                        activeConfig.category === cat
                                            ? 'bg-accent text-slate-900 border-accent'
                                            : 'bg-slate-800 text-gray-300 border-gray-700'
                                    }`}
                                >
                                    {cat}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Timers with Explicit Off */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {[
                            { key: 'turnTimerSeconds', label: 'Turn Timer' },
                            { key: 'voteTimerSeconds', label: 'Vote Timer' },
                            { key: 'discussionTimerSeconds', label: 'Discussion Timer' },
                            { key: 'glitchGuessTimerSeconds', label: 'gLiTcH Guess Timer' },
                        ].map(({ key, label }) => (
                            <div key={key} className="bg-slate-800/60 p-3 rounded-xl border border-gray-700">
                                <div className="text-xs text-gray-400 mb-2">{label}</div>
                                <div className="flex flex-wrap gap-1.5">
                                    {TIMER_CHOICES.map((sec) => (
                                        <button
                                            key={sec}
                                            type="button"
                                            onClick={() =>
                                                setSetupConfig((prev) => ({
                                                    ...prev,
                                                    preset: 'CUSTOM',
                                                    [key]: sec,
                                                    ...(key === 'discussionTimerSeconds' && sec > 0 ? { discussionEnabled: true } : {}),
                                                }))
                                            }
                                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                                activeConfig[key] === sec
                                                    ? 'bg-primary text-white border-primary'
                                                    : 'bg-slate-900 text-gray-400 border-gray-700'
                                            }`}
                                        >
                                            {sec === 0 ? 'Off' : `${sec}s`}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Toggles */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                        {[
                            { key: 'verbalMode', label: 'Verbal Clues Mode (Speak Aloud)' },
                            { key: 'discussionEnabled', label: 'Pre-Vote Discussion Phase' },
                            { key: 'firstSpeakerNeverGlitch', label: 'First Speaker Never gLiTcH' },
                            { key: 'glitchLastGuess', label: 'The gLiTcH Last-Guess' },
                            { key: 'showRole', label: 'Show Role Labels on Card' },
                        ].map(({ key, label }) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() =>
                                    setSetupConfig((prev) => ({
                                        ...prev,
                                        preset: 'CUSTOM',
                                        [key]: !activeConfig[key],
                                        ...(key === 'discussionEnabled' && activeConfig.discussionEnabled
                                            ? { discussionTimerSeconds: 0 }
                                            : {}),
                                    }))
                                }
                                className={`flex items-center justify-between px-3 py-2.5 rounded-xl border text-left ${
                                    activeConfig[key]
                                        ? 'bg-emerald-900/30 border-emerald-600/60 text-emerald-200'
                                        : 'bg-slate-800/70 border-gray-700 text-gray-400'
                                }`}
                            >
                                <span className="text-xs font-semibold">{label}</span>
                                <span className="text-xs font-bold">{activeConfig[key] ? 'ON' : 'OFF'}</span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="space-y-2">
                    <button
                        type="button"
                        onClick={handleStartSession}
                        disabled={!canStartSession}
                        className="w-full bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-400 hover:to-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-lg font-bold py-4 rounded-2xl shadow-lg flex items-center justify-center gap-2"
                    >
                        <Play fill="currentColor" size={20} /> START PASS &amp; PLAY
                    </button>
                    {isCustomPackEmpty && (
                        <p className="text-center text-sm text-amber-400">
                            Add at least 1 custom word pair to start with CUSTOM category.
                        </p>
                    )}
                    {hasEmptyName && (
                        <p className="text-center text-sm text-red-400">
                            All players must have a non-empty name.
                        </p>
                    )}
                    {hasDuplicateNames && (
                        <p className="text-center text-sm text-red-400">
                            Player names must be unique.
                        </p>
                    )}
                </div>

                {showCustomModal && (
                    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
                        <div className="bg-slate-900 border border-gray-700 rounded-2xl p-5 max-w-md w-full space-y-3">
                            <div className="flex justify-between items-center">
                                <h3 className="font-bold text-lg">Custom Word Pack</h3>
                                <button type="button" onClick={() => setShowCustomModal(false)} className="text-gray-400 hover:text-white text-sm">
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
                            <button type="button" onClick={handleImportBulk} className="w-full bg-slate-700 hover:bg-slate-600 py-2 rounded-lg text-xs font-bold">
                                Import Bulk Pairs
                            </button>
                            <div className="max-h-36 overflow-y-auto space-y-1 text-xs">
                                {activeConfig.customWords.map((pair, idx) => (
                                    <div key={`${pair[0]}-${idx}`} className="flex justify-between items-center bg-slate-800 px-2.5 py-1.5 rounded">
                                        <span>{pair[0]} / {pair[1]}</span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const next = saveCustomWords(activeConfig.customWords.filter((_, i) => i !== idx));
                                                setSetupConfig((prev) => ({ ...prev, customWords: next, customWordCount: next.length }));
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
    }

    // ACTIVE PASS & PLAY SESSION
    const currentHandoffPlayer = session.players[session.handoffIndex];
    const currentSpeaker = session.players.find((p) => p.id === session.turnOrder[0]);
    const alivePlayers = session.players.filter((p) => p.isAlive);
    const currentVoter = alivePlayers[session.voteHandoffIndex];

    return (
        <div className="max-w-2xl w-full space-y-6">
            <div className="flex items-center justify-between bg-card border border-gray-700 rounded-2xl p-4">
                <button
                    type="button"
                    onClick={() => setSession(null)}
                    className="text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg border border-gray-700"
                >
                    Setup
                </button>
                <div className="text-center">
                    <div className="text-xs font-mono text-gray-400">PASS &amp; PLAY · MATCH {session.matchCount}</div>
                    <div className="font-bold text-sm">Round {session.round} · Deck {session.sessionDeck.remaining.length}/{session.sessionDeck.total}</div>
                </div>
                <button
                    type="button"
                    onClick={onExit}
                    className="text-xs bg-red-900/40 hover:bg-red-900/70 text-red-200 px-3 py-1.5 rounded-lg border border-red-800"
                >
                    Exit
                </button>
            </div>

            {secondsLeft !== null && activePhaseTimerSeconds > 0 && (
                <div className="bg-slate-800 border border-amber-500/40 rounded-xl p-3 flex items-center justify-between">
                    <span className="text-xs font-mono text-amber-300">COUNTDOWN TIMER</span>
                    <span className="font-mono font-black text-lg text-amber-400">{secondsLeft}s</span>
                </div>
            )}

            {/* 1. HANDOFF SECRET REVEAL */}
            {session.phase === 'HANDOFF_REVEAL' && currentHandoffPlayer && (
                <div className="bg-card border border-gray-700 rounded-3xl p-8 text-center space-y-6">
                    <div className="text-5xl">{resolveAvatar(currentHandoffPlayer.avatar, session.handoffIndex)}</div>
                    <div>
                        <div className="text-xs uppercase tracking-widest text-gray-400 mb-1">PRIVACY CURTAIN</div>
                        <h3 className="text-2xl font-black">Pass device to {currentHandoffPlayer.name}</h3>
                    </div>

                    {!session.cardRevealed ? (
                        <button
                            type="button"
                            onClick={() => setSession((prev) => revealHandoffCard(prev))}
                            onPointerDown={() => setSession((prev) => revealHandoffCard(prev))}
                            className="w-full py-6 rounded-2xl bg-slate-800 hover:bg-slate-700 border-2 border-dashed border-primary text-primary font-bold flex flex-col items-center gap-2"
                        >
                            <EyeOff size={28} />
                            <span>TAP OR HOLD TO REVEAL YOUR SECRET</span>
                        </button>
                    ) : (
                        <div className="space-y-4">
                            <button
                                type="button"
                                onClick={() =>
                                    setSession((prev) => (prev && prev.phase === 'HANDOFF_REVEAL' ? { ...prev, cardRevealed: false } : prev))
                                }
                                className="w-full bg-slate-900 border border-primary/50 hover:border-primary rounded-2xl p-6 text-center transition-colors"
                            >
                                <div className="text-xs text-gray-400 mb-1">YOUR SECRET WORD</div>
                                <div className="text-3xl font-black text-primary">{currentHandoffPlayer.word}</div>
                                {(session.config.showRole || currentHandoffPlayer.role === 'GLITCH') && (
                                    <div className="mt-2 text-xs font-mono text-secondary">
                                        Role: {currentHandoffPlayer.role === 'GLITCH' ? 'The gLiTcH' : currentHandoffPlayer.role}
                                    </div>
                                )}
                                <div className="mt-4 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-primary transition-all duration-100"
                                        style={{ width: `${Math.round((peekAutoHideMs / 4000) * 100)}%` }}
                                    />
                                </div>
                                <div className="mt-2 text-[11px] text-gray-500">Tap card to hide</div>
                            </button>
                            <button
                                type="button"
                                onClick={() => setSession((prev) => advanceHandoffCard(prev))}
                                className="w-full bg-primary hover:bg-violet-600 text-white font-bold py-3.5 rounded-xl"
                            >
                                Hide &amp; Pass to Next Player
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* 2. DESCRIPTION / CLUES */}
            {session.phase === 'DESCRIPTION' && currentSpeaker && (
                <div className="bg-card border border-gray-700 rounded-3xl p-6 space-y-5">
                    <div className="flex items-center gap-3">
                        <span className="text-4xl">{resolveAvatar(currentSpeaker.avatar)}</span>
                        <div>
                            <div className="text-xs text-gray-400 uppercase">Current Speaker</div>
                            <div className="text-xl font-black text-white">{currentSpeaker.name}</div>
                        </div>
                    </div>

                    {(session.previousRounds.length > 0 || session.descriptions.length > 0) && (
                        <div className="space-y-2 max-h-48 overflow-y-auto">
                            {session.previousRounds.map((roundDescs, rIdx) => (
                                <div key={`pp-prev-${rIdx}`} className="space-y-1.5 opacity-75">
                                    <div className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Round {rIdx + 1}</div>
                                    {roundDescs.map((d, i) => (
                                        <div key={`${d.playerId}-prev-${rIdx}-${i}`} className="bg-slate-800/60 rounded-xl px-3 py-1.5 text-xs flex items-center gap-2">
                                            <span>{resolveAvatar(d.avatar)}</span>
                                            <span className="font-bold text-gray-400">{d.name}:</span>
                                            <span className="text-gray-300">{d.text}</span>
                                        </div>
                                    ))}
                                </div>
                            ))}
                            {session.descriptions.map((d, i) => (
                                <div key={`${d.playerId}-${i}`} className="bg-slate-800/80 rounded-xl px-3 py-2 text-sm flex items-center gap-2">
                                    <span>{resolveAvatar(d.avatar)}</span>
                                    <span className="font-bold text-primary">{d.name}:</span>
                                    <span className="text-gray-200">{d.text}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {session.config.verbalMode ? (
                        <div className="bg-slate-900/70 border border-emerald-600/40 rounded-2xl p-5 text-center space-y-3">
                            <Mic className="mx-auto text-emerald-400" size={28} />
                            <div className="font-bold text-emerald-300">Speak your clue aloud!</div>
                            <button
                                type="button"
                                onClick={() => setSession((prev) => submitPassAndPlayClue(prev, ''))}
                                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 rounded-xl"
                            >
                                Done Speaking
                            </button>
                        </div>
                    ) : (
                        <div className="flex gap-2">
                            <input
                                type="text"
                                placeholder={`Enter clue for ${currentSpeaker.name}...`}
                                value={clueInput}
                                onChange={(e) => setClueInput(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && clueInput.trim()) {
                                        setSession((prev) => submitPassAndPlayClue(prev, clueInput));
                                        setClueInput('');
                                    }
                                }}
                                maxLength={200}
                                className="flex-1 bg-slate-800 border border-gray-600 rounded-xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-primary"
                            />
                            <button
                                type="button"
                                onClick={() => {
                                    if (!clueInput.trim()) return;
                                    setSession((prev) => submitPassAndPlayClue(prev, clueInput));
                                    setClueInput('');
                                }}
                                className="bg-primary hover:bg-violet-600 text-white px-5 rounded-xl font-bold flex items-center gap-1"
                            >
                                <Send size={18} />
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* 3. DISCUSSION PHASE */}
            {session.phase === 'DISCUSSION' && (
                <div className="bg-card border border-gray-700 rounded-3xl p-6 space-y-4">
                    <div className="flex justify-between items-center">
                        <div>
                            <h3 className="text-xl font-black">Pre-Vote Discussion</h3>
                            <p className="text-xs text-gray-400">Voting is locked until players are ready or host starts vote.</p>
                        </div>
                        <span className="text-xs font-mono bg-slate-800 px-3 py-1 rounded-full text-accent">
                            {session.readyToVote.length}/{alivePlayers.length} READY
                        </span>
                    </div>

                    {(session.previousRounds.length > 0 || session.descriptions.length > 0) && (
                        <div className="space-y-2 max-h-44 overflow-y-auto bg-slate-900/50 border border-gray-700/70 rounded-2xl p-3">
                            {session.previousRounds.map((roundDescs, rIdx) => (
                                <div key={`disc-prev-${rIdx}`} className="space-y-1 opacity-75">
                                    <div className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Round {rIdx + 1}</div>
                                    {roundDescs.map((d, i) => (
                                        <div key={`${d.playerId}-disc-prev-${rIdx}-${i}`} className="text-xs flex items-center gap-2">
                                            <span>{resolveAvatar(d.avatar)}</span>
                                            <span className="font-bold text-gray-400">{d.name}:</span>
                                            <span className="text-gray-300">{d.text}</span>
                                        </div>
                                    ))}
                                </div>
                            ))}
                            {session.descriptions.length > 0 && (
                                <div className="space-y-1">
                                    {session.previousRounds.length > 0 && (
                                        <div className="text-[10px] font-bold text-primary uppercase tracking-wider">Round {session.round}</div>
                                    )}
                                    {session.descriptions.map((d, i) => (
                                        <div key={`${d.playerId}-disc-${i}`} className="text-xs flex items-center gap-2">
                                            <span>{resolveAvatar(d.avatar)}</span>
                                            <span className="font-bold text-primary">{d.name}:</span>
                                            <span className="text-gray-200">{d.text}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                        {alivePlayers.map((p) => {
                            const ready = session.readyToVote.includes(p.id);
                            return (
                                <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => setSession((prev) => togglePassAndPlayReady(prev, p.id))}
                                    className={`p-3 rounded-xl border flex items-center justify-between text-sm ${
                                        ready ? 'bg-emerald-900/30 border-emerald-500 text-emerald-200' : 'bg-slate-800 border-gray-700 text-gray-300'
                                    }`}
                                >
                                    <span>{resolveAvatar(p.avatar)} {p.name}</span>
                                    <span className="text-xs font-bold">{ready ? 'READY' : 'WAIT'}</span>
                                </button>
                            );
                        })}
                    </div>

                    <button
                        type="button"
                        onClick={() => setSession((prev) => startPassAndPlayVoting(prev))}
                        className="w-full bg-secondary hover:bg-pink-600 text-white font-bold py-3.5 rounded-xl"
                    >
                        Start Vote Now
                    </button>
                </div>
            )}

            {/* 4. PRIVACY-CURTAINED VOTING HANDOFF */}
            {session.phase === 'HANDOFF_VOTE' && currentVoter && (
                <div className="bg-card border border-gray-700 rounded-3xl p-6 text-center space-y-5">
                    <div className="text-4xl">{resolveAvatar(currentVoter.avatar)}</div>
                    <h3 className="text-2xl font-black">Pass device to {currentVoter.name} to vote</h3>

                    {!session.voteRevealed ? (
                        <button
                            type="button"
                            onClick={() => setSession((prev) => revealPassAndPlayVoteScreen(prev))}
                            className="w-full bg-primary hover:bg-violet-600 text-white font-bold py-4 rounded-xl flex items-center justify-center gap-2"
                        >
                            <Eye size={18} /> Reveal Voting Options
                        </button>
                    ) : (
                        <div className="space-y-2.5 text-left">
                            {alivePlayers
                                .filter((p) => p.id !== currentVoter.id)
                                .map((candidate) => (
                                    <button
                                        key={candidate.id}
                                        type="button"
                                        onClick={() =>
                                            setSession((prev) => {
                                                const next = submitPassAndPlayVote(prev, candidate.id);
                                                if (next.phase === 'VOTE_RESULT' && next.lastVoteResult?.eliminated) {
                                                    playRoleSound(next.lastVoteResult.eliminated.role);
                                                } else if (next.phase === 'GAMEOVER' && next.winners) {
                                                    playWinSound(next.winners);
                                                }
                                                return next;
                                            })
                                        }
                                        className="w-full bg-slate-800 hover:bg-red-900/40 border border-gray-700 hover:border-red-500 p-3.5 rounded-xl flex items-center justify-between"
                                    >
                                        <span className="font-bold">{resolveAvatar(candidate.avatar)} {candidate.name}</span>
                                        <span className="text-xs bg-red-600 text-white px-2.5 py-1 rounded font-bold">VOTE</span>
                                    </button>
                                ))}
                            <button
                                type="button"
                                onClick={() =>
                                    setSession((prev) => {
                                        const next = submitPassAndPlayVote(prev, 'SKIP');
                                        if (next.phase === 'VOTE_RESULT' && next.lastVoteResult?.eliminated) {
                                            playRoleSound(next.lastVoteResult.eliminated.role);
                                        } else if (next.phase === 'GAMEOVER' && next.winners) {
                                            playWinSound(next.winners);
                                        }
                                        return next;
                                    })
                                }
                                className="w-full bg-slate-700 hover:bg-slate-600 border border-dashed border-gray-500 py-3 rounded-xl font-bold text-gray-200"
                            >
                                🚫 SKIP VOTE
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* 5. THE gLiTcH LAST GUESS */}
            {session.phase === 'GLITCH_GUESS' && session.glitchGuessState && (
                <div className="bg-card border-2 border-secondary rounded-3xl p-6 text-center space-y-4">
                    <div className="text-xs font-mono text-secondary uppercase">LAST CHANCE OVERRIDE</div>
                    <h3 className="text-2xl font-black">
                        {session.glitchGuessState.playerName} is The gLiTcH!
                    </h3>
                    <p className="text-sm text-gray-300">Guess the Pack word to steal an instant victory.</p>
                    <input
                        type="text"
                        placeholder="Enter Pack word guess..."
                        value={glitchGuessInput}
                        onChange={(e) => setGlitchGuessInput(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && glitchGuessInput.trim()) {
                                setSession((prev) => {
                                    const next = submitPassAndPlayGlitchGuess(prev, glitchGuessInput);
                                    if (next.phase === 'GAMEOVER' && next.winners) playWinSound(next.winners);
                                    return next;
                                });
                                setGlitchGuessInput('');
                            }
                        }}
                        className="w-full bg-slate-800 border border-gray-600 rounded-xl px-4 py-3 text-white text-center"
                    />
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                if (!glitchGuessInput.trim()) return;
                                setSession((prev) => {
                                    const next = submitPassAndPlayGlitchGuess(prev, glitchGuessInput);
                                    if (next.phase === 'GAMEOVER' && next.winners) playWinSound(next.winners);
                                    return next;
                                });
                                setGlitchGuessInput('');
                            }}
                            className="flex-1 bg-secondary hover:bg-pink-600 text-white font-bold py-3 rounded-xl"
                        >
                            Submit Final Guess
                        </button>
                        {session.config.glitchGuessTimerSeconds === 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    setSession((prev) => {
                                        const next = submitPassAndPlayGlitchGuess(prev, '');
                                        if (next.phase === 'GAMEOVER' && next.winners) playWinSound(next.winners);
                                        return next;
                                    });
                                    setGlitchGuessInput('');
                                }}
                                className="bg-slate-700 hover:bg-slate-600 text-gray-200 font-bold px-4 py-3 rounded-xl flex items-center gap-1 text-sm"
                            >
                                <SkipForward size={16} /> Skip Guess
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* 6. VOTE RESULT & BALLOT REVEAL */}
            {session.phase === 'VOTE_RESULT' && session.lastVoteResult && (
                <div className="bg-card border border-gray-700 rounded-3xl p-6 text-center space-y-4">
                    <h3 className="text-2xl font-black">
                        {session.lastVoteResult.result === 'Eliminated'
                            ? `${session.lastVoteResult.eliminated.name} Eliminated!`
                            : session.lastVoteResult.result === 'Tie'
                                ? 'Tie — No Elimination'
                                : 'Vote Skipped'}
                    </h3>
                    {session.lastVoteResult.eliminated && (
                        <div className="text-sm text-gray-300">
                            Role:{' '}
                            <span className="font-bold text-white">
                                {session.lastVoteResult.eliminated.role === 'GLITCH'
                                    ? 'The gLiTcH'
                                    : session.lastVoteResult.eliminated.role === 'SIGMA'
                                        ? 'The Sigma'
                                        : 'The Pack'}
                            </span>
                        </div>
                    )}
                    {session.glitchGuessResult && !session.glitchGuessResult.correct && (
                        <div className="text-xs bg-slate-800 border border-gray-700 rounded-xl p-2.5 text-amber-300">
                            {session.glitchGuessResult.skipped || !session.glitchGuessResult.guess || session.glitchGuessResult.guess === '(Skipped)'
                                ? `${session.glitchGuessResult.playerName} skipped or timed out on the final guess — Miss!`
                                : `${session.glitchGuessResult.playerName} guessed “${session.glitchGuessResult.guess}” — Miss!`}
                        </div>
                    )}
                    <div className="bg-slate-900/70 border border-gray-700 rounded-2xl p-4 text-left space-y-1.5">
                        <div className="text-xs font-bold text-gray-400 uppercase mb-2">Ballot Reveal</div>
                        {session.lastVoteResult.ballots.map((b) => (
                            <div key={b.voterId} className="text-xs font-mono text-gray-200 flex justify-between">
                                <span>{b.voterName}</span>
                                <span className="text-gray-500">➔</span>
                                <span className="font-bold text-primary">{b.targetName}</span>
                            </div>
                        ))}
                    </div>
                    <button
                        type="button"
                        onClick={() => setSession((prev) => advancePassAndPlayNextRound(prev))}
                        className="w-full bg-primary hover:bg-violet-600 text-white font-bold py-3.5 rounded-xl"
                    >
                        Start Round {session.round + 1}
                    </button>
                </div>
            )}

            {/* 7. GAME OVER */}
            {session.phase === 'GAMEOVER' && (
                <div className="bg-card border border-gray-600 rounded-3xl p-6 text-center space-y-5">
                    <h2 className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-yellow-400 to-orange-500">
                        {session.winners === 'PACK'
                            ? 'THE PACK WINS!'
                            : session.winners === 'SIGMA'
                                ? 'THE SIGMA WINS!'
                                : 'THE gLiTcH WINS!'}
                    </h2>
                    <div className="bg-slate-900/80 border border-gray-700 rounded-xl p-3 text-sm font-mono">
                        Pack: <span className="text-emerald-400 font-bold">{session.packWord}</span>
                        {' · '}
                        Sigma: <span className="text-pink-400 font-bold">{session.sigmaWord}</span>
                    </div>

                    {session.glitchGuessResult && (
                        <div className="bg-secondary/15 border border-secondary/40 rounded-xl px-4 py-2 text-xs font-mono text-pink-200">
                            {session.glitchGuessResult.correct
                                ? `${session.glitchGuessResult.playerName} guessed “${session.glitchGuessResult.guess}” — Exact Match!`
                                : session.glitchGuessResult.skipped || !session.glitchGuessResult.guess || session.glitchGuessResult.guess === '(Skipped)'
                                    ? `${session.glitchGuessResult.playerName} skipped or timed out on the final guess — Miss!`
                                    : `${session.glitchGuessResult.playerName} guessed “${session.glitchGuessResult.guess}” — Miss!`}
                        </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                        {session.players.map((p, idx) => (
                            <div key={p.id} className="bg-slate-900/60 border border-gray-700 rounded-xl p-3 flex items-center justify-between">
                                <span className="font-bold flex items-center gap-2">
                                    <span>{resolveAvatar(p.avatar, idx)}</span>
                                    <span>{p.name}</span>
                                </span>
                                <div className="text-right">
                                    <div
                                        className={`text-xs font-bold ${
                                            p.role === 'PACK'
                                                ? 'text-green-400'
                                                : p.role === 'SIGMA' || p.role === 'GLITCH'
                                                    ? 'text-red-400'
                                                    : 'text-gray-400'
                                        }`}
                                    >
                                        {p.role === 'PACK'
                                            ? 'THE PACK'
                                            : p.role === 'SIGMA'
                                                ? 'THE SIGMA'
                                                : p.role === 'GLITCH'
                                                    ? 'THE gLiTcH'
                                                    : 'UNKNOWN'}
                                    </div>
                                    <div className="text-xs text-gray-500">{p.word}</div>
                                </div>
                            </div>
                        ))}
                    </div>

                    <ScoreboardPanel scoreboard={session.scoreboard} compact />

                    <div className="flex flex-col sm:flex-row gap-3">
                        <button
                            type="button"
                            onClick={() => setSession((prev) => startPassAndPlayMatch(prev))}
                            className="flex-1 bg-gradient-to-r from-amber-500 to-orange-500 text-black font-black py-3.5 rounded-xl flex items-center justify-center gap-2"
                        >
                            <RotateCcw size={18} /> Next Match (Same Players)
                        </button>
                        <button
                            type="button"
                            onClick={() => setSession(null)}
                            className="bg-slate-700 hover:bg-slate-600 text-white font-bold px-5 py-3.5 rounded-xl"
                        >
                            Back to Setup
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default PassAndPlay;
