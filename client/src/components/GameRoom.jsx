import React, { useState, useEffect, useRef } from 'react';
import {
    Eye,
    EyeOff,
    Send,
    Smile,
    CheckCircle2,
    Volume2,
    VolumeX,
    Mic,
    SkipForward,
    Crown,
    UserX,
    Zap,
    Clock,
    Wifi,
    WifiOff,
} from 'lucide-react';
import { playWinSound, playRoleSound, speakText } from '../utils/sound';
import { SOCKET_EVENTS } from '../utils/socketEvents';
import { resolveAvatar } from '../utils/avatars';
import ScoreboardPanel from './ScoreboardPanel';
import clsx from 'clsx';

const PEEK_DURATION_MS = 4000;

const GameRoom = ({
    room,
    socket,
    myId,
    roleInfo,
    gameResult: propGameResult = null,
    myVoteTarget = null,
    clockOffset = 0,
    isConnected = true,
    latency = 0,
    sfxMuted = false,
    ttsMuted = false,
    showToast = null,
    onToggleSfx,
    onToggleTts,
}) => {
    const [revealMode, setRevealMode] = useState('hidden'); // 'hidden' | 'hold' | 'peek'
    const [peekProgress, setPeekProgress] = useState(0);
    const pointerDownAtRef = useRef(0);
    const wasRevealedAtDownRef = useRef(false);
    const clickHandledRef = useRef(false);

    const [inputDesc, setInputDesc] = useState('');
    const [glitchGuessInput, setGlitchGuessInput] = useState('');
    const [socketDescriptions, setSocketDescriptions] = useState(null);
    const [socketHistory, setSocketHistory] = useState(null);
    const [socketTurnId, setSocketTurnId] = useState(null);
    const [socketPhase, setSocketPhase] = useState(null);
    const [socketVoteCount, setSocketVoteCount] = useState(null);
    const [localVoteTarget, setLocalVoteTarget] = useState(null);
    const [socketGlitchState, setSocketGlitchState] = useState(null);

    const [eliminatedInfo, setEliminatedInfo] = useState(null);
    const [glitchMissBanner, setGlitchMissBanner] = useState(null);
    const [localGameResult, setLocalGameResult] = useState(null);
    const [typingMap, setTypingMap] = useState({});
    const [reactions, setReactions] = useState([]);
    const [showReactions, setShowReactions] = useState(false);
    const [localToast, setLocalToast] = useState('');
    const [gameStartSeq, setGameStartSeq] = useState(0);
    const [nowMs, setNowMs] = useState(() => Date.now());

    const phaseKey = `${room?.status ?? ''}:${room?.phase ?? ''}:${room?.round ?? ''}`;
    const matchPhaseKey = `${room?.status ?? ''}:${room?.phase ?? ''}:${room?.matchCount ?? ''}`;
    const matchRoundKey = `${room?.status ?? ''}:${room?.matchCount ?? ''}:${room?.round ?? ''}`;
    const matchKey = `${room?.status ?? ''}:${room?.matchCount ?? ''}`;

    const messagesEndRef = useRef(null);
    const inputRef = useRef(null);
    const typingStopTimerRef = useRef(null);
    const elimAudioTimerRef = useRef(null);
    const elimDismissTimerRef = useRef(null);
    const glitchBannerTimerRef = useRef(null);
    const localToastTimerRef = useRef(null);
    const reactionTimersRef = useRef(new Set());
    const scrollTimersRef = useRef(new Set());
    const roomRef = useRef(room);
    const phaseKeyRef = useRef(phaseKey);
    const matchPhaseKeyRef = useRef(matchPhaseKey);
    const matchRoundKeyRef = useRef(matchRoundKey);
    const matchKeyRef = useRef(matchKey);
    const sfxMutedRef = useRef(sfxMuted);
    const ttsMutedRef = useRef(ttsMuted);
    const showToastRef = useRef(showToast);

    useEffect(() => {
        roomRef.current = room;
        phaseKeyRef.current = phaseKey;
        matchPhaseKeyRef.current = matchPhaseKey;
        matchRoundKeyRef.current = matchRoundKey;
        matchKeyRef.current = matchKey;
        sfxMutedRef.current = sfxMuted;
        ttsMutedRef.current = ttsMuted;
        showToastRef.current = showToast;
    }, [room, phaseKey, matchPhaseKey, matchRoundKey, matchKey, sfxMuted, ttsMuted, showToast]);

    const descriptions =
        (socketDescriptions &&
        socketDescriptions.descriptions === room?.descriptions &&
        socketDescriptions.phaseKey === phaseKey
            ? socketDescriptions.value
            : null) ??
        room?.descriptions ??
        [];
    const history =
        (socketHistory &&
        socketHistory.previousRounds === room?.previousRounds &&
        socketHistory.matchKey === matchKey
            ? socketHistory.value
            : null) ??
        room?.previousRounds ??
        [];
    const roomTurnId =
        typeof room?.turnOrder?.[0] === 'string'
            ? room.turnOrder[0]
            : (room?.players?.[room?.currentTurnIndex]?.id || '');
    const turnId =
        (socketTurnId && socketTurnId.turnOrder === room?.turnOrder && socketTurnId.phaseKey === phaseKey
            ? socketTurnId.value
            : null) ?? roomTurnId;
    const roomPhase = room?.status === 'GAMEOVER' ? 'GAMEOVER' : (room?.phase ?? 'DESCRIPTION');
    const phase =
        (socketPhase &&
        socketPhase.phase === room?.phase &&
        socketPhase.status === room?.status &&
        socketPhase.round === room?.round &&
        socketPhase.matchCount === room?.matchCount
            ? socketPhase.value
            : null) ?? roomPhase;
    const roomVoteCount = room?.votes ? Object.keys(room.votes).length : 0;
    const voteCount =
        (socketVoteCount && socketVoteCount.votes === room?.votes && socketVoteCount.phaseKey === phaseKey
            ? socketVoteCount.value
            : null) ?? roomVoteCount;
    const activeVoteTarget =
        localVoteTarget && localVoteTarget.votes === room?.votes && localVoteTarget.phaseKey === phaseKey
            ? localVoteTarget.value
            : myVoteTarget;
    const glitchGuessState =
        (socketGlitchState &&
        socketGlitchState.glitchGuessState === room?.glitchGuessState &&
        socketGlitchState.matchRoundKey === matchRoundKey
            ? socketGlitchState.value
            : null) ?? room?.glitchGuessState;

    const totalVoteCount = room?.players ? room.players.filter((p) => p.isAlive && !p.isSpectator).length : 0;
    const hasVoted = Boolean((room?.votes && room.votes[myId]) || activeVoteTarget);

    const derivedGameResult =
        room?.status === 'GAMEOVER'
            ? {
                  winners: room.winners,
                  allRoles: room.players || [],
                  wordPair: room.wordPair,
                  scoreboard: room.scoreboard,
                  glitchGuess: room.glitchGuess || null,
              }
            : null;
    const localGameResultValid = Boolean(
        localGameResult &&
            (localGameResult.matchPhaseKey === matchPhaseKey ||
                (room?.status === 'GAMEOVER' && localGameResult.matchCount === (room?.matchCount ?? '')))
    );
    const gameResult = localGameResultValid ? localGameResult.value : (propGameResult ?? derivedGameResult);

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    const handleReaction = (emoji) => {
        socket.emit(SOCKET_EVENTS.SEND_REACTION, { roomId: room.id, emoji });
        setShowReactions(false);
    };

    const me = room?.players?.find((p) => p.id === myId);
    const isSpectator = Boolean(me?.isSpectator);

    // 4-second auto-collapse for Tap-to-Peek secret card (F14)
    useEffect(() => {
        if (revealMode !== 'peek') {
            return undefined;
        }
        const startedAt = Date.now();
        const interval = setInterval(() => {
            const elapsed = Date.now() - startedAt;
            const remainingPct = Math.max(0, 100 - (elapsed / PEEK_DURATION_MS) * 100);
            setPeekProgress(remainingPct);
            if (elapsed >= PEEK_DURATION_MS) {
                setRevealMode('hidden');
                setPeekProgress(0);
            }
        }, 100);
        return () => clearInterval(interval);
    }, [revealMode]);

    // Countdown timer tick (F1, F10, F5)
    const phaseDeadline = room?.phaseDeadline || null;
    useEffect(() => {
        if (!phaseDeadline) return undefined;
        const interval = setInterval(() => {
            setNowMs(Date.now());
        }, 500);
        return () => clearInterval(interval);
    }, [phaseDeadline]);

    const secondsRemaining =
        phaseDeadline && phase !== 'GAMEOVER'
            ? Math.max(0, Math.ceil((phaseDeadline - (nowMs + clockOffset)) / 1000))
            : null;

    // Auto-clear stale typing indicators after 3s
    useEffect(() => {
        const activeIds = Object.keys(typingMap);
        if (activeIds.length === 0) return undefined;
        const timer = setTimeout(() => {
            const cutoff = Date.now() - 3000;
            setTypingMap((prev) => {
                const next = {};
                let changed = false;
                for (const [id, info] of Object.entries(prev)) {
                    if (info.isTyping && info.timestamp > cutoff) {
                        next[id] = info;
                    } else {
                        changed = true;
                    }
                }
                return changed ? next : prev;
            });
        }, 1500);
        return () => clearTimeout(timer);
    }, [typingMap]);

    // Robust Turn Check: ID match OR Name match
    const turnPlayer = room?.players?.find((p) => p.id === turnId);
    const isMyTurn = Boolean(
        me?.isAlive &&
        !me?.isSpectator &&
        (turnId === myId || (me && turnPlayer && me.name === turnPlayer.name))
    );

    useEffect(() => {
        const clearElimAudioTimer = () => {
            if (elimAudioTimerRef.current) {
                clearTimeout(elimAudioTimerRef.current);
                elimAudioTimerRef.current = null;
            }
        };

        const clearElimDismissTimer = () => {
            if (elimDismissTimerRef.current) {
                clearTimeout(elimDismissTimerRef.current);
                elimDismissTimerRef.current = null;
            }
        };

        const scheduleScroll = (fn = scrollToBottom, delay = 100) => {
            const id = setTimeout(() => {
                scrollTimersRef.current.delete(id);
                fn();
            }, delay);
            scrollTimersRef.current.add(id);
        };

        const showLocalToast = (msg) => {
            setLocalToast(msg);
            if (localToastTimerRef.current) clearTimeout(localToastTimerRef.current);
            localToastTimerRef.current = setTimeout(() => {
                setLocalToast('');
                localToastTimerRef.current = null;
            }, 3500);
        };

        const onUpdateDescriptions = (descs) => {
            setSocketDescriptions({
                descriptions: roomRef.current?.descriptions,
                phaseKey: phaseKeyRef.current,
                value: descs,
            });
            scheduleScroll();
        };

        const onNextTurn = ({ currentTurn }) => {
            setSocketTurnId({
                turnOrder: roomRef.current?.turnOrder,
                phaseKey: phaseKeyRef.current,
                value: currentTurn,
            });
            scheduleScroll();
        };

        const onPhaseChange = ({ phase: newPhase }) => {
            const r = roomRef.current;
            setNowMs(Date.now());
            setSocketPhase({
                phase: r?.phase,
                status: r?.status,
                round: r?.round,
                matchCount: r?.matchCount,
                value: newPhase,
            });
            setShowReactions(false);
            if (newPhase !== 'VOTING') {
                setLocalVoteTarget({ votes: r?.votes, phaseKey: phaseKeyRef.current, value: null });
            }
            if (newPhase !== 'GLITCH_GUESS') {
                setSocketGlitchState({
                    glitchGuessState: r?.glitchGuessState,
                    matchRoundKey: matchRoundKeyRef.current,
                    value: null,
                });
            }
        };

        const onTimerSync = ({ phase: syncPhase, paused, graceDeadline }) => {
            setNowMs(Date.now());
            const r = roomRef.current;
            if (syncPhase === 'GLITCH_GUESS' && typeof paused === 'boolean') {
                setSocketGlitchState((prev) => {
                    const base =
                        (prev?.glitchGuessState === r?.glitchGuessState && prev?.matchRoundKey === matchRoundKeyRef.current
                            ? prev.value
                            : null) ??
                        r?.glitchGuessState ??
                        {};
                    return {
                        glitchGuessState: r?.glitchGuessState,
                        matchRoundKey: matchRoundKeyRef.current,
                        value: {
                            ...base,
                            paused,
                            graceDeadline: graceDeadline ?? null,
                        },
                    };
                });
            }
        };

        const onFullSync = () => {
            setNowMs(Date.now());
        };

        const onGameStarted = ({ currentTurn, phase: startedPhase }) => {
            const r = roomRef.current;
            setNowMs(Date.now());
            setSocketTurnId({ turnOrder: r?.turnOrder, phaseKey: phaseKeyRef.current, value: currentTurn });
            setSocketPhase({
                phase: r?.phase,
                status: r?.status,
                round: r?.round,
                matchCount: r?.matchCount,
                value: startedPhase,
            });
            setSocketDescriptions({ descriptions: r?.descriptions, phaseKey: phaseKeyRef.current, value: [] });
            setSocketHistory({ previousRounds: r?.previousRounds, matchKey: matchKeyRef.current, value: [] });
            setSocketVoteCount({ votes: r?.votes, phaseKey: phaseKeyRef.current, value: 0 });
            setLocalVoteTarget({ votes: r?.votes, phaseKey: phaseKeyRef.current, value: null });
            setSocketGlitchState({ glitchGuessState: r?.glitchGuessState, matchRoundKey: matchRoundKeyRef.current, value: null });
            setEliminatedInfo(null);
            setGlitchMissBanner(null);
            setLocalGameResult({
                matchPhaseKey: matchPhaseKeyRef.current,
                matchCount: r?.matchCount ?? '',
                value: null,
            });
            setRevealMode('hidden');
            setGameStartSeq((s) => s + 1);
        };

        const onUpdateVotes = ({ votes, count }) => {
            const nextCount = typeof count === 'number' ? count : Object.keys(votes || {}).length;
            setSocketVoteCount({
                votes: roomRef.current?.votes,
                phaseKey: phaseKeyRef.current,
                value: nextCount,
            });
        };

        const onVoteConfirmed = ({ targetId }) => {
            setLocalVoteTarget({
                votes: roomRef.current?.votes,
                phaseKey: phaseKeyRef.current,
                value: targetId || null,
            });
        };

        const onVotingResult = ({ result, eliminated, ballots }) => {
            setEliminatedInfo({ result, eliminated, ballots: ballots || [] });
            setLocalVoteTarget({
                votes: roomRef.current?.votes,
                phaseKey: phaseKeyRef.current,
                value: null,
            });

            clearElimAudioTimer();
            if (eliminated) {
                const role = eliminated.role;
                elimAudioTimerRef.current = setTimeout(() => {
                    elimAudioTimerRef.current = null;
                    playRoleSound(role, { muted: sfxMutedRef.current });
                }, 80);
            }

            clearElimDismissTimer();
            elimDismissTimerRef.current = setTimeout(() => {
                elimDismissTimerRef.current = null;
                setEliminatedInfo(null);
            }, 5000);
        };

        const onGlitchGuessPrompt = (payload) => {
            // Immediately dismiss/supersede any active voting_result modal (F5)
            const r = roomRef.current;
            setNowMs(Date.now());
            clearElimAudioTimer();
            clearElimDismissTimer();
            setEliminatedInfo(null);
            setSocketPhase({
                phase: r?.phase,
                status: r?.status,
                round: r?.round,
                matchCount: r?.matchCount,
                value: 'GLITCH_GUESS',
            });
            setSocketGlitchState({
                glitchGuessState: r?.glitchGuessState,
                matchRoundKey: matchRoundKeyRef.current,
                value: payload,
            });
        };

        const onGlitchGuessResult = (payload) => {
            const r = roomRef.current;
            setSocketGlitchState({
                glitchGuessState: r?.glitchGuessState,
                matchRoundKey: matchRoundKeyRef.current,
                value: null,
            });
            if (payload && !payload.correct) {
                setGlitchMissBanner(payload);
                if (glitchBannerTimerRef.current) clearTimeout(glitchBannerTimerRef.current);
                glitchBannerTimerRef.current = setTimeout(() => {
                    glitchBannerTimerRef.current = null;
                    setGlitchMissBanner(null);
                }, 4500);
            }
        };

        const onPlayerTyping = ({ playerId, playerName, isTyping }) => {
            setTypingMap((prev) => {
                if (!isTyping) {
                    const next = { ...prev };
                    delete next[playerId];
                    return next;
                }
                return {
                    ...prev,
                    [playerId]: { playerId, playerName, isTyping: true, timestamp: Date.now() },
                };
            });
            if (isTyping) scrollToBottom();
        };

        const onNewRound = ({ phase: nextPhase, currentTurn }) => {
            const r = roomRef.current;
            setNowMs(Date.now());
            setSocketPhase({
                phase: r?.phase,
                status: r?.status,
                round: r?.round,
                matchCount: r?.matchCount,
                value: nextPhase,
            });
            setSocketTurnId({ turnOrder: r?.turnOrder, phaseKey: phaseKeyRef.current, value: currentTurn });
            setSocketDescriptions({ descriptions: r?.descriptions, phaseKey: phaseKeyRef.current, value: [] });
            setLocalVoteTarget({ votes: r?.votes, phaseKey: phaseKeyRef.current, value: null });
            setEliminatedInfo(null);
        };

        const onGameOver = ({ winners, allRoles, wordPair, scoreboard, glitchGuess }) => {
            const r = roomRef.current;
            clearElimAudioTimer();
            clearElimDismissTimer();
            setEliminatedInfo(null);
            setSocketGlitchState({
                glitchGuessState: r?.glitchGuessState,
                matchRoundKey: matchRoundKeyRef.current,
                value: null,
            });
            setLocalGameResult({
                matchPhaseKey: matchPhaseKeyRef.current,
                matchCount: r?.matchCount ?? '',
                value: { winners, allRoles, wordPair, scoreboard, glitchGuess: glitchGuess || null },
            });
            setSocketPhase({
                phase: r?.phase,
                status: r?.status,
                round: r?.round,
                matchCount: r?.matchCount,
                value: 'GAMEOVER',
            });
            playWinSound(winners, { muted: sfxMutedRef.current });
        };

        const onNotification = ({ message }) => {
            if (!message) return;
            if (typeof showToastRef.current === 'function') {
                showToastRef.current(message);
            } else {
                showLocalToast(message);
            }
        };

        const onReceiveReaction = ({ emoji, id }) => {
            const reaction = { id, emoji, left: Math.random() * 80 + 10 };
            setReactions((prev) => [...prev, reaction]);
            const timerId = setTimeout(() => {
                reactionTimersRef.current.delete(timerId);
                setReactions((prev) => prev.filter((r) => r.id !== id));
            }, 2000);
            reactionTimersRef.current.add(timerId);
        };

        socket.on(SOCKET_EVENTS.UPDATE_DESCRIPTIONS, onUpdateDescriptions);
        socket.on(SOCKET_EVENTS.NEXT_TURN, onNextTurn);
        socket.on(SOCKET_EVENTS.PHASE_CHANGE, onPhaseChange);
        socket.on(SOCKET_EVENTS.TIMER_SYNC, onTimerSync);
        socket.on(SOCKET_EVENTS.FULL_SYNC, onFullSync);
        socket.on(SOCKET_EVENTS.GAME_STARTED, onGameStarted);
        socket.on(SOCKET_EVENTS.UPDATE_VOTES, onUpdateVotes);
        socket.on(SOCKET_EVENTS.VOTE_CONFIRMED, onVoteConfirmed);
        socket.on(SOCKET_EVENTS.VOTING_RESULT, onVotingResult);
        socket.on(SOCKET_EVENTS.GLITCH_GUESS_PROMPT, onGlitchGuessPrompt);
        socket.on(SOCKET_EVENTS.GLITCH_GUESS_RESULT, onGlitchGuessResult);
        socket.on(SOCKET_EVENTS.PLAYER_TYPING, onPlayerTyping);
        socket.on(SOCKET_EVENTS.NEW_ROUND, onNewRound);
        socket.on(SOCKET_EVENTS.GAME_OVER, onGameOver);
        socket.on(SOCKET_EVENTS.NOTIFICATION, onNotification);
        socket.on(SOCKET_EVENTS.RECEIVE_REACTION, onReceiveReaction);

        const reactionTimers = reactionTimersRef.current;
        const scrollTimers = scrollTimersRef.current;

        return () => {
            clearElimAudioTimer();
            clearElimDismissTimer();
            if (glitchBannerTimerRef.current) {
                clearTimeout(glitchBannerTimerRef.current);
                glitchBannerTimerRef.current = null;
            }
            if (typingStopTimerRef.current) {
                clearTimeout(typingStopTimerRef.current);
                typingStopTimerRef.current = null;
            }
            if (localToastTimerRef.current) {
                clearTimeout(localToastTimerRef.current);
                localToastTimerRef.current = null;
            }
            reactionTimers.forEach((id) => clearTimeout(id));
            reactionTimers.clear();
            scrollTimers.forEach((id) => clearTimeout(id));
            scrollTimers.clear();
            socket.off(SOCKET_EVENTS.UPDATE_DESCRIPTIONS, onUpdateDescriptions);
            socket.off(SOCKET_EVENTS.NEXT_TURN, onNextTurn);
            socket.off(SOCKET_EVENTS.PHASE_CHANGE, onPhaseChange);
            socket.off(SOCKET_EVENTS.TIMER_SYNC, onTimerSync);
            socket.off(SOCKET_EVENTS.FULL_SYNC, onFullSync);
            socket.off(SOCKET_EVENTS.GAME_STARTED, onGameStarted);
            socket.off(SOCKET_EVENTS.UPDATE_VOTES, onUpdateVotes);
            socket.off(SOCKET_EVENTS.VOTE_CONFIRMED, onVoteConfirmed);
            socket.off(SOCKET_EVENTS.VOTING_RESULT, onVotingResult);
            socket.off(SOCKET_EVENTS.GLITCH_GUESS_PROMPT, onGlitchGuessPrompt);
            socket.off(SOCKET_EVENTS.GLITCH_GUESS_RESULT, onGlitchGuessResult);
            socket.off(SOCKET_EVENTS.PLAYER_TYPING, onPlayerTyping);
            socket.off(SOCKET_EVENTS.NEW_ROUND, onNewRound);
            socket.off(SOCKET_EVENTS.GAME_OVER, onGameOver);
            socket.off(SOCKET_EVENTS.NOTIFICATION, onNotification);
            socket.off(SOCKET_EVENTS.RECEIVE_REACTION, onReceiveReaction);
        };
    }, [socket]);

    // VOICE ANNOUNCEMENT: "Round X" (respects ttsMuted)
    useEffect(() => {
        if (phase === 'DESCRIPTION' && room?.round) {
            const roundNum = room.round;
            const timer = setTimeout(() => {
                speakText(`Round ${roundNum}`, { muted: ttsMutedRef.current });
            }, 500);
            return () => clearTimeout(timer);
        }
        return undefined;
    }, [phase, room?.round, gameStartSeq]);

    const emitTypingStop = () => {
        if (typingStopTimerRef.current) {
            clearTimeout(typingStopTimerRef.current);
            typingStopTimerRef.current = null;
        }
        socket.emit(SOCKET_EVENTS.TYPING_STOP, { roomId: room.id });
    };

    const scheduleTypingPing = () => {
        socket.emit(SOCKET_EVENTS.TYPING_START, { roomId: room.id });
        if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = setTimeout(() => {
            socket.emit(SOCKET_EVENTS.TYPING_STOP, { roomId: room.id });
        }, 2000);
    };

    const submitDesc = () => {
        if (!inputDesc.trim()) return;
        emitTypingStop();
        socket.emit(SOCKET_EVENTS.SUBMIT_DESCRIPTION, { roomId: room.id, description: inputDesc });
        setInputDesc('');
    };

    const castVote = (targetId) => {
        if (phase !== 'VOTING') return;
        if (!me?.isAlive || me?.isSpectator) return;
        if (hasVoted) return;
        setLocalVoteTarget({ votes: room?.votes, phaseKey, value: targetId });
        socket.emit(SOCKET_EVENTS.SUBMIT_VOTE, { roomId: room.id, targetId });
    };

    const handleInputFocus = () => {
        scheduleTypingPing();
        const timerId = setTimeout(() => {
            scrollTimersRef.current.delete(timerId);
            inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            scrollToBottom();
        }, 300);
        scrollTimersRef.current.add(timerId);
    };

    const handleCardPointerDown = () => {
        pointerDownAtRef.current = Date.now();
        clickHandledRef.current = false;
        wasRevealedAtDownRef.current = revealMode !== 'hidden';
        if (!wasRevealedAtDownRef.current) {
            setRevealMode('hold');
        }
    };

    const handleCardPointerUp = () => {
        if (!pointerDownAtRef.current) return;
        const heldMs = Date.now() - pointerDownAtRef.current;
        pointerDownAtRef.current = 0;
        clickHandledRef.current = true;
        if (wasRevealedAtDownRef.current) {
            wasRevealedAtDownRef.current = false;
            setRevealMode('hidden');
            setPeekProgress(0);
            return;
        }
        if (heldMs < 250) {
            setPeekProgress(100);
            setRevealMode('peek');
        } else {
            setRevealMode('hidden');
            setPeekProgress(0);
        }
    };

    const handleCardPointerCancelOrLeave = () => {
        if (pointerDownAtRef.current) {
            pointerDownAtRef.current = 0;
            wasRevealedAtDownRef.current = false;
            setRevealMode('hidden');
            setPeekProgress(0);
        }
    };

    const handleCardClick = () => {
        if (clickHandledRef.current) {
            clickHandledRef.current = false;
            return;
        }
        setRevealMode((prev) => {
            if (prev === 'hidden') {
                setPeekProgress(100);
                return 'peek';
            }
            setPeekProgress(0);
            return 'hidden';
        });
    };

    if (!room || !me || (!roleInfo && !isSpectator && room.status !== 'GAMEOVER')) {
        return <div className="text-center mt-20 text-gray-400 animate-pulse">Loading game data... (v2.0)</div>;
    }

    const isCardRevealed = revealMode === 'hold' || revealMode === 'peek';
    const canSeeRole = Boolean(room.config?.showRole || roleInfo?.role === 'GLITCH');
    const allGameOverPlayers = gameResult?.allRoles || room.players || [];
    const activeGameOverPlayers = allGameOverPlayers.filter((p) => !p.isSpectator);
    const spectatorGameOverPlayers = allGameOverPlayers.filter((p) => p.isSpectator);
    const revealedWordPair = gameResult?.wordPair || room.wordPair;
    const activeTypingPlayers = Object.values(typingMap).filter((t) => t.isTyping && t.playerId !== myId);
    const readyList = room.readyToVote || [];
    const amIReady = readyList.includes(myId);
    const isGuessingGlitch = Boolean(
        glitchGuessState && (glitchGuessState.playerId === myId || glitchGuessState.playerName === me.name)
    );

    const graceDeadline = glitchGuessState?.paused ? (glitchGuessState?.graceDeadline || phaseDeadline || null) : null;
    const graceSecondsRemaining = graceDeadline
        ? Math.max(0, Math.ceil((graceDeadline - (nowMs + clockOffset)) / 1000))
        : null;

    return (
        <div className="max-w-4xl w-full flex flex-col items-center">
            {localToast && (
                <div className="fixed top-16 bg-slate-800 border border-amber-500/60 text-amber-200 px-5 py-2.5 rounded-full shadow-lg z-50 font-semibold text-xs">
                    {localToast}
                </div>
            )}
            {/* TOP BAR: ROLE REVEAL, STATUS & EXIT */}
            <div className="w-full flex flex-col md:flex-row justify-between items-center bg-card p-4 rounded-xl mb-4 border border-gray-700 gap-4">
                <div className="flex items-center gap-3 flex-wrap">
                    <div className="w-11 h-11 rounded-full bg-slate-700 flex items-center justify-center text-2xl">
                        {resolveAvatar(me.avatar)}
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <span className="text-gray-400 text-xs">YOU ARE</span>
                            <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                    isConnected ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'
                                }`}
                            >
                                {isConnected ? <Wifi size={10} /> : <WifiOff size={10} />}
                                {isConnected ? `${latency}ms` : 'OFFLINE'}
                            </span>
                        </div>
                        <div className="font-bold text-lg">{me.name}</div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                        <button
                            type="button"
                            onClick={() => confirm('Leave game?') && socket.emit(SOCKET_EVENTS.LEAVE_ROOM, { roomId: room.id })}
                            className="px-2.5 py-1 bg-red-900/50 hover:bg-red-900 text-red-200 text-xs rounded border border-red-800"
                        >
                            Leave
                        </button>
                        {me.isHost && (
                            <button
                                type="button"
                                onClick={() => confirm('End game for everyone?') && socket.emit(SOCKET_EVENTS.END_GAME, { roomId: room.id })}
                                className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white text-xs rounded font-bold"
                            >
                                END GAME
                            </button>
                        )}
                        {onToggleSfx && (
                            <button
                                type="button"
                                onClick={onToggleSfx}
                                className="px-2 py-1 bg-slate-800 text-xs rounded border border-gray-700 text-gray-300 flex items-center gap-1"
                            >
                                {sfxMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                                {sfxMuted ? 'SFX OFF' : 'SFX ON'}
                            </button>
                        )}
                        {onToggleTts && (
                            <button
                                type="button"
                                onClick={onToggleTts}
                                className="px-2 py-1 bg-slate-800 text-xs rounded border border-gray-700 text-gray-300 font-mono"
                            >
                                {ttsMuted ? 'TTS OFF' : 'TTS ON'}
                            </button>
                        )}
                    </div>
                </div>

                {/* F14 SHOULDER-SURFING AUTO-HIDE WORD CARD / F15 SPECTATOR BADGE */}
                <div className="relative">
                    {isSpectator ? (
                        <div className="bg-slate-700/80 px-5 py-2 rounded-full font-mono text-xs text-amber-300 border border-amber-500/40">
                            SPECTATING (Queued for next match)
                        </div>
                    ) : roleInfo ? (
                        <div className="flex flex-col items-center">
                            <button
                                type="button"
                                onPointerDown={handleCardPointerDown}
                                onPointerUp={handleCardPointerUp}
                                onPointerLeave={handleCardPointerCancelOrLeave}
                                onPointerCancel={handleCardPointerCancelOrLeave}
                                onClick={handleCardClick}
                                className="bg-slate-700 hover:bg-slate-600 px-6 py-2.5 rounded-full font-mono flex items-center gap-2 select-none"
                            >
                                {isCardRevealed ? (
                                    <>
                                        <Eye size={18} />
                                        <span className={clsx('font-bold', roleInfo.word ? 'text-primary' : 'text-gray-200')}>
                                            {roleInfo.word || (roleInfo.role === 'GLITCH' ? 'You are The gLiTcH' : 'UNKNOWN')}
                                            {canSeeRole && roleInfo.role
                                                ? ` (${roleInfo.role === 'GLITCH' ? 'The gLiTcH' : roleInfo.role})`
                                                : ''}
                                        </span>
                                    </>
                                ) : (
                                    <>
                                        <EyeOff size={18} /> TAP TO REVEAL
                                    </>
                                )}
                            </button>
                            {revealMode === 'peek' && (
                                <div className="w-full max-w-[200px] h-1 bg-slate-800 rounded-full overflow-hidden mt-1.5">
                                    <div
                                        className="h-full bg-primary transition-all duration-100"
                                        style={{ width: `${Math.round(peekProgress)}%` }}
                                    />
                                </div>
                            )}
                        </div>
                    ) : null}
                </div>
            </div>

            {/* TIMER BAR (Only rendered when server sent phaseDeadline — hidden when timer is Off) */}
            {secondsRemaining !== null && (
                <div className="w-full bg-slate-800/80 border border-amber-500/40 rounded-xl px-4 py-2 mb-4 flex items-center justify-between">
                    <span className="text-xs font-mono text-amber-300 flex items-center gap-1.5">
                        <Clock size={14} /> {phase} TIMER
                    </span>
                    <span className={`font-mono font-black text-base ${secondsRemaining <= 10 ? 'text-red-400 animate-pulse' : 'text-amber-300'}`}>
                        {secondsRemaining}s
                    </span>
                </div>
            )}

            {glitchMissBanner && (
                <div className="w-full bg-amber-900/40 border border-amber-600/60 text-amber-200 text-xs font-mono rounded-xl px-4 py-2 mb-4 text-center">
                    {glitchMissBanner.skipped
                        ? `${glitchMissBanner.playerName || 'The gLiTcH'} skipped the final guess${glitchMissBanner.disconnected ? ' (disconnected)' : ''}.`
                        : glitchMissBanner.timedOut
                            ? `${glitchMissBanner.playerName || 'The gLiTcH'} ran out of time${glitchMissBanner.disconnected ? ' (disconnected)' : ''}!`
                            : glitchMissBanner.disconnected
                                ? `${glitchMissBanner.playerName || 'The gLiTcH'} disconnected before guessing.`
                                : glitchMissBanner.guess && glitchMissBanner.guess.trim()
                                    ? `${glitchMissBanner.playerName || 'The gLiTcH'} guessed “${glitchMissBanner.guess}” — Miss!`
                                    : `${glitchMissBanner.playerName || 'The gLiTcH'} missed the final guess!`}
                </div>
            )}

            {/* DISCUSSION LOCK BANNER (F10) */}
            {phase === 'DISCUSSION' && (
                <div className="w-full bg-slate-800/90 border border-accent/50 rounded-2xl p-4 mb-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div>
                        <div className="text-sm font-black text-accent">Pre-Vote Discussion (Voting Locked)</div>
                        <div className="text-xs text-gray-300">
                            {readyList.length}/{totalVoteCount} players ready to vote
                        </div>
                    </div>
                    <div className="flex gap-2">
                        {me.isAlive && !isSpectator && (
                            <button
                                type="button"
                                onClick={() => socket.emit(SOCKET_EVENTS.TOGGLE_READY_VOTE, { roomId: room.id })}
                                className={`px-4 py-2 rounded-xl text-xs font-bold border ${
                                    amIReady
                                        ? 'bg-emerald-600 border-emerald-500 text-white'
                                        : 'bg-slate-700 border-gray-600 text-gray-200 hover:bg-slate-600'
                                }`}
                            >
                                {amIReady ? 'Ready ✓' : 'Ready to Vote'}
                            </button>
                        )}
                        {me.isHost && (
                            <button
                                type="button"
                                onClick={() => socket.emit(SOCKET_EVENTS.FORCE_START_VOTE, { roomId: room.id })}
                                className="px-4 py-2 rounded-xl text-xs font-bold bg-secondary hover:bg-pink-600 text-white"
                            >
                                Start Vote Now
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* MAIN GAME AREA */}
            <div className="w-full grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* LEFT: PLAYERS LIST & VOTING */}
                <div className="col-span-1 space-y-3">
                    <div className="flex justify-between items-center">
                        <h3 className="text-gray-400 text-sm uppercase font-bold tracking-wider">Players</h3>
                        {phase === 'VOTING' && (
                            <span className="text-xs font-mono bg-slate-800 px-2 py-1 rounded text-primary">
                                {voteCount}/{totalVoteCount} VOTED
                            </span>
                        )}
                    </div>
                    {room?.players?.map((p, idx) => {
                        const isPlayerTurn = turnId === p.id;
                        const canVote =
                            phase === 'VOTING' &&
                            me.isAlive &&
                            !isSpectator &&
                            p.isAlive &&
                            !p.isSpectator &&
                            p.id !== myId &&
                            !hasVoted;
                        const playerHasVoted = Boolean(room.votes && room.votes[p.id]);
                        const isMyChosenTarget = phase === 'VOTING' && activeVoteTarget === p.id;
                        const isPlayerTyping = Boolean(typingMap[p.id]?.isTyping);

                        return (
                            <div
                                key={p.id}
                                onClick={() => canVote && castVote(p.id)}
                                className={clsx(
                                    'p-3 rounded-xl flex flex-col gap-2 transition-all border',
                                    p.isSpectator
                                        ? 'bg-slate-800/40 border-slate-700 opacity-75'
                                        : p.isConnected === false && !p.isEliminated
                                            ? 'bg-slate-800/50 border-amber-700/60 opacity-75'
                                            : p.isAlive
                                                ? 'bg-card border-gray-700'
                                                : 'bg-red-900/20 border-red-900/50 opacity-60 grayscale',
                                    isPlayerTurn && phase === 'DESCRIPTION' && 'ring-2 ring-primary bg-primary/10',
                                    isMyChosenTarget && 'ring-2 ring-amber-400 border-amber-400 bg-amber-500/10',
                                    canVote && 'cursor-pointer hover:bg-red-500/20 hover:border-red-500'
                                )}
                            >
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-3">
                                        <div
                                            className={clsx(
                                                'w-10 h-10 rounded-full flex items-center justify-center text-xl',
                                                p.isSpectator
                                                    ? 'bg-slate-800'
                                                    : p.isConnected === false && !p.isEliminated
                                                        ? 'bg-slate-800'
                                                        : p.isAlive
                                                            ? 'bg-slate-700'
                                                            : 'bg-red-950 opacity-60'
                                            )}
                                        >
                                            {resolveAvatar(p.avatar, idx)}
                                        </div>
                                        <div>
                                            <div className="font-bold text-sm flex items-center gap-1.5">
                                                <span>{p.name}</span>
                                                {p.isHost && <span className="text-[10px] bg-yellow-500 text-black px-1.5 rounded font-bold">HOST</span>}
                                            </div>
                                            <div className="text-xs text-gray-500">
                                                {p.isSpectator
                                                    ? p.isConnected === false
                                                        ? 'SPECTATING (DISCONNECTED)'
                                                        : 'SPECTATING'
                                                    : p.isConnected === false && !p.isEliminated
                                                        ? 'DISCONNECTED'
                                                        : !p.isAlive
                                                            ? 'DEAD'
                                                            : isPlayerTyping
                                                                ? '✍️ typing...'
                                                                : isPlayerTurn && phase === 'DESCRIPTION'
                                                                    ? 'DESCRIBING...'
                                                                    : 'ALIVE'}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        {isMyChosenTarget && (
                                            <div className="text-[10px] bg-amber-500 text-black px-2 py-0.5 rounded font-bold">
                                                YOUR VOTE
                                            </div>
                                        )}
                                        {phase === 'VOTING' && playerHasVoted && !p.isSpectator && (
                                            <div className="text-xs bg-slate-700 text-green-400 px-2 py-1 rounded flex items-center gap-1">
                                                <CheckCircle2 size={12} /> VOTED
                                            </div>
                                        )}
                                        {canVote && <div className="text-xs bg-red-500 text-white px-2 py-1 rounded">VOTE</div>}
                                    </div>
                                </div>

                                {me.isHost && p.id !== myId && phase !== 'GAMEOVER' && (
                                    <div className="flex gap-1.5 justify-end pt-1 border-t border-gray-800">
                                        {!p.isSpectator && (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (confirm(`Transfer host to ${p.name}?`)) {
                                                        socket.emit(SOCKET_EVENTS.TRANSFER_HOST, { roomId: room.id, targetId: p.id });
                                                    }
                                                }}
                                                className="text-[10px] px-2 py-0.5 rounded bg-slate-800 hover:bg-amber-900/40 text-amber-300 border border-gray-700 flex items-center gap-1"
                                            >
                                                <Crown size={10} /> Host
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (confirm(`Kick ${p.name} from the room?`)) {
                                                    socket.emit(SOCKET_EVENTS.KICK_PLAYER, { roomId: room.id, targetId: p.id });
                                                }
                                            }}
                                            className="text-[10px] px-2 py-0.5 rounded bg-slate-800 hover:bg-red-900/40 text-red-300 border border-gray-700 flex items-center gap-1"
                                        >
                                            <UserX size={10} /> Kick
                                        </button>
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    {/* SKIP VOTE BUTTON */}
                    {phase === 'VOTING' && me.isAlive && !isSpectator && !hasVoted && (
                        <button
                            type="button"
                            onClick={() => castVote('SKIP')}
                            className="w-full bg-slate-700 hover:bg-slate-600 text-gray-300 font-bold py-3 rounded-xl border border-dashed border-gray-500 transition-colors"
                        >
                            🚫 SKIP VOTE
                        </button>
                    )}
                    {phase === 'VOTING' && !isSpectator && hasVoted && (
                        <div className="text-center p-3 bg-green-900/30 border border-green-900 rounded-xl text-green-400 font-bold text-sm">
                            ✅ VOTE SUBMITTED{activeVoteTarget === 'SKIP' ? ' (SKIP)' : ''}
                        </div>
                    )}
                </div>

                {/* MIDDLE/RIGHT: GAME FEED (History + Current) */}
                <div className="col-span-1 md:col-span-2 bg-slate-800/50 rounded-2xl border border-gray-700 p-6 flex flex-col h-[500px]">
                    <div className="border-b border-gray-700 pb-4 mb-4 flex justify-between items-center">
                        <div>
                            <h2 className="text-2xl font-bold">
                                {phase === 'DESCRIPTION'
                                    ? `Round ${room.round || 1}`
                                    : phase === 'DISCUSSION'
                                        ? 'Discussion'
                                        : phase === 'VOTING'
                                            ? 'Voting'
                                            : phase === 'GLITCH_GUESS'
                                                ? 'The gLiTcH Last Guess'
                                                : phase === 'ROUND_TRANSITION'
                                                    ? 'Next Round Starting...'
                                                    : 'Game Over'}
                            </h2>
                            <p className="text-gray-400 text-sm">
                                {phase === 'DESCRIPTION'
                                    ? 'Listen carefully.'
                                    : phase === 'DISCUSSION'
                                        ? 'Discuss clues before voting unlocks.'
                                        : phase === 'ROUND_TRANSITION'
                                            ? 'Preparing the next round...'
                                            : phase === 'GLITCH_GUESS'
                                                ? 'The gLiTcH is guessing the Pack word.'
                                                : phase === 'GAMEOVER'
                                                    ? 'Match complete.'
                                                    : 'Who is the imposter?'}
                            </p>
                        </div>
                        {me.isHost && phase !== 'GAMEOVER' && phase !== 'GLITCH_GUESS' && (
                            <button
                                type="button"
                                onClick={() => {
                                    if (confirm('Change words?')) socket.emit(SOCKET_EVENTS.RESHUFFLE_WORDS, { roomId: room.id });
                                }}
                                className="text-xs bg-slate-700 px-3 py-1 rounded text-orange-300 border border-slate-600"
                            >
                                🔄 RE-ROLL
                            </button>
                        )}
                    </div>

                    <div className="flex-1 overflow-y-auto space-y-6 pr-2 custom-scrollbar">
                        {history.map((roundDescs, rIdx) => (
                            <div key={`round-${rIdx}`} className="opacity-70">
                                <div className="flex items-center gap-2 mb-2">
                                    <div className="h-px bg-gray-700 flex-1"></div>
                                    <span className="text-xs font-bold text-gray-500 tracking-widest">ROUND {rIdx + 1}</span>
                                    <div className="h-px bg-gray-700 flex-1"></div>
                                </div>
                                <div className="space-y-2">
                                    {roundDescs.map((desc, i) => {
                                        const sender = room.players?.find((p) => p.id === desc.playerId || p.name === desc.name);
                                        return (
                                            <div key={i} className="flex gap-3">
                                                <div className="w-7 h-7 rounded-full bg-slate-700 flex items-center justify-center text-sm shrink-0 mt-1">
                                                    {resolveAvatar(sender?.avatar, i)}
                                                </div>
                                                <div className="bg-slate-800 p-2 rounded-r-lg rounded-bl-lg text-xs border border-gray-700/50">
                                                    <span className="font-bold text-gray-400 block text-[10px] mb-0.5">{desc.name}</span>
                                                    {desc.text}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}

                        {descriptions.length > 0 && (
                            <div className="space-y-4">
                                {history.length > 0 && (
                                    <div className="flex items-center gap-2 mb-2 mt-4">
                                        <div className="h-px bg-primary/30 flex-1"></div>
                                        <span className="text-xs font-bold text-primary tracking-widest">CURRENT ROUND</span>
                                        <div className="h-px bg-primary/30 flex-1"></div>
                                    </div>
                                )}
                                {descriptions.map((desc, i) => {
                                    const sender = room.players?.find((p) => p.id === desc.playerId || p.name === desc.name);
                                    return (
                                        <div key={i} className="flex gap-3 animate-in slide-in-from-left-2 duration-300">
                                            <div className="w-8 h-8 rounded-full bg-slate-700 flex items-center justify-center text-base shrink-0 mt-1">
                                                {resolveAvatar(sender?.avatar, i)}
                                            </div>
                                            <div className="bg-card p-3 rounded-r-xl rounded-bl-xl text-sm border border-gray-700">
                                                <span className="font-bold text-primary block text-xs mb-1">{desc.name}</span>
                                                {desc.text}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {activeTypingPlayers.length > 0 && (
                            <div className="bg-slate-900/60 border border-primary/30 rounded-xl px-3 py-2 text-xs text-primary animate-pulse">
                                ✍️ {activeTypingPlayers.map((t) => t.playerName || room.players?.find((p) => p.id === t.playerId)?.name || 'Player').join(', ')} is typing...
                            </div>
                        )}

                        {descriptions.length === 0 && history.length === 0 && phase === 'DESCRIPTION' && (
                            <div className="text-center text-gray-500 italic mt-10">Start describing...</div>
                        )}

                        <div ref={messagesEndRef} />
                    </div>
                </div>
            </div>

            {/* SPACER */}
            <div className="h-32 w-full"></div>

            {/* BOTTOM DOCK */}
            <div className="fixed bottom-0 left-0 w-full bg-slate-900/95 backdrop-blur border-t border-gray-700 z-40 flex flex-col pb-safe">
                {showReactions && (
                    <div className="absolute bottom-20 left-4 bg-slate-800 border border-gray-600 rounded-2xl p-3 shadow-2xl animate-in slide-in-from-bottom-2 flex gap-2 overflow-x-auto max-w-[90vw]">
                        {['😂', '🤔', '😡', '👏', '👻', '👎', '❤️', '🔥'].map((emoji) => (
                            <button
                                key={emoji}
                                type="button"
                                onClick={() => handleReaction(emoji)}
                                className="text-2xl hover:scale-125 transition-transform p-1 active:scale-95"
                            >
                                {emoji}
                            </button>
                        ))}
                    </div>
                )}

                <div className="p-3 flex items-end gap-2 w-full max-w-4xl mx-auto">
                    <button
                        type="button"
                        onClick={() => setShowReactions(!showReactions)}
                        aria-label="Toggle reactions"
                        className={clsx(
                            'p-3 rounded-xl transition-all shadow-lg active:scale-95 border',
                            showReactions ? 'bg-primary text-white border-primary' : 'bg-slate-800 text-gray-300 border-gray-600 hover:bg-slate-700'
                        )}
                    >
                        <Smile size={24} />
                    </button>

                    {phase === 'DESCRIPTION' && room.config?.verbalMode ? (
                        <div className="flex-1 flex items-center justify-between gap-2 bg-slate-800 border border-emerald-600/50 rounded-xl px-4 py-2.5">
                            <span className="text-sm text-emerald-300 font-semibold flex items-center gap-2">
                                <Mic size={16} />
                                {isMyTurn ? 'Speak your clue aloud' : `${turnPlayer?.name || 'Speaker'} is speaking aloud...`}
                            </span>
                            <div className="flex gap-2">
                                {isMyTurn && (
                                    <button
                                        type="button"
                                        onClick={() => socket.emit(SOCKET_EVENTS.ADVANCE_VERBAL_TURN, { roomId: room.id })}
                                        className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-4 py-2 rounded-lg"
                                    >
                                        Done Speaking
                                    </button>
                                )}
                                {!isMyTurn && me.isHost && (
                                    <button
                                        type="button"
                                        onClick={() => socket.emit(SOCKET_EVENTS.ADVANCE_VERBAL_TURN, { roomId: room.id })}
                                        className="bg-slate-700 hover:bg-slate-600 text-amber-300 text-xs font-bold px-3 py-2 rounded-lg"
                                    >
                                        Next Speaker
                                    </button>
                                )}
                            </div>
                        </div>
                    ) : phase === 'DESCRIPTION' && isMyTurn && me.isAlive ? (
                        <div className="flex-1 flex gap-2 animate-in fade-in">
                            <input
                                ref={inputRef}
                                type="text"
                                placeholder="Describe your word..."
                                className="flex-1 bg-slate-800 border-2 border-primary rounded-xl px-4 py-3 text-lg focus:outline-none focus:ring-2 focus:ring-accent"
                                value={inputDesc}
                                onChange={(e) => {
                                    setInputDesc(e.target.value);
                                    scheduleTypingPing();
                                }}
                                onFocus={handleInputFocus}
                                onBlur={emitTypingStop}
                                onKeyDown={(e) => e.key === 'Enter' && submitDesc()}
                                maxLength={200}
                                autoFocus
                            />
                            <button
                                type="button"
                                onClick={submitDesc}
                                aria-label="Send description"
                                className="bg-gradient-to-r from-primary to-violet-600 text-white p-3 rounded-xl font-bold shadow-lg active:scale-95"
                            >
                                <Send size={24} />
                            </button>
                        </div>
                    ) : (
                        <div className="flex-1 bg-slate-900/50 border border-gray-700 rounded-xl p-3 text-center text-gray-500 text-sm">
                            {phase === 'DESCRIPTION'
                                ? isSpectator
                                    ? 'Spectating match...'
                                    : !me.isAlive
                                        ? 'You are eliminated.'
                                        : `${turnPlayer?.name || 'Someone'} is thinking...`
                                : phase === 'DISCUSSION'
                                    ? 'Discussion in progress — voting unlocks soon...'
                                    : phase === 'ROUND_TRANSITION'
                                        ? 'Next round starting soon...'
                                        : phase === 'GLITCH_GUESS'
                                            ? 'The gLiTcH is attempting a last-chance guess...'
                                            : phase === 'GAMEOVER'
                                                ? 'Game Over'
                                                : 'Voting in progress...'}
                        </div>
                    )}
                </div>
            </div>

            {/* OVERLAY: VOTING RESULT + BALLOT REVEAL (F9) */}
            {eliminatedInfo && phase !== 'GLITCH_GUESS' && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 animate-in fade-in">
                    <div className="bg-card p-6 rounded-2xl max-w-md w-full text-center border border-gray-600 shadow-2xl space-y-4">
                        <h2 className="text-3xl font-bold text-white">
                            {eliminatedInfo.result === 'Tie'
                                ? 'TIE - NO ELIMINATION'
                                : eliminatedInfo.result === 'Skipped'
                                    ? 'VOTE SKIPPED'
                                    : 'ELIMINATED'}
                        </h2>
                        {eliminatedInfo.eliminated && (
                            <div>
                                <div className="text-5xl mb-2">💀</div>
                                <div className="text-2xl font-bold text-red-500 mb-1">{eliminatedInfo.eliminated.name}</div>
                                <div className="text-gray-400">
                                    was{' '}
                                    <span className="text-white font-bold">
                                        {eliminatedInfo.eliminated.role === 'GLITCH'
                                            ? 'The gLiTcH'
                                            : eliminatedInfo.eliminated.role === 'SIGMA'
                                                ? 'The Sigma'
                                                : 'The Pack'}
                                    </span>
                                </div>
                            </div>
                        )}
                        {Array.isArray(eliminatedInfo.ballots) && eliminatedInfo.ballots.length > 0 && (
                            <div className="bg-slate-900/80 border border-gray-700 rounded-xl p-3 text-left space-y-1 max-h-40 overflow-y-auto">
                                <div className="text-[11px] font-bold text-gray-400 uppercase mb-1">Ballot Reveal</div>
                                {eliminatedInfo.ballots.map((b) => (
                                    <div key={b.voterId} className="text-xs font-mono flex justify-between text-gray-200">
                                        <span>{b.voterName}</span>
                                        <span className="text-gray-500">➔</span>
                                        <span className="font-bold text-primary">{b.targetName}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="text-gray-500 text-sm animate-pulse">Next round starting soon...</div>
                    </div>
                </div>
            )}

            {/* OVERLAY: THE gLiTcH LAST-GUESS (F5) */}
            {phase === 'GLITCH_GUESS' && glitchGuessState && !gameResult && (
                <div className="fixed inset-0 bg-black/85 flex items-center justify-center z-50 p-4">
                    <div className="bg-slate-900 border-2 border-secondary rounded-3xl p-6 max-w-md w-full text-center space-y-4 shadow-2xl">
                        <div className="text-xs font-mono text-secondary uppercase tracking-widest">LAST CHANCE OVERRIDE</div>
                        <h2 className="text-2xl font-black text-white">
                            {isGuessingGlitch ? 'You are The gLiTcH!' : `${glitchGuessState.playerName} is The gLiTcH!`}
                        </h2>
                        {glitchGuessState.paused ? (
                            <div className="space-y-2">
                                <div className="bg-amber-950/60 border border-amber-500/50 rounded-xl px-4 py-3 text-sm text-amber-200 font-semibold">
                                    Waiting for {glitchGuessState.playerName} to reconnect...
                                    {graceSecondsRemaining !== null ? ` (${graceSecondsRemaining}s)` : ''}
                                </div>
                                <p className="text-xs text-gray-400">
                                    Guess timer is paused while The gLiTcH reconnects.
                                </p>
                            </div>
                        ) : isGuessingGlitch ? (
                            <>
                                <p className="text-sm text-gray-300">Guess the Pack word to steal the win!</p>
                                <input
                                    type="text"
                                    placeholder="Type the Pack word..."
                                    value={glitchGuessInput}
                                    onChange={(e) => setGlitchGuessInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && glitchGuessInput.trim()) {
                                            socket.emit(SOCKET_EVENTS.SUBMIT_GLITCH_GUESS, {
                                                roomId: room.id,
                                                guess: glitchGuessInput,
                                            });
                                            setGlitchGuessInput('');
                                        }
                                    }}
                                    className="w-full bg-slate-800 border border-gray-600 rounded-xl px-4 py-3 text-white text-center"
                                />
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!glitchGuessInput.trim()) return;
                                        socket.emit(SOCKET_EVENTS.SUBMIT_GLITCH_GUESS, {
                                            roomId: room.id,
                                            guess: glitchGuessInput,
                                        });
                                        setGlitchGuessInput('');
                                    }}
                                    className="w-full bg-secondary hover:bg-pink-600 text-white font-bold py-3 rounded-xl"
                                >
                                    Submit Final Guess
                                </button>
                            </>
                        ) : (
                            <p className="text-sm text-gray-300 animate-pulse">
                                The gLiTcH is guessing the Pack word...
                            </p>
                        )}

                        {me.isHost && ((room.config?.glitchGuessTimerSeconds || 0) === 0 || glitchGuessState?.paused === true) && (
                            <button
                                type="button"
                                onClick={() => socket.emit(SOCKET_EVENTS.SKIP_GLITCH_GUESS, { roomId: room.id })}
                                className="w-full bg-slate-800 hover:bg-slate-700 border border-gray-600 text-gray-200 text-xs font-bold py-2.5 rounded-xl flex items-center justify-center gap-1.5"
                            >
                                <SkipForward size={14} />{' '}
                                {glitchGuessState?.paused ? 'Skip Wait & Resume' : 'Skip Guess'}
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* OVERLAY: GAME OVER + SCOREBOARD + INSTANT REMATCH (F12) */}
            {gameResult && (
                <div className="fixed inset-0 bg-black/90 flex items-center justify-center z-50 p-4 overflow-y-auto animate-in zoom-in duration-300">
                    <div className="bg-gradient-to-br from-slate-900 to-slate-800 p-6 md:p-8 rounded-3xl max-w-2xl w-full text-center border border-gray-600 shadow-2xl space-y-5 my-auto">
                        <h1 className="text-4xl md:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-r from-yellow-400 to-orange-500">
                            {gameResult.winners === 'PACK'
                                ? 'THE PACK WINS!'
                                : gameResult.winners === 'SIGMA'
                                    ? 'THE SIGMA WINS!'
                                    : 'THE gLiTcH WINS!'}
                        </h1>
                        <p className="text-base text-gray-300 italic">
                            {gameResult.winners === 'PACK' && 'Collective Aura Intact. The Sigma has been neutralized.'}
                            {gameResult.winners === 'SIGMA' && 'TOTAL SIGMA DOMINATION'}
                            {gameResult.winners === 'GLITCH' && 'SYSTEM REBOOT. The gLiTcH just stole your aura.'}
                        </p>

                        {Array.isArray(revealedWordPair) && revealedWordPair.length >= 2 && (
                            <div className="bg-slate-900/70 border border-gray-700 rounded-xl px-4 py-2 text-xs font-mono text-gray-300 inline-block">
                                Words: <span className="text-white font-bold">{revealedWordPair[0]}</span> /{' '}
                                <span className="text-white font-bold">{revealedWordPair[1]}</span>
                            </div>
                        )}

                        {gameResult.glitchGuess && (
                            <div className="bg-secondary/15 border border-secondary/40 rounded-xl px-4 py-2 text-xs font-mono text-pink-200">
                                {gameResult.glitchGuess.playerName} guessed &ldquo;{gameResult.glitchGuess.guess}&rdquo;
                                {gameResult.glitchGuess.correct ? ' — Exact Match!' : ' — Missed'}
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-left max-h-[260px] overflow-y-auto">
                            {activeGameOverPlayers.map((p, idx) => (
                                <div key={p.id} className="bg-slate-900/50 p-3.5 rounded-xl flex justify-between items-center border border-gray-800">
                                    <span className="font-bold text-base flex items-center gap-2">
                                        <span>{resolveAvatar(p.avatar, idx)}</span>
                                        <span>{p.name}</span>
                                    </span>
                                    <div className="text-right">
                                        <div className="text-[10px] text-gray-400">ROLE</div>
                                        <div
                                            className={clsx(
                                                'font-bold text-sm',
                                                p.role === 'PACK'
                                                    ? 'text-green-400'
                                                    : p.role === 'SIGMA' || p.role === 'GLITCH'
                                                        ? 'text-red-400'
                                                        : 'text-gray-400'
                                            )}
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

                        {spectatorGameOverPlayers.length > 0 && (
                            <div className="pt-3 border-t border-gray-700/70 text-left">
                                <div className="text-xs text-gray-400 uppercase tracking-wider mb-2">Spectators</div>
                                <div className="flex flex-wrap gap-2">
                                    {spectatorGameOverPlayers.map((p) => (
                                        <span key={p.id} className="bg-slate-900/60 border border-slate-700 px-3 py-1 rounded-full text-xs text-amber-300 font-mono">
                                            {p.name} · SPECTATOR
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}

                        <ScoreboardPanel scoreboard={gameResult.scoreboard || room.scoreboard} compact />

                        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
                            {me.isHost && (
                                <button
                                    type="button"
                                    onClick={() => socket.emit(SOCKET_EVENTS.REMATCH, { roomId: room.id })}
                                    className="bg-gradient-to-r from-amber-400 to-orange-500 text-black font-black py-3 px-7 rounded-full hover:scale-105 transition-transform flex items-center justify-center gap-2"
                                >
                                    <Zap size={18} /> ⚡ INSTANT REMATCH
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => socket.emit(SOCKET_EVENTS.RETURN_TO_LOBBY, { roomId: room.id })}
                                className="bg-white text-black font-bold py-3 px-8 rounded-full hover:scale-105 transition-transform"
                            >
                                RETURN TO LOBBY
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* FLOATING REACTIONS LAYER */}
            <div className="fixed inset-0 pointer-events-none z-50 overflow-hidden">
                {reactions.map((r) => (
                    <div
                        key={r.id}
                        className="absolute bottom-20 text-4xl animate-float"
                        style={{ left: `${r.left}%` }}
                    >
                        {r.emoji}
                    </div>
                ))}
            </div>
        </div>
    );
};

export default GameRoom;
