import crypto from 'node:crypto';
import { WORD_PAIRS, WORD_CATEGORIES } from './words.js';

const VALID_CATEGORIES = new Set(['ALL', 'EASY', 'MEDIUM', 'TRICKY', 'PLACES', 'CONCEPTS', 'CUSTOM']);
const VALID_PRESETS = new Set(['CUSTOM', 'CLASSIC', 'CHAOS', 'BLITZ', 'LIVING_ROOM']);
const ROOM_ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const MAX_PLAYER_NAME_LENGTH = 24;
const MAX_CUSTOM_WORD_LENGTH = 60;
const REJOIN_THROTTLE_MAX_FAILURES = 5;
const REJOIN_THROTTLE_WINDOW_MS = 15000;
const GLITCH_GRACE_MS = 30000;

export function normalizeRoomId(roomId) {
    return typeof roomId === 'string' ? roomId.trim().toUpperCase() : '';
}

class GameManager {
    constructor(io) {
        this.io = io;
        this.rooms = new Map(); // roomId -> roomState
        this.roomTimers = new Map(); // roomId -> Timeout handle
        this.roomSessionHashes = new Map(); // roomId -> Map<lowerPlayerName, sha256Hex>
        this.rejoinAttempts = new Map(); // `${roomId}:${lowerPlayerName}` -> { count, windowStart }
    }

    _hashSessionToken(token) {
        return crypto.createHash('sha256').update(token).digest('hex');
    }

    issueSessionToken(roomId, playerName) {
        const normalizedId = normalizeRoomId(roomId);
        const lowerName = typeof playerName === 'string' ? playerName.trim().toLowerCase() : '';
        if (!normalizedId || !lowerName) return null;

        const token = crypto.randomBytes(32).toString('base64url');
        const digestHex = this._hashSessionToken(token);
        let roomHashes = this.roomSessionHashes.get(normalizedId);
        if (!roomHashes) {
            roomHashes = new Map();
            this.roomSessionHashes.set(normalizedId, roomHashes);
        }
        roomHashes.set(lowerName, digestHex);
        return token;
    }

    verifySessionToken(roomId, playerName, sessionToken) {
        const normalizedId = normalizeRoomId(roomId);
        const lowerName = typeof playerName === 'string' ? playerName.trim().toLowerCase() : '';
        if (!normalizedId || !lowerName) return false;
        if (typeof sessionToken !== 'string' || sessionToken.length === 0) return false;

        const roomHashes = this.roomSessionHashes.get(normalizedId);
        if (!roomHashes) return false;
        const storedHex = roomHashes.get(lowerName);
        if (!storedHex) return false;

        const candidateHex = this._hashSessionToken(sessionToken);
        const storedBuf = Buffer.from(storedHex, 'hex');
        const candidateBuf = Buffer.from(candidateHex, 'hex');
        if (storedBuf.length === 0 || storedBuf.length !== candidateBuf.length) {
            return false;
        }
        return crypto.timingSafeEqual(storedBuf, candidateBuf);
    }

    revokeSessionToken(roomId, playerName) {
        const normalizedId = normalizeRoomId(roomId);
        const lowerName = typeof playerName === 'string' ? playerName.trim().toLowerCase() : '';
        if (!normalizedId || !lowerName) return;
        const roomHashes = this.roomSessionHashes.get(normalizedId);
        if (roomHashes) {
            roomHashes.delete(lowerName);
        }
        this.rejoinAttempts.delete(`${normalizedId}:${lowerName}`);
    }

    _clearRoomAuthState(roomId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return;
        this.roomSessionHashes.delete(normalizedId);
        const prefix = `${normalizedId}:`;
        for (const key of this.rejoinAttempts.keys()) {
            if (key.startsWith(prefix)) {
                this.rejoinAttempts.delete(key);
            }
        }
    }

    _pruneExpiredRejoinAttempts(now = Date.now()) {
        for (const [key, entry] of this.rejoinAttempts.entries()) {
            if (!entry || (now - entry.windowStart) >= REJOIN_THROTTLE_WINDOW_MS) {
                this.rejoinAttempts.delete(key);
            }
        }
    }

    _isRejoinThrottled(roomId, lowerName, now = Date.now()) {
        this._pruneExpiredRejoinAttempts(now);
        const key = `${roomId}:${lowerName}`;
        const entry = this.rejoinAttempts.get(key);
        if (!entry) return false;
        if ((now - entry.windowStart) >= REJOIN_THROTTLE_WINDOW_MS) {
            this.rejoinAttempts.delete(key);
            return false;
        }
        return entry.count >= REJOIN_THROTTLE_MAX_FAILURES;
    }

    _recordFailedRejoinAttempt(roomId, lowerName, now = Date.now()) {
        const key = `${roomId}:${lowerName}`;
        const entry = this.rejoinAttempts.get(key);
        if (!entry || (now - entry.windowStart) >= REJOIN_THROTTLE_WINDOW_MS) {
            this.rejoinAttempts.set(key, { count: 1, windowStart: now });
        } else {
            entry.count += 1;
        }
    }

    _clearFailedRejoinAttempts(roomId, lowerName) {
        this.rejoinAttempts.delete(`${roomId}:${lowerName}`);
    }

    clearRoomTimer(roomId) {
        const key = normalizeRoomId(roomId);
        if (!key) return;
        const timer = this.roomTimers.get(key);
        if (timer) {
            clearTimeout(timer);
            this.roomTimers.delete(key);
        }
        const room = this.rooms.get(key);
        if (room) {
            room.phaseDeadline = null;
            room.timerDuration = 0;
        }
    }

    normalizeTimerSeconds(value) {
        if (value === 0 || value === '0' || value === null || value === undefined || value === false) {
            return 0;
        }
        if (typeof value === 'string' && value.trim().toLowerCase() === 'off') {
            return 0;
        }
        const parsed = parseInt(value, 10);
        if (!Number.isFinite(parsed) || parsed <= 0) {
            return 0;
        }
        return Math.max(15, Math.min(180, parsed));
    }

    normalizeAvatar(rawAvatar) {
        if (typeof rawAvatar === 'number' && Number.isInteger(rawAvatar) && rawAvatar >= 0 && rawAvatar <= 9) {
            return rawAvatar;
        }
        if (typeof rawAvatar === 'string') {
            const trimmed = rawAvatar.trim();
            if (/^[0-9]$/.test(trimmed)) {
                return parseInt(trimmed, 10);
            }
            if (trimmed.length > 0) {
                return Array.from(trimmed).slice(0, 16).join('');
            }
        }
        return Math.floor(Math.random() * 10);
    }

    normalizeCustomWords(rawCustomWords) {
        if (!Array.isArray(rawCustomWords)) return [];
        const pairs = [];
        const seen = new Set();
        for (const item of rawCustomWords) {
            if (pairs.length >= 100) break;
            let w1 = '';
            let w2 = '';
            if (Array.isArray(item) && item.length >= 2) {
                w1 = Array.from(String(item[0] ?? '').trim()).slice(0, MAX_CUSTOM_WORD_LENGTH).join('').trim();
                w2 = Array.from(String(item[1] ?? '').trim()).slice(0, MAX_CUSTOM_WORD_LENGTH).join('').trim();
            } else if (item && typeof item === 'object') {
                w1 = Array.from(String(item.wordA ?? item.a ?? '').trim()).slice(0, MAX_CUSTOM_WORD_LENGTH).join('').trim();
                w2 = Array.from(String(item.wordB ?? item.b ?? '').trim()).slice(0, MAX_CUSTOM_WORD_LENGTH).join('').trim();
            }
            if (!w1 || !w2 || w1.toLowerCase() === w2.toLowerCase()) continue;
            const dedupeKey = `${w1.toLowerCase()}::${w2.toLowerCase()}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);
            pairs.push([w1, w2]);
        }
        return pairs;
    }

    normalizeConfig(rawConfig = {}, playerCount = 3) {
        const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
        let ucCount = Number.isInteger(cfg.ucCount) ? cfg.ucCount : parseInt(cfg.ucCount, 10);
        let mrWhiteCount = Number.isInteger(cfg.mrWhiteCount) ? cfg.mrWhiteCount : parseInt(cfg.mrWhiteCount, 10);

        if (!Number.isFinite(ucCount) || ucCount < 0) ucCount = 1;
        if (!Number.isFinite(mrWhiteCount) || mrWhiteCount < 0) mrWhiteCount = 0;

        const maxImposters = Math.max(1, Math.floor((Math.max(3, playerCount) - 1) / 2));
        if (ucCount + mrWhiteCount < 1 || ucCount + mrWhiteCount > maxImposters) {
            ucCount = 1;
            mrWhiteCount = 0;
        }

        const turnTimerSeconds = this.normalizeTimerSeconds(cfg.turnTimerSeconds);
        const voteTimerSeconds = this.normalizeTimerSeconds(cfg.voteTimerSeconds);
        let discussionTimerSeconds = this.normalizeTimerSeconds(cfg.discussionTimerSeconds);
        const glitchGuessTimerSeconds = this.normalizeTimerSeconds(cfg.glitchGuessTimerSeconds);

        let discussionEnabled;
        if (cfg.discussionEnabled === false) {
            discussionEnabled = false;
            discussionTimerSeconds = 0;
        } else if (cfg.discussionEnabled === true) {
            discussionEnabled = true;
        } else {
            discussionEnabled = discussionTimerSeconds > 0;
        }

        const rawCategory = typeof cfg.category === 'string' ? cfg.category.trim().toUpperCase() : 'ALL';
        const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'ALL';

        const customWords = this.normalizeCustomWords(cfg.customWords);

        const rawPreset = typeof cfg.preset === 'string' ? cfg.preset.trim().toUpperCase() : 'CUSTOM';
        const preset = VALID_PRESETS.has(rawPreset) ? rawPreset : 'CUSTOM';

        return {
            ucCount,
            mrWhiteCount,
            showRole: Boolean(cfg.showRole),
            turnTimerSeconds,
            voteTimerSeconds,
            discussionTimerSeconds,
            glitchGuessTimerSeconds,
            discussionEnabled,
            category,
            customWords,
            customWordCount: customWords.length,
            verbalMode: Boolean(cfg.verbalMode),
            firstSpeakerNeverGlitch: cfg.firstSpeakerNeverGlitch === undefined ? true : Boolean(cfg.firstSpeakerNeverGlitch),
            glitchLastGuess: cfg.glitchLastGuess === undefined ? true : Boolean(cfg.glitchLastGuess),
            preset
        };
    }

    getRedactedVotes(room) {
        if (!room || !room.votes) return {};
        if (room.status === 'GAMEOVER') {
            return { ...room.votes };
        }
        const redacted = {};
        for (const voterId of Object.keys(room.votes)) {
            redacted[voterId] = 'VOTED';
        }
        return redacted;
    }

    getPlayerSecretInfo(room, player) {
        if (!room || !player || player.isSpectator) return null;
        const showRole = Boolean(room.config?.showRole);
        if (player.role === 'GLITCH') {
            return {
                role: 'GLITCH',
                word: 'You are The gLiTcH',
                showRole
            };
        }
        return {
            role: showRole ? player.role : null,
            word: player.word,
            showRole
        };
    }

    sanitizePlayer(player, room) {
        const isGameOver = room?.status === 'GAMEOVER';
        const sanitized = {
            ...player,
            role: isGameOver ? player.role : null,
            word: isGameOver ? player.word : null
        };
        delete sanitized.sessionToken;
        delete sanitized.sessionTokenHash;
        return sanitized;
    }

    sanitizeRoom(room) {
        if (!room) return null;

        const isGameOver = room.status === 'GAMEOVER';
        const isPlaying = room.status === 'PLAYING';

        const sanitizedPlayers = (room.players || []).map(p => this.sanitizePlayer(p, room));

        const rawConfig = room.config || {};
        const customWords = Array.isArray(rawConfig.customWords) ? rawConfig.customWords : [];
        const sanitizedConfig = {
            ...rawConfig,
            customWords: isPlaying ? [] : customWords.map(pair => [...pair]),
            customWordCount: customWords.length
        };

        let sanitizedVotes;
        if (isPlaying && room.phase === 'VOTING') {
            sanitizedVotes = this.getRedactedVotes(room);
        } else if (isPlaying) {
            sanitizedVotes = {};
        } else {
            sanitizedVotes = { ...(room.votes || {}) };
        }

        let sanitizedGlitchGuessState = null;
        if (room.glitchGuessState) {
            sanitizedGlitchGuessState = {
                playerId: room.glitchGuessState.playerId,
                playerName: room.glitchGuessState.playerName,
                paused: Boolean(room.glitchGuessState.paused),
                graceDeadline: room.glitchGuessState.graceDeadline ?? null
            };
        }

        const sanitized = {
            ...room,
            players: sanitizedPlayers,
            config: sanitizedConfig,
            votes: sanitizedVotes,
            readyToVote: [...(room.readyToVote || [])],
            wordPair: isGameOver && Array.isArray(room.wordPair) ? [...room.wordPair] : null,
            descriptions: (room.descriptions || []).map(d => ({ ...d })),
            previousRounds: (room.previousRounds || []).map(r => r.map(d => ({ ...d }))),
            turnOrder: [...(room.turnOrder || [])],
            scoreboard: (room.scoreboard || []).map(s => ({ ...s })),
            deckStatus: room.deckStatus ? { ...room.deckStatus } : null,
            glitchGuess: isGameOver && room.glitchGuess ? { ...room.glitchGuess } : null
        };

        delete sanitized.packWord;
        delete sanitized.sigmaWord;
        delete sanitized.sessionDeck;
        delete sanitized.kickedNames;
        delete sanitized.sessionToken;
        delete sanitized.sessionTokenHash;
        sanitized.glitchGuessState = sanitizedGlitchGuessState;

        return sanitized;
    }

    _syncCurrentTurnIndex(room) {
        if (!room) return;
        if (!Array.isArray(room.turnOrder) || room.turnOrder.length === 0) {
            room.currentTurnIndex = 0;
            return;
        }
        const idx = room.players.findIndex(p => p.id === room.turnOrder[0]);
        room.currentTurnIndex = idx >= 0 ? idx : 0;
    }

    getAlivePlayerIds(room, startIndex = 0) {
        const ids = [];
        const len = room.players.length;
        if (len === 0) return ids;
        const normalizedStart = ((startIndex % len) + len) % len;
        for (let i = 0; i < len; i++) {
            const idx = (normalizedStart + i) % len;
            const p = room.players[idx];
            if (p.isAlive && !p.isSpectator && !p.isKicked && p.isConnected !== false) {
                ids.push(p.id);
            }
        }
        return ids;
    }

    getAlivePlayersIndices(room, startIndex = 0) {
        const indices = [];
        const len = room.players.length;
        if (len === 0) return indices;
        const normalizedStart = ((startIndex % len) + len) % len;
        for (let i = 0; i < len; i++) {
            const idx = (normalizedStart + i) % len;
            const p = room.players[idx];
            if (p.isAlive && !p.isSpectator && !p.isKicked && p.isConnected !== false) {
                indices.push(idx);
            }
        }
        return indices;
    }

    _pickNewHost(room) {
        const candidate =
            room.players.find(p => p.isAlive && !p.isSpectator && p.isConnected !== false) ||
            room.players.find(p => !p.isSpectator && p.isConnected !== false) ||
            room.players.find(p => p.isConnected !== false) ||
            room.players[0];
        if (candidate) {
            room.players.forEach(p => { p.isHost = false; });
            candidate.isHost = true;
        }
    }

    _getPoolAndDeckKey(config) {
        const cat = config?.category || 'ALL';
        if (cat === 'CUSTOM') {
            const pool = Array.isArray(config.customWords) ? config.customWords : [];
            return { pool, key: `CUSTOM:${JSON.stringify(pool)}` };
        }
        if (cat !== 'ALL' && WORD_CATEGORIES[cat]) {
            return { pool: WORD_CATEGORIES[cat], key: cat };
        }
        return { pool: WORD_PAIRS, key: 'ALL' };
    }

    _shuffleArray(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    }

    _drawNextWordPair(room) {
        const { pool, key } = this._getPoolAndDeckKey(room.config);
        if (!pool || pool.length === 0) {
            return { error: 'Custom word pack must contain at least 1 valid word pair' };
        }

        if (
            !room.sessionDeck ||
            room.sessionDeck.key !== key ||
            !Array.isArray(room.sessionDeck.remaining) ||
            room.sessionDeck.remaining.length === 0
        ) {
            const lastIdx = room.sessionDeck?.key === key ? room.sessionDeck.lastPairIndex : null;
            const indices = this._shuffleArray(Array.from({ length: pool.length }, (_, i) => i));
            if (pool.length > 1 && lastIdx !== null && indices[indices.length - 1] === lastIdx) {
                [indices[0], indices[indices.length - 1]] = [indices[indices.length - 1], indices[0]];
            }
            room.sessionDeck = {
                key,
                total: pool.length,
                remaining: indices,
                lastPairIndex: lastIdx
            };
        }

        const idx = room.sessionDeck.remaining.pop();
        room.sessionDeck.lastPairIndex = idx;
        room.deckStatus = {
            remaining: room.sessionDeck.remaining.length,
            total: room.sessionDeck.total
        };

        return { pair: [...pool[idx]] };
    }

    _schedulePhaseTimer(room, seconds, onTimeout) {
        this.clearRoomTimer(room.id);
        const dur = this.normalizeTimerSeconds(seconds);
        if (dur <= 0) {
            room.phaseDeadline = null;
            room.timerDuration = 0;
            return false;
        }
        const now = Date.now();
        room.phaseDeadline = now + dur * 1000;
        room.timerDuration = dur;

        const normalizedId = room.id;
        const timer = setTimeout(() => {
            this.roomTimers.delete(normalizedId);
            const liveRoom = this.rooms.get(normalizedId);
            if (!liveRoom) return;
            liveRoom.phaseDeadline = null;
            liveRoom.timerDuration = 0;
            onTimeout(liveRoom);
        }, dur * 1000);
        if (typeof timer.unref === 'function') {
            timer.unref();
        }
        this.roomTimers.set(normalizedId, timer);

        this.io.to(normalizedId).emit('timer_sync', {
            phase: room.phase,
            phaseDeadline: room.phaseDeadline,
            timerDuration: room.timerDuration,
            serverNow: now
        });

        return true;
    }

    _startTurnTimer(room) {
        const seconds = room.config?.turnTimerSeconds || 0;
        const expectedTurnId = room.turnOrder?.[0];
        const expectedRound = room.round;
        this._schedulePhaseTimer(room, seconds, (liveRoom) => {
            if (
                liveRoom.status !== 'PLAYING' ||
                liveRoom.phase !== 'DESCRIPTION' ||
                liveRoom.round !== expectedRound ||
                liveRoom.turnOrder?.[0] !== expectedTurnId
            ) {
                return;
            }
            this.submitDescription(liveRoom.id, expectedTurnId, '(Timed out)');
        });
    }

    _enterDiscussionPhase(room) {
        room.phase = 'DISCUSSION';
        room.readyToVote = [];
        room.votes = {};
        this._syncCurrentTurnIndex(room);

        this._schedulePhaseTimer(room, room.config?.discussionTimerSeconds || 0, (liveRoom) => {
            if (liveRoom.status !== 'PLAYING' || liveRoom.phase !== 'DISCUSSION') return;
            this._enterVotingPhase(liveRoom.id);
        });

        this.io.to(room.id).emit('phase_change', {
            phase: 'DISCUSSION',
            phaseDeadline: room.phaseDeadline,
            timerDuration: room.timerDuration
        });
        this.io.to(room.id).emit('room_update', this.sanitizeRoom(room));
        this.io.to(room.id).emit('full_sync', {
            room: this.sanitizeRoom(room),
            timestamp: Date.now()
        });
    }

    _enterVotingPhase(roomId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return;
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING') return;

        room.phase = 'VOTING';
        room.votes = {};
        room.readyToVote = [];
        this._syncCurrentTurnIndex(room);

        const expectedRound = room.round;
        this._schedulePhaseTimer(room, room.config?.voteTimerSeconds || 0, (liveRoom) => {
            if (liveRoom.status !== 'PLAYING' || liveRoom.phase !== 'VOTING' || liveRoom.round !== expectedRound) {
                return;
            }
            const alivePlayers = liveRoom.players.filter(p => p.isAlive && !p.isSpectator);
            for (const p of alivePlayers) {
                if (!liveRoom.votes[p.id]) {
                    liveRoom.votes[p.id] = 'SKIP';
                }
            }
            this.io.to(liveRoom.id).emit('update_votes', {
                count: Object.keys(liveRoom.votes).length,
                total: alivePlayers.length,
                votes: this.getRedactedVotes(liveRoom)
            });
            this.resolveVoting(liveRoom.id);
        });

        this.io.to(room.id).emit('phase_change', {
            phase: 'VOTING',
            phaseDeadline: room.phaseDeadline,
            timerDuration: room.timerDuration
        });
        this.io.to(room.id).emit('room_update', this.sanitizeRoom(room));
        this.io.to(room.id).emit('full_sync', {
            room: this.sanitizeRoom(room),
            timestamp: Date.now()
        });
    }

    _updateScoreboardOnWin(room, winner) {
        if (!Array.isArray(room.scoreboard)) {
            room.scoreboard = [];
        }
        const byName = new Map(room.scoreboard.map(entry => [entry.name, entry]));

        for (const p of room.players) {
            if (p.isSpectator || p.isKicked) continue;

            let entry = byName.get(p.name);
            if (!entry) {
                entry = {
                    name: p.name,
                    avatar: p.avatar,
                    points: 0,
                    wins: 0,
                    gamesPlayed: 0
                };
                room.scoreboard.push(entry);
                byName.set(p.name, entry);
            } else {
                entry.avatar = p.avatar;
            }

            entry.gamesPlayed += 1;

            if (winner === 'PACK') {
                if (p.role === 'PACK') {
                    entry.points += p.isAlive ? 2 : 1;
                    entry.wins += 1;
                }
            } else if (winner === 'SIGMA') {
                if (p.role === 'SIGMA' || p.role === 'GLITCH') {
                    entry.points += p.isAlive ? 2 : 1;
                    entry.wins += 1;
                }
            } else if (winner === 'GLITCH') {
                if (p.role === 'GLITCH') {
                    entry.points += 3;
                    entry.wins += 1;
                } else if (p.role === 'SIGMA') {
                    entry.points += 1;
                }
            }
        }

        room.scoreboard.sort((a, b) => (b.points - a.points) || (b.wins - a.wins) || a.name.localeCompare(b.name));
    }

    _endGameWithWinner(room, winner, extra = null) {
        this.clearRoomTimer(room.id);
        room.status = 'GAMEOVER';
        room.phase = 'GAMEOVER';
        room.winners = winner;
        room.glitchGuessState = null;
        room.glitchGuess = extra?.glitchGuess || null;

        this._updateScoreboardOnWin(room, winner);

        const sanitized = this.sanitizeRoom(room);
        const allRoles = room.players.map(p => {
            const copy = { ...p };
            delete copy.sessionToken;
            delete copy.sessionTokenHash;
            return copy;
        });
        this.io.to(room.id).emit('game_over', {
            winners: winner,
            allRoles,
            wordPair: room.wordPair,
            scoreboard: room.scoreboard,
            ...(extra || {})
        });
        this.io.to(room.id).emit('room_update', sanitized);
        this.io.to(room.id).emit('full_sync', {
            room: sanitized,
            timestamp: Date.now()
        });
    }

    _scheduleNextRoundTransition(room) {
        if (room.descriptions.length > 0) {
            room.previousRounds.push([...room.descriptions]);
        }

        room.phase = 'ROUND_TRANSITION';
        room.descriptions = [];
        room.votes = {};
        room.readyToVote = [];
        room.round++;

        const prevStartIdx = room.players.findIndex(p => p.id === room.roundStartPlayerId);
        const nextSearchStartIdx = prevStartIdx >= 0
            ? (prevStartIdx + 1) % room.players.length
            : 0;
        room.turnOrder = this.getAlivePlayerIds(room, nextSearchStartIdx);
        room.roundStartPlayerId = room.turnOrder[0] || null;
        this._syncCurrentTurnIndex(room);

        this.clearRoomTimer(room.id);
        const normalizedId = room.id;
        const timer = setTimeout(() => {
            this.roomTimers.delete(normalizedId);
            const liveRoom = this.rooms.get(normalizedId);
            if (!liveRoom || liveRoom.status !== 'PLAYING' || liveRoom.phase !== 'ROUND_TRANSITION') {
                return;
            }
            liveRoom.phase = 'DESCRIPTION';
            this._syncCurrentTurnIndex(liveRoom);
            this._startTurnTimer(liveRoom);
            this.io.to(normalizedId).emit('full_sync', {
                room: this.sanitizeRoom(liveRoom),
                timestamp: Date.now()
            });
            this.io.to(normalizedId).emit('new_round', {
                phase: 'DESCRIPTION',
                currentTurn: liveRoom.turnOrder[0] || null,
                round: liveRoom.round,
                phaseDeadline: liveRoom.phaseDeadline,
                timerDuration: liveRoom.timerDuration
            });
        }, 5000);
        if (typeof timer.unref === 'function') {
            timer.unref();
        }
        this.roomTimers.set(normalizedId, timer);

        const sanitized = this.sanitizeRoom(room);
        this.io.to(normalizedId).emit('room_update', sanitized);
        this.io.to(normalizedId).emit('full_sync', {
            room: sanitized,
            timestamp: Date.now()
        });
    }

    _resetRoomToLobby(room) {
        this.clearRoomTimer(room.id);
        room.status = 'LOBBY';
        room.phase = null;
        room.currentTurnIndex = 0;
        room.roundStartPlayerId = null;
        room.descriptions = [];
        room.votes = {};
        room.readyToVote = [];
        room.lastVoteBallots = null;
        room.glitchGuessState = null;
        room.glitchGuess = null;
        room.wordPair = null;
        room.packWord = undefined;
        room.sigmaWord = undefined;
        room.round = 1;
        room.winners = null;
        room.skippedCount = 0;
        room.previousRounds = [];
        room.turnOrder = [];

        room.players.forEach(p => {
            p.inLobby = false;
            p.role = null;
            p.word = null;
            p.isAlive = true;
            p.isEliminated = false;
            p.isSpectator = false;
        });
    }

    createRoom(hostName, socketId, avatar = undefined) {
        let roomId;
        do {
            roomId = '';
            for (let i = 0; i < 6; i++) {
                roomId += ROOM_ID_CHARS[Math.floor(Math.random() * ROOM_ID_CHARS.length)];
            }
        } while (this.rooms.has(roomId));
        const cleanHostName = typeof hostName === 'string'
            ? Array.from(hostName.trim()).slice(0, MAX_PLAYER_NAME_LENGTH).join('')
            : '';
        const player = {
            id: socketId,
            name: cleanHostName,
            isHost: true,
            role: null,
            word: null,
            isAlive: true,
            isEliminated: false,
            isSpectator: false,
            isKicked: false,
            isConnected: true,
            inLobby: false,
            avatar: this.normalizeAvatar(avatar)
        };

        const roomState = {
            id: roomId,
            players: [player],
            status: 'LOBBY',
            phase: null,
            currentTurnIndex: 0,
            roundStartPlayerId: null,
            turnOrder: [],
            descriptions: [],
            votes: {},
            readyToVote: [],
            lastVoteBallots: null,
            glitchGuessState: null,
            glitchGuess: null,
            phaseDeadline: null,
            timerDuration: 0,
            aiPlayers: [],
            wordPair: null,
            deckStatus: null,
            round: 1,
            matchCount: 0,
            winners: null,
            skippedCount: 0,
            previousRounds: [],
            scoreboard: [],
            kickedNames: new Set(),
            config: this.normalizeConfig({}, 1)
        };

        this.rooms.set(roomId, roomState);
        return roomId;
    }

    joinRoom(roomId, playerName, socketId, avatar = undefined) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };
        const cleanName = typeof playerName === 'string' ? playerName.trim() : '';
        if (!cleanName) return { error: "Player name is required" };
        if (Array.from(cleanName).length > MAX_PLAYER_NAME_LENGTH) {
            return { error: "Player name must be 24 characters or fewer" };
        }
        const lowerName = cleanName.toLowerCase();
        if (room.kickedNames?.has(lowerName)) {
            return { error: "You were removed from this room" };
        }
        if (room.players.find(p => p.name.toLowerCase() === lowerName)) {
            return { error: "Name taken" };
        }

        const isSpectator = room.status === 'PLAYING';
        const player = {
            id: socketId,
            name: cleanName,
            isHost: false,
            role: null,
            word: null,
            isAlive: !isSpectator,
            isEliminated: false,
            isSpectator,
            isKicked: false,
            isConnected: true,
            inLobby: !isSpectator,
            avatar: this.normalizeAvatar(avatar)
        };

        room.players.push(player);
        const sessionToken = this.issueSessionToken(normalizedId, cleanName);
        return { room, player, isSpectator, sessionToken };
    }

    updateConfig(roomId, callerId, rawConfig) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const caller = room.players.find(p => p.id === callerId);
        if (!caller || !caller.isHost) return { error: "Only host can update config" };
        if (room.status !== 'LOBBY') return { error: "Config can only be updated in lobby" };

        const activeCount = room.players.filter(p => !p.isSpectator).length;
        room.config = this.normalizeConfig(rawConfig, activeCount);

        const sanitized = this.sanitizeRoom(room);
        this.io.to(normalizedId).emit('room_update', sanitized);
        return { room: sanitized };
    }

    updateAvatar(roomId, playerId, rawAvatar) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const player = room.players.find(p => p.id === playerId);
        if (!player) return { error: "Player not found" };

        player.avatar = this.normalizeAvatar(rawAvatar);
        const sbEntry = (room.scoreboard || []).find(s => s.name === player.name);
        if (sbEntry) {
            sbEntry.avatar = player.avatar;
        }

        const sanitized = this.sanitizeRoom(room);
        this.io.to(normalizedId).emit('room_update', sanitized);
        return { avatar: player.avatar };
    }

    rejoinGame(roomId, playerName, newSocketId, sessionToken) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const cleanName = typeof playerName === 'string' ? playerName.trim() : '';
        if (!cleanName) return { error: "Player not found in this room" };
        const lowerName = cleanName.toLowerCase();

        if (this._isRejoinThrottled(normalizedId, lowerName)) {
            return { error: "Too many rejoin attempts. Please wait." };
        }

        if (!this.verifySessionToken(normalizedId, cleanName, sessionToken)) {
            this._recordFailedRejoinAttempt(normalizedId, lowerName);
            return { error: "Invalid session token" };
        }

        if (room.kickedNames?.has(lowerName)) {
            return { error: "You were removed from this room" };
        }

        const player = room.players.find(p => p.name.toLowerCase() === lowerName);
        if (!player) return { error: "Player not found in this room" };
        if (player.isKicked) return { error: "You were removed from this room" };

        this._clearFailedRejoinAttempts(normalizedId, lowerName);

        const oldId = player.id;
        player.id = newSocketId;
        player.isConnected = true;

        if (!player.isEliminated && !player.isSpectator) {
            player.isAlive = true;
        }

        if (Array.isArray(room.descriptions)) {
            room.descriptions.forEach(d => {
                if (d.playerId === oldId) {
                    d.playerId = newSocketId;
                }
            });
        }

        if (Array.isArray(room.previousRounds)) {
            room.previousRounds.forEach(roundList => {
                if (Array.isArray(roundList)) {
                    roundList.forEach(d => {
                        if (d.playerId === oldId) {
                            d.playerId = newSocketId;
                        }
                    });
                }
            });
        }

        if (Array.isArray(room.turnOrder)) {
            room.turnOrder = room.turnOrder.map(id => (id === oldId ? newSocketId : id));
        } else {
            room.turnOrder = [];
        }

        if (room.status === 'PLAYING' && !player.isEliminated && !player.isSpectator && !player.isKicked) {
            if (room.phase === 'DESCRIPTION') {
                const alreadySpoken = Array.isArray(room.descriptions) && room.descriptions.some(d => d.playerId === newSocketId);
                if (!alreadySpoken && !room.turnOrder.includes(newSocketId)) {
                    room.turnOrder.push(newSocketId);
                }
            } else if (room.phase === 'ROUND_TRANSITION') {
                if (!room.turnOrder.includes(newSocketId)) {
                    room.turnOrder.push(newSocketId);
                }
            }
        }

        if (room.roundStartPlayerId === oldId) {
            room.roundStartPlayerId = newSocketId;
        }

        if (Array.isArray(room.readyToVote)) {
            room.readyToVote = room.readyToVote.map(id => (id === oldId ? newSocketId : id));
        }

        if (room.votes) {
            const newVotes = {};
            for (const [voterId, targetId] of Object.entries(room.votes)) {
                const newVoterId = (voterId === oldId) ? newSocketId : voterId;
                const newTargetId = (targetId === oldId) ? newSocketId : targetId;
                newVotes[newVoterId] = newTargetId;
            }
            room.votes = newVotes;
        }

        if (room.lastVoteBallots) {
            if (room.lastVoteBallots.eliminated && room.lastVoteBallots.eliminated.id === oldId) {
                room.lastVoteBallots.eliminated.id = newSocketId;
            }
            if (Array.isArray(room.lastVoteBallots.ballots)) {
                room.lastVoteBallots.ballots.forEach(b => {
                    if (b.voterId === oldId) b.voterId = newSocketId;
                    if (b.targetId === oldId) b.targetId = newSocketId;
                });
            }
        }

        let glitchGuessResumed = false;
        if (room.status === 'PLAYING' && room.phase === 'GLITCH_GUESS' && room.glitchGuessState?.playerId === oldId) {
            const wasPaused = Boolean(room.glitchGuessState.paused);
            const pausedRemainingMs = room.glitchGuessState.pausedRemainingMs;
            if (wasPaused) {
                this.clearRoomTimer(normalizedId);
                room.glitchGuessState = {
                    playerId: newSocketId,
                    playerName: player.name,
                    paused: false,
                    graceDeadline: null
                };
                glitchGuessResumed = true;
                if (pausedRemainingMs && pausedRemainingMs > 0) {
                    const now = Date.now();
                    room.phaseDeadline = now + pausedRemainingMs;
                    room.timerDuration = Math.max(1, Math.ceil(pausedRemainingMs / 1000));
                    const timer = setTimeout(() => {
                        this.roomTimers.delete(normalizedId);
                        const liveRoom = this.rooms.get(normalizedId);
                        if (!liveRoom || liveRoom.status !== 'PLAYING' || liveRoom.phase !== 'GLITCH_GUESS') {
                            return;
                        }
                        liveRoom.phaseDeadline = null;
                        liveRoom.timerDuration = 0;
                        this.io.to(liveRoom.id).emit('glitch_guess_result', {
                            playerId: newSocketId,
                            playerName: player.name,
                            guess: null,
                            correct: false,
                            timedOut: true
                        });
                        this._resolveGlitchGuessMiss(liveRoom.id);
                    }, pausedRemainingMs);
                    if (typeof timer.unref === 'function') {
                        timer.unref();
                    }
                    this.roomTimers.set(normalizedId, timer);
                } else {
                    room.phaseDeadline = null;
                    room.timerDuration = 0;
                }
            } else {
                room.glitchGuessState.playerId = newSocketId;
            }
        } else if (room.glitchGuessState && room.glitchGuessState.playerId === oldId) {
            room.glitchGuessState.playerId = newSocketId;
        }

        this._syncCurrentTurnIndex(room);

        return { room, player, oldSocketId: oldId, glitchGuessResumed };
    }

    startGame(roomId, config, callerId = null) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        if (room.status !== 'LOBBY') {
            return { error: "Game already in progress" };
        }

        if (callerId) {
            const caller = room.players.find(p => p.id === callerId);
            if (!caller || !caller.isHost) {
                return { error: "Only host can start the game" };
            }
        }

        const activePlayers = room.players.filter(p => !p.isSpectator && p.isConnected !== false);
        if (activePlayers.length < 3) return { error: "Need at least 3 players" };

        const normalizedConfig = this.normalizeConfig(config || room.config, activePlayers.length);
        if (normalizedConfig.category === 'CUSTOM' && normalizedConfig.customWords.length < 1) {
            return { error: "Custom word pack must contain at least 1 valid word pair" };
        }

        const prevConfig = room.config;
        const prevSessionDeck = room.sessionDeck;
        const prevDeckStatus = room.deckStatus;
        room.config = normalizedConfig;
        const drawResult = this._drawNextWordPair(room);
        if (drawResult.error) {
            room.config = prevConfig;
            room.sessionDeck = prevSessionDeck;
            room.deckStatus = prevDeckStatus;
            return { error: drawResult.error };
        }

        const disconnectedPlayers = room.players.filter(p => p.isConnected === false);
        disconnectedPlayers.forEach(p => this.revokeSessionToken(normalizedId, p.name));
        room.players = room.players.filter(p => p.isConnected !== false);
        if (room.players.length > 0 && !room.players.some(p => p.isHost)) {
            this._pickNewHost(room);
        }

        return this._startMatchInternal(room, normalizedConfig, drawResult.pair);
    }

    _startMatchInternal(room, normalizedConfig, pair) {
        const normalizedId = room.id;
        this.clearRoomTimer(normalizedId);
        room.config = normalizedConfig;

        const activePlayers = room.players.filter(p => !p.isSpectator && p.isConnected !== false);
        const undercoverCount = normalizedConfig.ucCount;
        const mrWhiteCount = normalizedConfig.mrWhiteCount;

        const roles = [];
        for (let i = 0; i < undercoverCount; i++) roles.push('SIGMA');
        for (let i = 0; i < mrWhiteCount; i++) roles.push('GLITCH');
        while (roles.length < activePlayers.length) roles.push('PACK');

        this._shuffleArray(roles);

        const swap = Math.random() > 0.5;
        const packWord = swap ? pair[0] : pair[1];
        const sigmaWord = swap ? pair[1] : pair[0];

        activePlayers.forEach((p, index) => {
            p.role = roles[index];
            p.isAlive = true;
            p.isEliminated = false;
            p.isConnected = p.isConnected !== false;
            if (p.role === 'PACK') p.word = packWord;
            else if (p.role === 'SIGMA') p.word = sigmaWord;
            else p.word = "You are The gLiTcH";
            p.inLobby = false;
        });

        const startCandidates = normalizedConfig.firstSpeakerNeverGlitch
            ? activePlayers.filter(p => p.role !== 'GLITCH')
            : activePlayers;
        const startPool = startCandidates.length > 0 ? startCandidates : activePlayers;
        const startPlayer = startPool[Math.floor(Math.random() * startPool.length)];
        const startPlayerIndex = room.players.findIndex(p => p.id === startPlayer.id);

        room.status = 'PLAYING';
        room.phase = 'DESCRIPTION';
        room.wordPair = pair;
        room.packWord = packWord;
        room.sigmaWord = sigmaWord;
        room.descriptions = [];
        room.votes = {};
        room.readyToVote = [];
        room.lastVoteBallots = null;
        room.glitchGuessState = null;
        room.glitchGuess = null;
        room.round = 1;
        room.matchCount = (room.matchCount || 0) + 1;
        room.winners = null;
        room.skippedCount = 0;
        room.previousRounds = [];
        room.turnOrder = this.getAlivePlayerIds(room, startPlayerIndex);
        room.roundStartPlayerId = room.turnOrder[0] || null;
        this._syncCurrentTurnIndex(room);

        this._startTurnTimer(room);

        const sanitizedRoom = this.sanitizeRoom(room);
        this.io.to(normalizedId).emit('game_started', {
            status: room.status,
            phase: room.phase,
            currentTurn: room.turnOrder[0],
            phaseDeadline: room.phaseDeadline,
            timerDuration: room.timerDuration
        });
        this.io.to(normalizedId).emit('full_sync', {
            room: sanitizedRoom,
            timestamp: Date.now()
        });

        activePlayers.forEach(p => {
            const secretInfo = this.getPlayerSecretInfo(room, p);
            if (secretInfo) {
                this.io.to(p.id).emit('your_info', secretInfo);
            }
        });

        this.io.to(normalizedId).emit('room_update', sanitizedRoom);

        return room;
    }

    rerollWords(roomId, hostId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const host = room.players.find(p => p.id === hostId);
        if (!host || !host.isHost) return { error: "Only host can reshuffle" };

        if (room.status !== 'PLAYING') return { error: "Game not in progress" };
        if (room.phase === 'GLITCH_GUESS') return { error: "Cannot reshuffle during Glitch guess" };

        const activePlayers = room.players.filter(p => !p.isSpectator && !p.isKicked && p.isConnected !== false);
        if (activePlayers.length === 0) return { error: "No active players to reroll" };

        const drawResult = this._drawNextWordPair(room);
        if (drawResult.error) return { error: drawResult.error };
        const pair = drawResult.pair;

        this.clearRoomTimer(normalizedId);

        const swap = Math.random() > 0.5;
        const packWord = swap ? pair[0] : pair[1];
        const sigmaWord = swap ? pair[1] : pair[0];

        activePlayers.forEach(p => {
            if (p.role === 'PACK') p.word = packWord;
            else if (p.role === 'SIGMA') p.word = sigmaWord;
            else if (p.role === 'GLITCH') p.word = "You are The gLiTcH";

            p.isAlive = true;
            p.isEliminated = false;
        });

        room.players.forEach(p => {
            if (!p.isSpectator && !p.isKicked && p.isConnected === false && !p.isEliminated) {
                if (p.role === 'PACK') p.word = packWord;
                else if (p.role === 'SIGMA') p.word = sigmaWord;
                else if (p.role === 'GLITCH') p.word = "You are The gLiTcH";
            }
        });

        room.wordPair = pair;
        room.packWord = packWord;
        room.sigmaWord = sigmaWord;
        room.descriptions = [];
        room.votes = {};
        room.readyToVote = [];
        room.lastVoteBallots = null;
        room.glitchGuessState = null;
        room.glitchGuess = null;
        room.phase = 'DESCRIPTION';
        room.round = 1;
        room.previousRounds = [];
        room.skippedCount = 0;

        const startCandidates = room.config?.firstSpeakerNeverGlitch
            ? activePlayers.filter(p => p.role !== 'GLITCH')
            : activePlayers;
        const startPool = startCandidates.length > 0 ? startCandidates : activePlayers;
        const startPlayer = startPool[Math.floor(Math.random() * startPool.length)];
        const startPlayerIndex = room.players.findIndex(p => p.id === startPlayer.id);
        room.turnOrder = this.getAlivePlayerIds(room, startPlayerIndex);
        room.roundStartPlayerId = room.turnOrder[0] || null;
        this._syncCurrentTurnIndex(room);

        this._startTurnTimer(room);

        activePlayers.forEach(p => {
            const secretInfo = this.getPlayerSecretInfo(room, p);
            if (secretInfo) {
                this.io.to(p.id).emit('your_info', secretInfo);
            }
        });

        this.io.to(normalizedId).emit('full_sync', {
            room: this.sanitizeRoom(room),
            timestamp: Date.now()
        });

        this.io.to(normalizedId).emit('game_started', {
            status: room.status,
            phase: room.phase,
            currentTurn: room.turnOrder[0],
            phaseDeadline: room.phaseDeadline,
            timerDuration: room.timerDuration
        });

        this.io.to(normalizedId).emit('notification', { message: "🔄 Host re-rolled! New words, new game!" });

        return { success: true };
    }

    _recordClueAndAdvanceTurn(room, speaker, clueEntry) {
        this.clearRoomTimer(room.id);

        room.descriptions.push(clueEntry);
        room.turnOrder.shift();

        if (room.turnOrder.length === 0) {
            const useDiscussion = Boolean(room.config?.discussionEnabled) || (room.config?.discussionTimerSeconds > 0);
            if (useDiscussion) {
                this._enterDiscussionPhase(room);
            } else {
                this._enterVotingPhase(room.id);
            }
        } else {
            this._syncCurrentTurnIndex(room);
            this._startTurnTimer(room);
            this.io.to(room.id).emit('next_turn', {
                currentTurn: room.turnOrder[0],
                phaseDeadline: room.phaseDeadline,
                timerDuration: room.timerDuration
            });
            this.io.to(room.id).emit('full_sync', {
                room: this.sanitizeRoom(room),
                timestamp: Date.now()
            });
        }

        this.io.to(room.id).emit('update_descriptions', room.descriptions);
    }

    submitDescription(roomId, playerId, description) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return;
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'DESCRIPTION') return;

        const currentPlayerId = room.turnOrder[0];
        if (!currentPlayerId) return;

        const currentPlayer = room.players.find(p => p.id === currentPlayerId);
        const sender = room.players.find(p => p.id === playerId);
        if (!currentPlayer || !sender || !sender.isAlive || sender.isSpectator) return;

        if (currentPlayer.id !== playerId && currentPlayer.name !== sender.name) {
            return { error: "Not your turn" };
        }

        const safeDescription = typeof description === 'string' ? description.trim().slice(0, 200) : '';

        this._recordClueAndAdvanceTurn(room, currentPlayer, {
            playerId,
            name: currentPlayer.name,
            text: safeDescription,
            isVerbal: false
        });
    }

    advanceVerbalTurn(roomId, callerId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'DESCRIPTION') {
            return { error: "Not in description phase" };
        }
        if (!room.config?.verbalMode) {
            return { error: "Verbal mode is not enabled" };
        }

        const currentPlayerId = room.turnOrder[0];
        if (!currentPlayerId) return { error: "No active speaker" };

        const caller = room.players.find(p => p.id === callerId);
        if (!caller || (!caller.isHost && caller.id !== currentPlayerId)) {
            return { error: "Not authorized to advance turn" };
        }

        const currentPlayer = room.players.find(p => p.id === currentPlayerId);
        if (!currentPlayer) return { error: "Speaker not found" };

        this._recordClueAndAdvanceTurn(room, currentPlayer, {
            playerId: currentPlayer.id,
            name: currentPlayer.name,
            text: '🎙️ Spoken aloud',
            isVerbal: true
        });
        return { success: true };
    }

    toggleReadyVote(roomId, playerId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'DISCUSSION') {
            return { error: "Not in discussion phase" };
        }

        const player = room.players.find(p => p.id === playerId);
        if (!player || !player.isAlive || player.isSpectator) {
            return { error: "Only alive players can mark ready" };
        }

        if (!Array.isArray(room.readyToVote)) room.readyToVote = [];
        const existingIdx = room.readyToVote.indexOf(playerId);
        if (existingIdx >= 0) {
            room.readyToVote.splice(existingIdx, 1);
        } else {
            room.readyToVote.push(playerId);
        }

        const alivePlayers = room.players.filter(p => p.isAlive && !p.isSpectator);
        const aliveIds = new Set(alivePlayers.map(p => p.id));
        room.readyToVote = room.readyToVote.filter(id => aliveIds.has(id));

        if (alivePlayers.length > 0 && alivePlayers.every(p => room.readyToVote.includes(p.id))) {
            this._enterVotingPhase(normalizedId);
        } else {
            const sanitized = this.sanitizeRoom(room);
            this.io.to(normalizedId).emit('room_update', sanitized);
            this.io.to(normalizedId).emit('full_sync', {
                room: sanitized,
                timestamp: Date.now()
            });
        }

        return { readyToVote: [...room.readyToVote] };
    }

    forceStartVote(roomId, hostId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'DISCUSSION') {
            return { error: "Not in discussion phase" };
        }

        const host = room.players.find(p => p.id === hostId);
        if (!host || !host.isHost) {
            return { error: "Only host can force start vote" };
        }

        this._enterVotingPhase(normalizedId);
        return { success: true };
    }

    submitVote(roomId, voterId, targetId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return;
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'VOTING') return;

        const voter = room.players.find(p => p.id === voterId);
        if (!voter || !voter.isAlive || voter.isEliminated || voter.isSpectator) return;

        if (room.votes[voterId]) return;

        if (targetId === voterId) {
            return { error: "You cannot vote for yourself" };
        }

        if (targetId !== 'SKIP') {
            const target = room.players.find(p => p.id === targetId && p.isAlive && !p.isSpectator);
            if (!target) return;
        }

        room.votes[voterId] = targetId;

        const aliveCount = room.players.filter(p => p.isAlive && !p.isSpectator).length;
        const votesCast = Object.keys(room.votes).length;

        this.io.to(normalizedId).emit('update_votes', {
            count: votesCast,
            total: aliveCount,
            votes: this.getRedactedVotes(room)
        });
        this.io.to(normalizedId).emit('full_sync', {
            room: this.sanitizeRoom(room),
            timestamp: Date.now()
        });
        this.io.to(voterId).emit('vote_confirmed', { targetId });

        if (votesCast >= aliveCount) {
            this.resolveVoting(normalizedId);
        }
    }

    resolveVoting(roomId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return;
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'VOTING') return;

        this.clearRoomTimer(normalizedId);

        const ballots = Object.entries(room.votes || {}).map(([voterId, targetId]) => {
            const voter = room.players.find(p => p.id === voterId);
            const target = targetId === 'SKIP' ? null : room.players.find(p => p.id === targetId);
            return {
                voterId,
                voterName: voter ? voter.name : 'Unknown',
                targetId,
                targetName: targetId === 'SKIP' ? 'SKIP' : (target ? target.name : 'Unknown')
            };
        });

        const voteCounts = {};
        let skipCount = 0;

        Object.values(room.votes).forEach(targetId => {
            if (targetId === 'SKIP') {
                skipCount++;
            } else {
                voteCounts[targetId] = (voteCounts[targetId] || 0) + 1;
            }
        });

        let maxVotes = 0;
        let eliminatedId = null;
        let tie = false;

        Object.entries(voteCounts).forEach(([id, count]) => {
            if (count > maxVotes) {
                maxVotes = count;
                eliminatedId = id;
                tie = false;
            } else if (count === maxVotes) {
                tie = true;
            }
        });

        let eliminatedPlayer = null;
        let resultLabel = 'Skipped';

        if ((skipCount >= maxVotes && skipCount > 0) || (maxVotes === 0 && skipCount === 0)) {
            resultLabel = 'Skipped';
            room.lastVoteBallots = { round: room.round, result: resultLabel, eliminated: null, ballots };
            this.io.to(normalizedId).emit('voting_result', {
                result: resultLabel,
                eliminated: null,
                ballots,
                round: room.round
            });
        } else if (tie) {
            resultLabel = 'Tie';
            room.lastVoteBallots = { round: room.round, result: resultLabel, eliminated: null, ballots };
            this.io.to(normalizedId).emit('voting_result', {
                result: resultLabel,
                eliminated: null,
                ballots,
                round: room.round
            });
        } else {
            eliminatedPlayer = room.players.find(p => p.id === eliminatedId);

            if (!eliminatedPlayer) {
                console.error(`CRITICAL: Eliminated player not found! ID: ${eliminatedId}. Skipping elimination.`);
                resultLabel = 'Skipped';
                room.lastVoteBallots = { round: room.round, result: resultLabel, eliminated: null, ballots };
                this.io.to(normalizedId).emit('voting_result', {
                    result: resultLabel,
                    eliminated: null,
                    ballots,
                    round: room.round
                });
            } else {
                eliminatedPlayer.isAlive = false;
                eliminatedPlayer.isEliminated = true;
                resultLabel = 'Eliminated';
                const eliminatedSummary = {
                    id: eliminatedPlayer.id,
                    name: eliminatedPlayer.name,
                    role: eliminatedPlayer.role
                };
                room.lastVoteBallots = {
                    round: room.round,
                    result: resultLabel,
                    eliminated: eliminatedSummary,
                    ballots
                };
                this.io.to(normalizedId).emit('voting_result', {
                    result: resultLabel,
                    eliminated: eliminatedSummary,
                    ballots,
                    round: room.round
                });
                this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
            }
        }

        // Feature 5: The gLiTcH Last-Guess Mechanic
        if (
            eliminatedPlayer &&
            eliminatedPlayer.role === 'GLITCH' &&
            room.config?.glitchLastGuess !== false
        ) {
            room.phase = 'GLITCH_GUESS';
            room.glitchGuessState = {
                playerId: eliminatedPlayer.id,
                playerName: eliminatedPlayer.name
            };
            this._schedulePhaseTimer(room, room.config?.glitchGuessTimerSeconds || 0, (liveRoom) => {
                if (liveRoom.status !== 'PLAYING' || liveRoom.phase !== 'GLITCH_GUESS') return;
                this.io.to(liveRoom.id).emit('glitch_guess_result', {
                    playerId: liveRoom.glitchGuessState?.playerId,
                    playerName: liveRoom.glitchGuessState?.playerName,
                    guess: null,
                    correct: false,
                    timedOut: true
                });
                this._resolveGlitchGuessMiss(liveRoom.id);
            });

            this.io.to(normalizedId).emit('phase_change', {
                phase: 'GLITCH_GUESS',
                phaseDeadline: room.phaseDeadline,
                timerDuration: room.timerDuration
            });
            this.io.to(normalizedId).emit('glitch_guess_prompt', {
                playerId: eliminatedPlayer.id,
                playerName: eliminatedPlayer.name,
                phaseDeadline: room.phaseDeadline,
                timerDuration: room.timerDuration
            });
            const sanitized = this.sanitizeRoom(room);
            this.io.to(normalizedId).emit('room_update', sanitized);
            this.io.to(normalizedId).emit('full_sync', {
                room: sanitized,
                timestamp: Date.now()
            });
            return;
        }

        const winner = this.checkWinCondition(room);
        if (winner) {
            this._endGameWithWinner(room, winner);
        } else {
            this._scheduleNextRoundTransition(room);
        }
    }

    _resolveGlitchGuessMiss(roomId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return;
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING') return;
        room.glitchGuessState = null;

        const winner = this.checkWinCondition(room);
        if (winner) {
            this._endGameWithWinner(room, winner);
        } else {
            this._scheduleNextRoundTransition(room);
        }
    }

    submitGlitchGuess(roomId, playerId, guess) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'GLITCH_GUESS') {
            return { error: "Not in Glitch guess phase" };
        }
        if (!room.glitchGuessState || room.glitchGuessState.playerId !== playerId) {
            return { error: "Only the eliminated Glitch can guess" };
        }

        const cleanedGuess = typeof guess === 'string' ? guess.trim() : '';
        if (!cleanedGuess) {
            return { error: "Enter a word guess" };
        }

        this.clearRoomTimer(normalizedId);

        const isCorrect = Boolean(room.packWord) && cleanedGuess.toLowerCase() === room.packWord.trim().toLowerCase();
        const playerName = room.glitchGuessState.playerName;

        this.io.to(normalizedId).emit('glitch_guess_result', {
            playerId,
            playerName,
            guess: cleanedGuess,
            correct: isCorrect
        });

        if (isCorrect) {
            this._endGameWithWinner(room, 'GLITCH', {
                glitchGuess: {
                    playerId,
                    playerName,
                    guess: cleanedGuess,
                    correct: true
                }
            });
        } else {
            this._resolveGlitchGuessMiss(normalizedId);
        }

        return { correct: isCorrect };
    }

    skipGlitchGuess(roomId, hostId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room || room.status !== 'PLAYING' || room.phase !== 'GLITCH_GUESS') {
            return { error: "Not in Glitch guess phase" };
        }

        const host = room.players.find(p => p.id === hostId);
        if (!host || !host.isHost) {
            return { error: "Only host can skip Glitch guess" };
        }

        const wasPaused = Boolean(room.glitchGuessState?.paused);
        this.clearRoomTimer(normalizedId);

        this.io.to(normalizedId).emit('glitch_guess_result', {
            playerId: room.glitchGuessState?.playerId,
            playerName: room.glitchGuessState?.playerName,
            guess: null,
            correct: false,
            skipped: true,
            ...(wasPaused ? { disconnected: true } : {})
        });

        this._resolveGlitchGuessMiss(normalizedId);
        return { success: true };
    }

    checkWinCondition(room) {
        const alivePack = room.players.filter(p => p.isAlive && !p.isSpectator && p.role === 'PACK').length;
        const aliveSigmas = room.players.filter(p => p.isAlive && !p.isSpectator && p.role === 'SIGMA').length;
        const aliveGlitches = room.players.filter(p => p.isAlive && !p.isSpectator && p.role === 'GLITCH').length;
        const aliveImposters = aliveSigmas + aliveGlitches;

        if (aliveImposters === 0) {
            return 'PACK';
        }
        if (aliveImposters > alivePack || (aliveImposters === alivePack && alivePack === 1)) {
            if (aliveSigmas > 0) return 'SIGMA';
            return 'GLITCH';
        }

        return null;
    }

    returnToLobby(roomId, playerId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };
        if (room.status !== 'GAMEOVER') return { error: "Game is not over" };

        const player = room.players.find(p => p.id === playerId);
        if (!player) return { error: "Player not found" };
        player.inLobby = true;

        const connectedPlayers = room.players.filter(p => p.isConnected !== false);
        const allInLobby = connectedPlayers.length > 0 && connectedPlayers.every(p => p.inLobby);

        if (allInLobby) {
            const disconnectedPlayers = room.players.filter(p => p.isConnected === false);
            disconnectedPlayers.forEach(p => this.revokeSessionToken(normalizedId, p.name));
            room.players = connectedPlayers;
            if (room.players.length > 0 && !room.players.some(p => p.isHost)) {
                this._pickNewHost(room);
            }
            this._resetRoomToLobby(room);
        }

        this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
        return { success: true };
    }

    rematch(roomId, hostId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const host = room.players.find(p => p.id === hostId);
        if (!host || !host.isHost) return { error: "Only host can start rematch" };
        if (room.status !== 'GAMEOVER') return { error: "Rematch only available after game over" };

        const connectedPlayers = room.players.filter(p => p.isConnected !== false);
        if (connectedPlayers.length < 3) {
            return { error: "Need at least 3 connected players for rematch" };
        }

        const normalizedConfig = this.normalizeConfig(room.config, connectedPlayers.length);
        if (normalizedConfig.category === 'CUSTOM' && normalizedConfig.customWords.length < 1) {
            return { error: "Custom word pack must contain at least 1 valid word pair" };
        }

        const prevConfig = room.config;
        const prevSessionDeck = room.sessionDeck;
        const prevDeckStatus = room.deckStatus;
        room.config = normalizedConfig;
        const drawResult = this._drawNextWordPair(room);
        if (drawResult.error) {
            room.config = prevConfig;
            room.sessionDeck = prevSessionDeck;
            room.deckStatus = prevDeckStatus;
            return { error: drawResult.error };
        }

        const disconnectedPlayers = room.players.filter(p => p.isConnected === false);
        disconnectedPlayers.forEach(p => this.revokeSessionToken(normalizedId, p.name));
        room.players = connectedPlayers;
        if (room.players.length > 0 && !room.players.some(p => p.isHost)) {
            this._pickNewHost(room);
        }

        room.players.forEach(p => {
            p.isSpectator = false;
            p.isAlive = true;
            p.isEliminated = false;
            p.inLobby = false;
            p.role = null;
            p.word = null;
        });

        return this._startMatchInternal(room, normalizedConfig, drawResult.pair);
    }

    kickPlayer(roomId, hostId, targetId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const host = room.players.find(p => p.id === hostId);
        if (!host || !host.isHost) return { error: "Only host can kick players" };
        if (targetId === hostId) return { error: "Host cannot kick themselves" };

        const target = room.players.find(p => p.id === targetId);
        if (!target) return { error: "Player not found" };

        if (!room.kickedNames) room.kickedNames = new Set();
        room.kickedNames.add(target.name.toLowerCase());
        this.revokeSessionToken(normalizedId, target.name);

        target.isKicked = true;
        const reason = "You were removed from the room by the host.";
        this.io.to(target.id).emit('kicked_from_room', {
            roomId: normalizedId,
            reason,
            message: reason
        });
        this.io.to(normalizedId).emit('player_kicked', {
            playerId: target.id,
            playerName: target.name
        });

        const removalResult = this._handleActivePlayerRemoval(normalizedId, target, { isLeave: false, isKick: true });
        return {
            success: true,
            kickedSocketId: target.id,
            roomId: normalizedId,
            ...removalResult
        };
    }

    transferHost(roomId, hostId, targetId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const host = room.players.find(p => p.id === hostId);
        if (!host || !host.isHost) return { error: "Only host can transfer host" };
        if (targetId === hostId) return { error: "You are already the host" };

        const target = room.players.find(p => p.id === targetId);
        if (!target) return { error: "Player not found" };
        if (target.isConnected === false) return { error: "Cannot transfer host to disconnected player" };

        host.isHost = false;
        target.isHost = true;

        this.io.to(normalizedId).emit('notification', { message: `👑 ${target.name} is now the host.` });
        const sanitized = this.sanitizeRoom(room);
        this.io.to(normalizedId).emit('room_update', sanitized);
        this.io.to(normalizedId).emit('full_sync', {
            room: sanitized,
            timestamp: Date.now()
        });

        return { success: true };
    }

    _handleActivePlayerRemoval(roomId, player, { isLeave = false, isKick = false } = {}) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room or player not found" };
        const room = this.rooms.get(normalizedId);
        if (!room || !player) return { error: "Room or player not found" };

        const playerIndex = room.players.findIndex(p => p.id === player.id);
        if (playerIndex === -1) return { error: "Player not found" };

        if (room.status === 'LOBBY') {
            if (!isLeave && !isKick) {
                player.isConnected = false;
                if (room.players.every(p => p.isConnected === false)) {
                    this.clearRoomTimer(normalizedId);
                    this._clearRoomAuthState(normalizedId);
                    this.rooms.delete(normalizedId);
                    return { left: false, roomEmpty: true };
                }
                if (player.isHost) {
                    this._pickNewHost(room);
                }
                this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
                return { left: false, keptForReconnect: true };
            }

            room.players.splice(playerIndex, 1);

            if (room.players.length === 0) {
                this.clearRoomTimer(normalizedId);
                this._clearRoomAuthState(normalizedId);
                this.rooms.delete(normalizedId);
                return { left: true, roomEmpty: true };
            }

            if (player.isHost) {
                this._pickNewHost(room);
            }

            this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
            return { left: true };
        }

        if (room.status === 'GAMEOVER') {
            if (!isLeave && !isKick) {
                player.isConnected = false;
                if (room.players.every(p => p.isConnected === false)) {
                    this.clearRoomTimer(normalizedId);
                    this._clearRoomAuthState(normalizedId);
                    this.rooms.delete(normalizedId);
                    return { left: false, roomEmpty: true };
                }
                if (player.isHost) {
                    this._pickNewHost(room);
                }
                const connectedPlayers = room.players.filter(p => p.isConnected !== false);
                if (connectedPlayers.length > 0 && connectedPlayers.every(p => p.inLobby)) {
                    room.players.filter(p => p.isConnected === false).forEach(p => this.revokeSessionToken(normalizedId, p.name));
                    room.players = connectedPlayers;
                    if (!room.players.some(p => p.isHost)) {
                        this._pickNewHost(room);
                    }
                    this._resetRoomToLobby(room);
                }
                this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
                return { left: false, keptForReconnect: true };
            }

            room.players.splice(playerIndex, 1);

            if (room.players.length === 0) {
                this.clearRoomTimer(normalizedId);
                this._clearRoomAuthState(normalizedId);
                this.rooms.delete(normalizedId);
                return { left: true, roomEmpty: true };
            }

            if (player.isHost) {
                this._pickNewHost(room);
            }

            const connectedPlayers = room.players.filter(p => p.isConnected !== false);
            if (connectedPlayers.length > 0 && connectedPlayers.every(p => p.inLobby)) {
                room.players.filter(p => p.isConnected === false).forEach(p => this.revokeSessionToken(normalizedId, p.name));
                room.players = connectedPlayers;
                if (!room.players.some(p => p.isHost)) {
                    this._pickNewHost(room);
                }
                this._resetRoomToLobby(room);
            }

            this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
            return { left: true };
        }

        // room.status === 'PLAYING'
        if (player.isSpectator) {
            if (!isLeave && !isKick) {
                player.isConnected = false;
                const sanitized = this.sanitizeRoom(room);
                this.io.to(normalizedId).emit('room_update', sanitized);
                this.io.to(normalizedId).emit('full_sync', {
                    room: sanitized,
                    timestamp: Date.now()
                });
                return { left: false, keptForReconnect: true };
            }
            room.players.splice(playerIndex, 1);
            this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
            return { left: true };
        }

        player.isAlive = false;
        player.isConnected = false;
        if (isLeave || isKick) {
            player.isEliminated = true;
        }
        if (isKick) {
            player.isKicked = true;
        }

        if (player.isHost) {
            player.isHost = false;
            this._pickNewHost(room);
        }

        if (!isKick) {
            this.io.to(normalizedId).emit('player_disconnected', player.name);
        }

        const wasTheirTurn = Array.isArray(room.turnOrder) && room.turnOrder[0] === player.id;
        if (Array.isArray(room.turnOrder)) {
            room.turnOrder = room.turnOrder.filter(id => id !== player.id);
        }
        this._syncCurrentTurnIndex(room);

        if (room.phase === 'GLITCH_GUESS') {
            if (room.glitchGuessState?.playerId === player.id) {
                if (isLeave || isKick) {
                    this.clearRoomTimer(normalizedId);
                    this.io.to(normalizedId).emit('glitch_guess_result', {
                        playerId: player.id,
                        playerName: player.name,
                        guess: null,
                        correct: false,
                        ...(isKick ? { kicked: true } : {}),
                        disconnected: true
                    });
                    this._resolveGlitchGuessMiss(normalizedId);
                    return { left: true };
                }

                const pausedTimerDuration = room.timerDuration || 0;
                const pausedRemainingMs = (pausedTimerDuration > 0 && room.phaseDeadline)
                    ? Math.max(1000, room.phaseDeadline - Date.now())
                    : null;
                this.clearRoomTimer(normalizedId);
                const graceDeadline = Date.now() + GLITCH_GRACE_MS;
                room.glitchGuessState = {
                    playerId: player.id,
                    playerName: player.name,
                    paused: true,
                    graceDeadline,
                    pausedRemainingMs,
                    pausedTimerDuration
                };
                room.phaseDeadline = graceDeadline;
                room.timerDuration = 30;

                const timer = setTimeout(() => {
                    this.roomTimers.delete(normalizedId);
                    const liveRoom = this.rooms.get(normalizedId);
                    if (
                        !liveRoom ||
                        liveRoom.status !== 'PLAYING' ||
                        liveRoom.phase !== 'GLITCH_GUESS' ||
                        !liveRoom.glitchGuessState?.paused
                    ) {
                        return;
                    }
                    liveRoom.phaseDeadline = null;
                    liveRoom.timerDuration = 0;
                    this.io.to(liveRoom.id).emit('glitch_guess_result', {
                        playerId: liveRoom.glitchGuessState.playerId,
                        playerName: liveRoom.glitchGuessState.playerName,
                        guess: null,
                        correct: false,
                        timedOut: true,
                        disconnected: true
                    });
                    this._resolveGlitchGuessMiss(liveRoom.id);
                }, GLITCH_GRACE_MS);
                if (typeof timer.unref === 'function') {
                    timer.unref();
                }
                this.roomTimers.set(normalizedId, timer);

                this.io.to(normalizedId).emit('timer_sync', {
                    phase: 'GLITCH_GUESS',
                    phaseDeadline: graceDeadline,
                    timerDuration: 30,
                    paused: true,
                    graceDeadline,
                    serverNow: Date.now()
                });
                const sanitized = this.sanitizeRoom(room);
                this.io.to(normalizedId).emit('room_update', sanitized);
                this.io.to(normalizedId).emit('full_sync', {
                    room: sanitized,
                    timestamp: Date.now()
                });
                return { left: false, keptForReconnect: true };
            }

            // Unrelated player disconnect / leave / kick during GLITCH_GUESS:
            // Do NOT abort GLITCH_GUESS or run checkWinCondition prematurely.
            const sanitized = this.sanitizeRoom(room);
            this.io.to(normalizedId).emit('room_update', sanitized);
            this.io.to(normalizedId).emit('full_sync', {
                room: sanitized,
                timestamp: Date.now()
            });
            return { left: true };
        }

        const winner = this.checkWinCondition(room);
        if (winner) {
            this._endGameWithWinner(room, winner);
            return { left: true };
        }

        if (room.phase === 'DESCRIPTION') {
            if (room.turnOrder.length === 0) {
                this.clearRoomTimer(normalizedId);
                const useDiscussion = Boolean(room.config?.discussionEnabled) || (room.config?.discussionTimerSeconds > 0);
                if (useDiscussion) {
                    this._enterDiscussionPhase(room);
                } else {
                    this._enterVotingPhase(normalizedId);
                }
                return { left: true };
            } else {
                this._syncCurrentTurnIndex(room);
                if (wasTheirTurn) {
                    this._startTurnTimer(room);
                    this.io.to(normalizedId).emit('next_turn', {
                        currentTurn: room.turnOrder[0],
                        phaseDeadline: room.phaseDeadline,
                        timerDuration: room.timerDuration
                    });
                }
                this.io.to(normalizedId).emit('full_sync', {
                    room: this.sanitizeRoom(room),
                    timestamp: Date.now()
                });
            }
        } else if (room.phase === 'DISCUSSION') {
            if (Array.isArray(room.readyToVote)) {
                room.readyToVote = room.readyToVote.filter(id => id !== player.id);
            }
            const alivePlayers = room.players.filter(p => p.isAlive && !p.isSpectator);
            if (alivePlayers.length > 0 && alivePlayers.every(p => room.readyToVote?.includes(p.id))) {
                this._enterVotingPhase(normalizedId);
                return { left: true };
            }
            this.io.to(normalizedId).emit('full_sync', {
                room: this.sanitizeRoom(room),
                timestamp: Date.now()
            });
        } else if (room.phase === 'VOTING') {
            if (room.votes) {
                delete room.votes[player.id];
                const affectedVoters = [];
                for (const [voterId, targetId] of Object.entries(room.votes)) {
                    if (targetId === player.id) {
                        delete room.votes[voterId];
                        affectedVoters.push(voterId);
                    }
                }
                affectedVoters.forEach(voterId => {
                    this.io.to(voterId).emit('notification', {
                        message: `${player.name} left the game. Please cast your vote again.`
                    });
                });
            }

            const aliveCount = room.players.filter(p => p.isAlive && !p.isSpectator).length;
            const votesCast = Object.keys(room.votes || {}).length;

            this.io.to(normalizedId).emit('update_votes', {
                count: votesCast,
                total: aliveCount,
                votes: this.getRedactedVotes(room)
            });
            this.io.to(normalizedId).emit('full_sync', {
                room: this.sanitizeRoom(room),
                timestamp: Date.now()
            });

            if (aliveCount > 0 && votesCast >= aliveCount) {
                this.resolveVoting(normalizedId);
                return { left: true };
            }
        }

        this.io.to(normalizedId).emit('room_update', this.sanitizeRoom(room));
        return { left: true };
    }

    leaveRoom(roomId, playerId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const player = room.players.find(p => p.id === playerId);
        if (!player) return { error: "Player not found" };

        this.revokeSessionToken(normalizedId, player.name);
        return this._handleActivePlayerRemoval(normalizedId, player, { isLeave: true, isKick: false });
    }

    destroyRoom(roomId, hostId) {
        const normalizedId = normalizeRoomId(roomId);
        if (!normalizedId) return { error: "Room not found" };
        const room = this.rooms.get(normalizedId);
        if (!room) return { error: "Room not found" };

        const host = room.players.find(p => p.id === hostId);
        if (!host || !host.isHost) return { error: "Only host can end game" };

        this.clearRoomTimer(normalizedId);
        this._clearRoomAuthState(normalizedId);
        this.rooms.delete(normalizedId);

        this.io.to(normalizedId).emit('room_destroyed');
        this.io.in(normalizedId).socketsLeave(normalizedId);

        return { success: true };
    }

    handleDisconnect(socketId) {
        for (const [roomId, room] of this.rooms.entries()) {
            const player = room.players.find(p => p.id === socketId);
            if (player) {
                this._handleActivePlayerRemoval(roomId, player, { isLeave: false, isKick: false });
            }
        }
    }
}

export default GameManager;
