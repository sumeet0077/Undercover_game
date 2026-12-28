import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import GameManager, { normalizeRoomId } from './gameManager.js';

function normalizePayload(payload) {
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
}

function isSocketInRoom(socket, roomId) {
    return Boolean(
        (socket.rooms instanceof Set && socket.rooms.has(roomId)) ||
        (socket._joinedRooms instanceof Set && socket._joinedRooms.has(roomId))
    );
}

function getActiveRoomMember(socket, room, normalizedRoomId) {
    if (!room || !normalizedRoomId || !isSocketInRoom(socket, normalizedRoomId)) {
        return null;
    }
    return room.players?.find(p => p.id === socket.id && !p.isKicked && p.isConnected !== false) || null;
}

export function parseCorsOrigin(rawOrigin) {
    if (!rawOrigin || typeof rawOrigin !== 'string') return '*';
    const trimmed = rawOrigin.trim();
    if (!trimmed || trimmed === '*') return '*';
    const origins = trimmed
        .split(',')
        .map(o => o.trim())
        .filter(Boolean);
    if (origins.length === 0) return '*';
    return origins.length === 1 ? origins[0] : origins;
}

export function registerSocketHandlers(io, gameManager) {
    io.on('connection', (socket) => {
        console.log('User connected:', socket.id);

        socket.on('create_room', (payload) => {
            const data = normalizePayload(payload);
            const name = typeof data.playerName === 'string' ? data.playerName.trim() : '';
            if (!name) {
                socket.emit('error', 'Player name is required');
                return;
            }
            if (Array.from(name).length > 24) {
                socket.emit('error', 'Player name must be 24 characters or fewer');
                return;
            }
            const roomId = gameManager.createRoom(name, socket.id, data.avatar);
            const room = gameManager.rooms.get(roomId);
            const sessionToken = gameManager.issueSessionToken(roomId, name);
            socket.join(roomId);
            socket.emit('room_created', { roomId, room: gameManager.sanitizeRoom(room), sessionToken });
        });

        socket.on('join_room', (payload) => {
            const data = normalizePayload(payload);
            const name = typeof data.playerName === 'string' ? data.playerName.trim() : '';
            if (!name) {
                socket.emit('error', 'Player name is required');
                return;
            }
            const result = gameManager.joinRoom(normalizeRoomId(data.roomId), name, socket.id, data.avatar);
            if (result.error) {
                socket.emit('error', result.error);
            } else {
                const normalizedRoomId = result.room.id;
                const sanitizedRoom = gameManager.sanitizeRoom(result.room);
                socket.join(normalizedRoomId);
                io.to(normalizedRoomId).emit('room_update', sanitizedRoom);
                io.to(normalizedRoomId).emit('player_joined', {
                    player: sanitizedRoom.players[sanitizedRoom.players.length - 1]
                });
                socket.emit('room_created', {
                    roomId: normalizedRoomId,
                    room: sanitizedRoom,
                    sessionToken: result.sessionToken
                });
                if (result.isSpectator) {
                    socket.emit('full_sync', { room: sanitizedRoom, timestamp: Date.now() });
                    socket.emit('notification', { message: 'Game in progress — joined as spectator for next match.' });
                }
            }
        });

        socket.on('rejoin_game', (payload) => {
            const data = normalizePayload(payload);
            const cleanName = typeof data.playerName === 'string' ? data.playerName.trim() : '';
            const result = gameManager.rejoinGame(normalizeRoomId(data.roomId), cleanName, socket.id, data.sessionToken);
            if (result.error) {
                socket.emit('rejoin_failed', result.error);
            } else {
                const { room, player, oldSocketId, glitchGuessResumed } = result;
                const normalizedRoomId = room.id;
                if (oldSocketId && oldSocketId !== socket.id) {
                    const oldSocket = io.sockets?.sockets?.get?.(oldSocketId) || io.sockets?.get?.(oldSocketId);
                    if (oldSocket && typeof oldSocket.leave === 'function') {
                        oldSocket.leave(normalizedRoomId);
                    }
                }
                const sanitizedRoom = gameManager.sanitizeRoom(room);
                socket.join(normalizedRoomId);

                if (player.role && !player.isSpectator) {
                    const secretInfo = gameManager.getPlayerSecretInfo(room, player);
                    if (secretInfo) {
                        socket.emit('your_info', secretInfo);
                    }
                }

                io.to(normalizedRoomId).emit('room_update', sanitizedRoom);

                socket.emit('full_sync', {
                    room: sanitizedRoom,
                    timestamp: Date.now()
                });

                if (room.status === 'PLAYING') {
                    socket.emit('game_started', {
                        status: room.status,
                        currentTurn: room.turnOrder?.[0] || room.players[room.currentTurnIndex]?.id || null,
                        phase: room.phase,
                        phaseDeadline: room.phaseDeadline,
                        timerDuration: room.timerDuration
                    });
                    socket.emit('update_descriptions', room.descriptions);
                    const votePayload = {
                        count: Object.keys(room.votes).length,
                        total: room.players.filter(p => p.isAlive && !p.isSpectator).length,
                        votes: gameManager.getRedactedVotes(room)
                    };
                    if (room.phase === 'VOTING') {
                        io.to(normalizedRoomId).emit('update_votes', votePayload);
                    } else {
                        socket.emit('update_votes', votePayload);
                    }
                    if (glitchGuessResumed) {
                        io.to(normalizedRoomId).emit('timer_sync', {
                            phase: 'GLITCH_GUESS',
                            phaseDeadline: room.phaseDeadline,
                            timerDuration: room.timerDuration || 0,
                            paused: false,
                            graceDeadline: null,
                            serverNow: Date.now()
                        });
                    } else if (room.phaseDeadline) {
                        socket.emit('timer_sync', {
                            phase: room.phase,
                            phaseDeadline: room.phaseDeadline,
                            timerDuration: room.timerDuration || 0,
                            serverNow: Date.now(),
                            ...(room.phase === 'GLITCH_GUESS'
                                ? {
                                    paused: Boolean(room.glitchGuessState?.paused),
                                    graceDeadline: room.glitchGuessState?.graceDeadline ?? null
                                }
                                : {})
                        });
                    }
                    if (room.phase === 'VOTING' && room.votes?.[socket.id]) {
                        socket.emit('vote_confirmed', { targetId: room.votes[socket.id] });
                    }
                    if (room.phase === 'GLITCH_GUESS' && room.glitchGuessState?.playerId === socket.id) {
                        socket.emit('glitch_guess_prompt', {
                            playerId: socket.id,
                            playerName: room.glitchGuessState.playerName,
                            phaseDeadline: room.phaseDeadline,
                            timerDuration: room.timerDuration || 0,
                            paused: Boolean(room.glitchGuessState.paused)
                        });
                    }
                } else if (room.status === 'GAMEOVER') {
                    const allRoles = room.players.map(p => {
                        const copy = { ...p };
                        delete copy.sessionToken;
                        delete copy.sessionTokenHash;
                        return copy;
                    });
                    socket.emit('game_over', {
                        winners: room.winners,
                        allRoles,
                        wordPair: room.wordPair,
                        scoreboard: room.scoreboard || [],
                        ...(room.glitchGuess ? { glitchGuess: room.glitchGuess } : {})
                    });
                }
            }
        });

        socket.on('update_config', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.updateConfig(normalizeRoomId(data.roomId), socket.id, data.config);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('update_avatar', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.updateAvatar(normalizeRoomId(data.roomId), socket.id, data.avatar);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('start_game', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.startGame(normalizeRoomId(data.roomId), data.config, socket.id);
            if (!result || result.error) {
                socket.emit('error', result?.error || 'Unable to start game');
            }
        });

        socket.on('submit_description', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.submitDescription(normalizeRoomId(data.roomId), socket.id, data.description);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('advance_verbal_turn', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.advanceVerbalTurn(normalizeRoomId(data.roomId), socket.id);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('toggle_ready_vote', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.toggleReadyVote(normalizeRoomId(data.roomId), socket.id);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('force_start_vote', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.forceStartVote(normalizeRoomId(data.roomId), socket.id);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('submit_vote', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.submitVote(normalizeRoomId(data.roomId), socket.id, data.targetId);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('submit_glitch_guess', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.submitGlitchGuess(normalizeRoomId(data.roomId), socket.id, data.guess);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('skip_glitch_guess', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.skipGlitchGuess(normalizeRoomId(data.roomId), socket.id);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('kick_player', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.kickPlayer(normalizeRoomId(data.roomId), socket.id, data.targetId);
            if (result?.error) {
                socket.emit('error', result.error);
            } else if (result?.kickedSocketId) {
                const targetSocket = io.sockets?.sockets?.get?.(result.kickedSocketId) || io.sockets?.get?.(result.kickedSocketId);
                if (targetSocket && typeof targetSocket.leave === 'function') {
                    targetSocket.leave(result.roomId);
                }
            }
        });

        socket.on('transfer_host', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.transferHost(normalizeRoomId(data.roomId), socket.id, data.targetId);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('return_to_lobby', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.returnToLobby(normalizeRoomId(data.roomId), socket.id);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('rematch', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.rematch(normalizeRoomId(data.roomId), socket.id);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('reshuffle_words', (payload) => {
            const data = normalizePayload(payload);
            const result = gameManager.rerollWords(normalizeRoomId(data.roomId), socket.id);
            if (result?.error) socket.emit('error', result.error);
        });

        socket.on('typing_start', (payload) => {
            const data = normalizePayload(payload);
            const normalizedRoomId = normalizeRoomId(data.roomId);
            if (!normalizedRoomId) return;
            const room = gameManager.rooms.get(normalizedRoomId);
            const member = getActiveRoomMember(socket, room, normalizedRoomId);
            if (!member || member.isSpectator) return;
            socket.to(normalizedRoomId).emit('player_typing', {
                playerId: socket.id,
                playerName: member.name,
                isTyping: true
            });
        });

        socket.on('typing_stop', (payload) => {
            const data = normalizePayload(payload);
            const normalizedRoomId = normalizeRoomId(data.roomId);
            if (!normalizedRoomId) return;
            const room = gameManager.rooms.get(normalizedRoomId);
            const member = getActiveRoomMember(socket, room, normalizedRoomId);
            if (!member || member.isSpectator) return;
            socket.to(normalizedRoomId).emit('player_typing', {
                playerId: socket.id,
                playerName: member.name,
                isTyping: false
            });
        });

        socket.on('request_sync', (payload) => {
            const data = normalizePayload(payload);
            const normalizedRoomId = normalizeRoomId(data.roomId);
            if (!normalizedRoomId) return;
            const room = gameManager.rooms.get(normalizedRoomId);
            const member = getActiveRoomMember(socket, room, normalizedRoomId);
            if (!member) return;
            socket.emit('full_sync', {
                room: gameManager.sanitizeRoom(room),
                timestamp: Date.now()
            });
            if (room.status === 'PLAYING' && room.phase === 'VOTING' && room.votes?.[socket.id]) {
                socket.emit('vote_confirmed', { targetId: room.votes[socket.id] });
            }
        });

        socket.on('ping', (cb) => {
            if (typeof cb === 'function') cb();
        });

        socket.on('leave_room', (payload) => {
            const data = normalizePayload(payload);
            const normalizedRoomId = normalizeRoomId(data.roomId);
            if (normalizedRoomId) {
                gameManager.leaveRoom(normalizedRoomId, socket.id);
                socket.leave(normalizedRoomId);
            }
            socket.emit('left_room_success');
        });

        socket.on('end_game', (payload) => {
            const data = normalizePayload(payload);
            const normalizedRoomId = normalizeRoomId(data.roomId);
            if (!normalizedRoomId) return;
            gameManager.destroyRoom(normalizedRoomId, socket.id);
        });

        socket.on('send_reaction', (payload) => {
            const data = normalizePayload(payload);
            const normalizedRoomId = normalizeRoomId(data.roomId);
            if (!normalizedRoomId) return;
            const room = gameManager.rooms.get(normalizedRoomId);
            const member = getActiveRoomMember(socket, room, normalizedRoomId);
            if (!member) return;
            if (typeof data.emoji !== 'string') return;
            const trimmedEmoji = data.emoji.trim();
            const codepoints = Array.from(trimmedEmoji);
            if (codepoints.length < 1 || codepoints.length > 8) return;
            io.to(normalizedRoomId).emit('receive_reaction', {
                emoji: trimmedEmoji,
                id: Math.random(),
                senderName: member.name
            });
        });

        socket.on('disconnect', () => {
            gameManager.handleDisconnect(socket.id);
        });
    });
}

const corsOrigin = parseCorsOrigin(process.env.CORS_ORIGIN);

const app = express();
app.use(cors({ origin: corsOrigin }));

const httpServer = createServer(app);
const io = new Server(httpServer, {
    cors: {
        origin: corsOrigin,
        methods: ["GET", "POST"]
    }
});

const gameManager = new GameManager(io);
registerSocketHandlers(io, gameManager);

app.get('/', (req, res) => {
    res.send('Undercover Server is Running!');
});

app.get('/health', (req, res) => {
    res.json({
        ok: true,
        status: 'ok',
        rooms: gameManager.rooms.size,
        uptime: process.uptime()
    });
});

const PORT = process.env.PORT || 3000;
const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);
if (!isTestEnv) {
    httpServer.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
}

export { app, httpServer, io, gameManager };
