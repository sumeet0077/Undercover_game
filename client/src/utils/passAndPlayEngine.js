import { CATEGORY_OPTIONS, getPairsForCategory, drawNextPair, sanitizeCustomWords } from './wordPacks';

export const PRESET_OPTIONS = ['CLASSIC', 'CHAOS', 'BLITZ', 'LIVING_ROOM'];

export const TIMER_CHOICES = [0, 30, 45, 60, 90];

export const DEFAULT_ROOM_CONFIG = {
    ucCount: 1,
    mrWhiteCount: 0,
    showRole: false,
    turnTimerSeconds: 0,
    voteTimerSeconds: 0,
    discussionTimerSeconds: 0,
    glitchGuessTimerSeconds: 0,
    discussionEnabled: false,
    category: 'ALL',
    customWords: [],
    customWordCount: 0,
    verbalMode: false,
    firstSpeakerNeverGlitch: true,
    glitchLastGuess: true,
    preset: 'CUSTOM',
};

export function normalizeTimerValue(raw) {
    if (raw === 0 || raw === '0' || raw === null || raw === undefined || raw === 'off' || raw === 'OFF') {
        return 0;
    }
    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(180, Math.max(15, parsed));
}

export function normalizeLobbyConfig(rawConfig = {}, playerCount = 4) {
    const safePlayerCount = Math.max(3, Number(playerCount) || 4);
    const maxImposters = Math.max(1, Math.floor((safePlayerCount - 1) / 2));

    let ucCount = Number.isFinite(Number(rawConfig.ucCount)) ? Math.max(0, Math.floor(Number(rawConfig.ucCount))) : 1;
    let mrWhiteCount = Number.isFinite(Number(rawConfig.mrWhiteCount)) ? Math.max(0, Math.floor(Number(rawConfig.mrWhiteCount))) : 0;

    if (ucCount + mrWhiteCount < 1 || ucCount + mrWhiteCount > maxImposters) {
        if (ucCount > maxImposters) ucCount = maxImposters;
        const remainingSlots = Math.max(0, maxImposters - ucCount);
        if (mrWhiteCount > remainingSlots) mrWhiteCount = remainingSlots;
        if (ucCount + mrWhiteCount < 1) {
            ucCount = 1;
            mrWhiteCount = 0;
        }
    }

    const turnTimerSeconds = normalizeTimerValue(rawConfig.turnTimerSeconds);
    const voteTimerSeconds = normalizeTimerValue(rawConfig.voteTimerSeconds);
    let discussionTimerSeconds = normalizeTimerValue(rawConfig.discussionTimerSeconds);
    const glitchGuessTimerSeconds = normalizeTimerValue(rawConfig.glitchGuessTimerSeconds);

    let discussionEnabled;
    if (rawConfig.discussionEnabled === false) {
        discussionEnabled = false;
        discussionTimerSeconds = 0;
    } else if (rawConfig.discussionEnabled === true) {
        discussionEnabled = true;
    } else {
        discussionEnabled = discussionTimerSeconds > 0;
    }

    const customWords = sanitizeCustomWords(rawConfig.customWords);
    const category = CATEGORY_OPTIONS.includes(rawConfig.category) ? rawConfig.category : 'ALL';

    return {
        ucCount,
        mrWhiteCount,
        showRole: Boolean(rawConfig.showRole),
        turnTimerSeconds,
        voteTimerSeconds,
        discussionTimerSeconds,
        glitchGuessTimerSeconds,
        discussionEnabled,
        category,
        customWords,
        customWordCount: customWords.length,
        verbalMode: Boolean(rawConfig.verbalMode),
        firstSpeakerNeverGlitch: rawConfig.firstSpeakerNeverGlitch !== false,
        glitchLastGuess: rawConfig.glitchLastGuess !== false,
        preset: rawConfig.preset || 'CUSTOM',
    };
}

export function computeSmartPresetConfig(preset, playerCount = 4, currentConfig = {}) {
    const count = Math.max(3, Number(playerCount) || 4);
    const base = normalizeLobbyConfig(currentConfig, count);

    switch (preset) {
        case 'CLASSIC':
            return normalizeLobbyConfig({
                ...base,
                preset: 'CLASSIC',
                ucCount: count >= 7 ? 2 : 1,
                mrWhiteCount: count >= 5 ? 1 : 0,
                turnTimerSeconds: 0,
                voteTimerSeconds: 0,
                discussionTimerSeconds: 0,
                glitchGuessTimerSeconds: 0,
                discussionEnabled: false,
                verbalMode: false,
                firstSpeakerNeverGlitch: true,
                glitchLastGuess: true,
            }, count);
        case 'CHAOS':
            return normalizeLobbyConfig({
                ...base,
                preset: 'CHAOS',
                ucCount: Math.max(1, Math.floor((count - 1) / 3)),
                mrWhiteCount: count >= 4 ? 1 : 0,
                turnTimerSeconds: 45,
                voteTimerSeconds: 45,
                discussionTimerSeconds: 30,
                glitchGuessTimerSeconds: 30,
                discussionEnabled: true,
                verbalMode: false,
                firstSpeakerNeverGlitch: false,
                glitchLastGuess: true,
            }, count);
        case 'BLITZ':
            return normalizeLobbyConfig({
                ...base,
                preset: 'BLITZ',
                ucCount: 1,
                mrWhiteCount: count >= 5 ? 1 : 0,
                turnTimerSeconds: 30,
                voteTimerSeconds: 30,
                discussionTimerSeconds: 0,
                glitchGuessTimerSeconds: 30,
                discussionEnabled: false,
                verbalMode: false,
                firstSpeakerNeverGlitch: true,
                glitchLastGuess: true,
            }, count);
        case 'LIVING_ROOM':
            return normalizeLobbyConfig({
                ...base,
                preset: 'LIVING_ROOM',
                ucCount: count >= 7 ? 2 : 1,
                mrWhiteCount: count >= 5 ? 1 : 0,
                turnTimerSeconds: 0,
                voteTimerSeconds: 0,
                discussionTimerSeconds: 0,
                glitchGuessTimerSeconds: 0,
                discussionEnabled: false,
                verbalMode: true,
                firstSpeakerNeverGlitch: true,
                glitchLastGuess: true,
            }, count);
        default:
            return base;
    }
}

export function checkPassAndPlayWin(players) {
    const alivePack = players.filter((p) => p.isAlive && p.role === 'PACK').length;
    const aliveSigmas = players.filter((p) => p.isAlive && p.role === 'SIGMA').length;
    const aliveGlitches = players.filter((p) => p.isAlive && p.role === 'GLITCH').length;
    const aliveImposters = aliveSigmas + aliveGlitches;

    if (aliveImposters === 0) return 'PACK';
    if (aliveImposters > alivePack || (aliveImposters === alivePack && alivePack === 1)) {
        return aliveSigmas > 0 ? 'SIGMA' : 'GLITCH';
    }
    return null;
}

export function updateScoreboardForMatch(scoreboard = [], players = [], winner) {
    const map = new Map();
    scoreboard.forEach((entry) => {
        map.set(entry.name, { ...entry });
    });

    players.forEach((p) => {
        const existing = map.get(p.name) || {
            name: p.name,
            avatar: p.avatar ?? 0,
            points: 0,
            wins: 0,
            gamesPlayed: 0,
        };
        existing.avatar = p.avatar ?? existing.avatar;
        existing.gamesPlayed += 1;

        if (winner === 'PACK' && p.role === 'PACK') {
            existing.points += p.isAlive ? 2 : 1;
            existing.wins += 1;
        } else if (winner === 'SIGMA' && (p.role === 'SIGMA' || p.role === 'GLITCH')) {
            existing.points += p.isAlive ? 2 : 1;
            existing.wins += 1;
        } else if (winner === 'GLITCH') {
            if (p.role === 'GLITCH') {
                existing.points += 3;
                existing.wins += 1;
            } else if (p.role === 'SIGMA') {
                existing.points += 1;
            }
        }
        map.set(p.name, existing);
    });

    return Array.from(map.values()).sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
}

function getAliveIdsInOrder(players, startIndex = 0) {
    const ids = [];
    for (let i = 0; i < players.length; i += 1) {
        const idx = (startIndex + i) % players.length;
        if (players[idx].isAlive) ids.push(players[idx].id);
    }
    return ids;
}

export function createPassAndPlaySession(playersInput, rawConfig = {}) {
    const cleanPlayers = playersInput.map((p, idx) => ({
        id: p.id || `pp-${idx + 1}`,
        name: (p.name || `Player ${idx + 1}`).trim() || `Player ${idx + 1}`,
        avatar: p.avatar ?? (idx % 10),
        role: null,
        word: null,
        isAlive: true,
        isEliminated: false,
    }));
    const config = normalizeLobbyConfig(rawConfig, cleanPlayers.length);
    const scoreboard = cleanPlayers.map((p) => ({
        name: p.name,
        avatar: p.avatar,
        points: 0,
        wins: 0,
        gamesPlayed: 0,
    }));

    return {
        phase: 'SETUP',
        players: cleanPlayers,
        config,
        scoreboard,
        sessionDeck: { remaining: [], total: 0, categoryKey: '' },
        matchCount: 0,
        round: 1,
        wordPair: null,
        packWord: '',
        sigmaWord: '',
        handoffIndex: 0,
        cardRevealed: false,
        turnOrder: [],
        roundStartPlayerId: null,
        descriptions: [],
        previousRounds: [],
        readyToVote: [],
        voteHandoffIndex: 0,
        voteRevealed: false,
        votes: {},
        lastVoteResult: null,
        glitchGuessState: null,
        glitchGuessResult: null,
        winners: null,
    };
}

export function startPassAndPlayMatch(state, rng = Math.random) {
    const config = normalizeLobbyConfig(state.config, state.players.length);
    const pairs = getPairsForCategory(config.category, config.customWords);
    const categoryKey = config.category === 'CUSTOM'
        ? `CUSTOM:${JSON.stringify(pairs)}`
        : `${config.category}:${pairs.length}`;
    const currentDeck = state.sessionDeck?.categoryKey === categoryKey ? state.sessionDeck : null;
    const { pair, nextDeck } = drawNextPair(pairs, currentDeck, rng);
    const swap = rng() > 0.5;
    const packWord = swap ? pair[0] : pair[1];
    const sigmaWord = swap ? pair[1] : pair[0];

    const roles = [];
    for (let i = 0; i < config.ucCount; i += 1) roles.push('SIGMA');
    for (let i = 0; i < config.mrWhiteCount; i += 1) roles.push('GLITCH');
    while (roles.length < state.players.length) roles.push('PACK');

    // Fisher-Yates shuffle
    for (let i = roles.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        [roles[i], roles[j]] = [roles[j], roles[i]];
    }

    const players = state.players.map((p, idx) => {
        const role = roles[idx];
        const word = role === 'PACK' ? packWord : role === 'SIGMA' ? sigmaWord : 'You are The gLiTcH';
        return {
            ...p,
            role,
            word,
            isAlive: true,
            isEliminated: false,
        };
    });

    const eligibleFirst = config.firstSpeakerNeverGlitch
        ? players.filter((p) => p.role !== 'GLITCH')
        : players;
    const starterPool = eligibleFirst.length > 0 ? eligibleFirst : players;
    const starter = starterPool[Math.floor(rng() * starterPool.length)];
    const startIdx = players.findIndex((p) => p.id === starter.id);
    const turnOrder = getAliveIdsInOrder(players, startIdx);

    return {
        ...state,
        config,
        players,
        sessionDeck: { ...nextDeck, categoryKey },
        matchCount: (state.matchCount || 0) + 1,
        round: 1,
        wordPair: pair,
        packWord,
        sigmaWord,
        phase: 'HANDOFF_REVEAL',
        handoffIndex: 0,
        cardRevealed: false,
        turnOrder,
        roundStartPlayerId: turnOrder[0] || null,
        descriptions: [],
        previousRounds: [],
        readyToVote: [],
        voteHandoffIndex: 0,
        voteRevealed: false,
        votes: {},
        lastVoteResult: null,
        glitchGuessState: null,
        glitchGuessResult: null,
        winners: null,
    };
}

export function revealHandoffCard(state) {
    if (state.phase !== 'HANDOFF_REVEAL') return state;
    return { ...state, cardRevealed: true };
}

export function advanceHandoffCard(state) {
    if (state.phase !== 'HANDOFF_REVEAL') return state;
    const nextIdx = state.handoffIndex + 1;
    if (nextIdx >= state.players.length) {
        return {
            ...state,
            phase: 'DESCRIPTION',
            handoffIndex: 0,
            cardRevealed: false,
        };
    }
    return {
        ...state,
        handoffIndex: nextIdx,
        cardRevealed: false,
    };
}

export function submitPassAndPlayClue(state, text) {
    if (state.phase !== 'DESCRIPTION') return state;
    const currentId = state.turnOrder[0];
    const speaker = state.players.find((p) => p.id === currentId);
    if (!speaker) return state;

    const trimmed = (text || '').trim();
    const isTimeout = trimmed === '(Timed out)';
    const isVerbal = Boolean(state.config.verbalMode) && !isTimeout;
    const cleanText = isTimeout
        ? '(Timed out)'
        : isVerbal
            ? '🎙️ Spoken aloud'
            : (trimmed || '(Timed out)');

    const nextDescriptions = [
        ...state.descriptions,
        {
            playerId: speaker.id,
            name: speaker.name,
            avatar: speaker.avatar,
            text: cleanText,
            isVerbal,
        },
    ];
    const remainingTurns = state.turnOrder.slice(1);

    if (remainingTurns.length === 0) {
        const useDiscussion = Boolean(state.config.discussionEnabled) || state.config.discussionTimerSeconds > 0;
        return {
            ...state,
            descriptions: nextDescriptions,
            turnOrder: [],
            readyToVote: [],
            phase: useDiscussion ? 'DISCUSSION' : 'HANDOFF_VOTE',
            voteHandoffIndex: 0,
            voteRevealed: false,
            votes: {},
        };
    }

    return {
        ...state,
        descriptions: nextDescriptions,
        turnOrder: remainingTurns,
    };
}

export function togglePassAndPlayReady(state, playerId) {
    if (state.phase !== 'DISCUSSION') return state;
    const aliveIds = state.players.filter((p) => p.isAlive).map((p) => p.id);
    if (!aliveIds.includes(playerId)) return state;
    const hasReady = state.readyToVote.includes(playerId);
    const nextReady = hasReady
        ? state.readyToVote.filter((id) => id !== playerId)
        : [...state.readyToVote, playerId];

    if (nextReady.length >= aliveIds.length) {
        return startPassAndPlayVoting({ ...state, readyToVote: nextReady });
    }
    return { ...state, readyToVote: nextReady };
}

export function startPassAndPlayVoting(state) {
    return {
        ...state,
        phase: 'HANDOFF_VOTE',
        voteHandoffIndex: 0,
        voteRevealed: false,
        votes: {},
    };
}

export function revealPassAndPlayVoteScreen(state) {
    if (state.phase !== 'HANDOFF_VOTE') return state;
    return { ...state, voteRevealed: true };
}

export function submitPassAndPlayVote(state, targetId) {
    if (state.phase !== 'HANDOFF_VOTE') return state;
    const alivePlayers = state.players.filter((p) => p.isAlive);
    const voter = alivePlayers[state.voteHandoffIndex];
    if (!voter) return state;

    const nextVotes = { ...state.votes, [voter.id]: targetId };
    const nextIndex = state.voteHandoffIndex + 1;

    if (nextIndex >= alivePlayers.length) {
        return resolvePassAndPlayVotes({
            ...state,
            votes: nextVotes,
            voteRevealed: false,
        });
    }

    return {
        ...state,
        votes: nextVotes,
        voteHandoffIndex: nextIndex,
        voteRevealed: false,
    };
}

export function resolvePassAndPlayVotes(state) {
    const alivePlayers = state.players.filter((p) => p.isAlive);
    const finalVotes = { ...state.votes };
    alivePlayers.forEach((p) => {
        if (!finalVotes[p.id]) finalVotes[p.id] = 'SKIP';
    });

    const ballots = Object.entries(finalVotes).map(([voterId, targetId]) => {
        const voter = state.players.find((p) => p.id === voterId);
        const target = targetId === 'SKIP' ? null : state.players.find((p) => p.id === targetId);
        return {
            voterId,
            voterName: voter?.name || 'Unknown',
            targetId,
            targetName: targetId === 'SKIP' ? 'SKIP' : (target?.name || 'Unknown'),
        };
    });

    const counts = {};
    let skipCount = 0;
    Object.values(finalVotes).forEach((t) => {
        if (t === 'SKIP') skipCount += 1;
        else counts[t] = (counts[t] || 0) + 1;
    });

    let maxVotes = 0;
    let eliminatedId = null;
    let tie = false;
    Object.entries(counts).forEach(([id, c]) => {
        if (c > maxVotes) {
            maxVotes = c;
            eliminatedId = id;
            tie = false;
        } else if (c === maxVotes) {
            tie = true;
        }
    });

    let resultType = 'Skipped';
    let eliminated = null;
    let nextPlayers = state.players;

    if (skipCount >= maxVotes && skipCount > 0) {
        resultType = 'Skipped';
    } else if (tie || maxVotes === 0) {
        resultType = maxVotes === 0 ? 'Skipped' : 'Tie';
    } else {
        const target = state.players.find((p) => p.id === eliminatedId);
        if (target) {
            resultType = 'Eliminated';
            eliminated = { id: target.id, name: target.name, role: target.role };
            nextPlayers = state.players.map((p) =>
                p.id === target.id ? { ...p, isAlive: false, isEliminated: true } : p
            );
        }
    }

    const lastVoteResult = {
        round: state.round,
        result: resultType,
        eliminated,
        ballots,
    };

    if (eliminated?.role === 'GLITCH' && state.config.glitchLastGuess !== false) {
        return {
            ...state,
            players: nextPlayers,
            votes: finalVotes,
            lastVoteResult,
            glitchGuessState: { playerId: eliminated.id, playerName: eliminated.name },
            glitchGuessResult: null,
            phase: 'GLITCH_GUESS',
        };
    }

    const winner = checkPassAndPlayWin(nextPlayers);
    if (winner) {
        return {
            ...state,
            players: nextPlayers,
            votes: finalVotes,
            lastVoteResult,
            winners: winner,
            scoreboard: updateScoreboardForMatch(state.scoreboard, nextPlayers, winner),
            phase: 'GAMEOVER',
        };
    }

    return {
        ...state,
        players: nextPlayers,
        votes: finalVotes,
        lastVoteResult,
        phase: 'VOTE_RESULT',
    };
}

export function submitPassAndPlayGlitchGuess(state, guess) {
    if (state.phase !== 'GLITCH_GUESS') return state;
    const cleanGuess = (guess || '').trim();
    const matched = Boolean(cleanGuess) && cleanGuess.toLowerCase() === state.packWord.trim().toLowerCase();

    const glitchGuessResult = {
        playerName: state.glitchGuessState?.playerName || 'The gLiTcH',
        guess: cleanGuess || '(Skipped)',
        correct: matched,
        skipped: !cleanGuess,
        ...(matched ? { packWord: state.packWord } : {}),
    };

    if (matched) {
        return {
            ...state,
            glitchGuessResult,
            glitchGuessState: null,
            winners: 'GLITCH',
            scoreboard: updateScoreboardForMatch(state.scoreboard, state.players, 'GLITCH'),
            phase: 'GAMEOVER',
        };
    }

    const winner = checkPassAndPlayWin(state.players);
    if (winner) {
        return {
            ...state,
            glitchGuessResult,
            glitchGuessState: null,
            winners: winner,
            scoreboard: updateScoreboardForMatch(state.scoreboard, state.players, winner),
            phase: 'GAMEOVER',
        };
    }

    return {
        ...state,
        glitchGuessResult,
        glitchGuessState: null,
        phase: 'VOTE_RESULT',
    };
}

export function advancePassAndPlayNextRound(state) {
    if (state.phase !== 'VOTE_RESULT') return state;
    const nextHistory = state.descriptions.length > 0
        ? [...state.previousRounds, state.descriptions]
        : state.previousRounds;

    const prevStartIdx = state.players.findIndex((p) => p.id === state.roundStartPlayerId);
    const searchStart = prevStartIdx >= 0 ? (prevStartIdx + 1) % state.players.length : 0;
    const turnOrder = getAliveIdsInOrder(state.players, searchStart);

    return {
        ...state,
        previousRounds: nextHistory,
        descriptions: [],
        votes: {},
        readyToVote: [],
        round: state.round + 1,
        turnOrder,
        roundStartPlayerId: turnOrder[0] || null,
        lastVoteResult: null,
        glitchGuessResult: null,
        phase: 'DESCRIPTION',
    };
}
