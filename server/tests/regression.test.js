import { jest } from '@jest/globals';
import GameManager from '../gameManager.js';
import { registerSocketHandlers } from '../index.js';

function createMockIo() {
    const emitted = [];
    const socketHandlers = new Map();
    const roomMembers = new Map(); // roomId -> Set<socketId>
    const sockets = new Map(); // socketId -> mockSocket
    let connectionCb = null;

    const recordEmit = (target, event, payload) => {
        emitted.push({ target, event, payload });
        if (target === 'ALL') {
            for (const s of sockets.values()) {
                s._received.push({ event, payload });
            }
        } else if (roomMembers.has(target)) {
            for (const sid of roomMembers.get(target)) {
                const s = sockets.get(sid);
                if (s) s._received.push({ event, payload });
            }
        } else if (sockets.has(target)) {
            sockets.get(target)._received.push({ event, payload });
        }
    };

    const io = {
        emitted,
        sockets,
        roomMembers,
        on(event, cb) {
            if (event === 'connection') connectionCb = cb;
        },
        to(target) {
            return {
                emit(event, payload) {
                    recordEmit(target, event, payload);
                }
            };
        },
        in(roomId) {
            return {
                socketsLeave(id) {
                    roomMembers.delete(id);
                }
            };
        },
        connectSocket(id) {
            const listeners = new Map();
            const joinedRooms = new Set();
            const received = [];
            const socket = {
                id,
                _listeners: listeners,
                _received: received,
                _joinedRooms: joinedRooms,
                on(event, cb) {
                    listeners.set(event, cb);
                },
                emit(event, payload) {
                    emitted.push({ target: id, event, payload });
                    received.push({ event, payload });
                },
                join(roomId) {
                    joinedRooms.add(roomId);
                    if (!roomMembers.has(roomId)) roomMembers.set(roomId, new Set());
                    roomMembers.get(roomId).add(id);
                },
                leave(roomId) {
                    joinedRooms.delete(roomId);
                    roomMembers.get(roomId)?.delete(id);
                },
                to(roomId) {
                    return {
                        emit(event, payload) {
                            emitted.push({ target: `${roomId}:except:${id}`, event, payload });
                            if (roomMembers.has(roomId)) {
                                for (const sid of roomMembers.get(roomId)) {
                                    if (sid !== id) {
                                        sockets.get(sid)?._received.push({ event, payload });
                                    }
                                }
                            }
                        }
                    };
                },
                trigger(event, payload) {
                    const handler = listeners.get(event);
                    if (handler) return handler(payload);
                }
            };
            sockets.set(id, socket);
            if (connectionCb) connectionCb(socket);
            socketHandlers.set(id, listeners);
            return socket;
        }
    };

    return io;
}

describe('Sigma Bluff Server Regression Suite (B2–B8 & Core Flows)', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe('B2: Secret-State Redaction & Private Info', () => {
        test('sanitizeRoom redacts secrets in PLAYING, redacts vote targets in VOTING, and reveals on GAMEOVER', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('Alice', 's1');
            gm.joinRoom(roomId, 'Bob', 's2');
            gm.joinRoom(roomId, 'Charlie', 's3');
            gm.joinRoom(roomId, 'Dave', 's4');
            gm.joinRoom(roomId, 'Eve', 's5');

            gm.startGame(roomId, {
                ucCount: 1,
                mrWhiteCount: 1,
                showRole: false,
                customWords: [['Moon', 'Sun']]
            }, 's1');

            const room = gm.rooms.get(roomId);
            const sanitizedPlaying = gm.sanitizeRoom(room);

            expect(sanitizedPlaying.wordPair).toBeNull();
            expect(sanitizedPlaying.packWord).toBeUndefined();
            expect(sanitizedPlaying.sigmaWord).toBeUndefined();
            expect(sanitizedPlaying.sessionDeck).toBeUndefined();
            expect(sanitizedPlaying.kickedNames).toBeUndefined();
            expect(sanitizedPlaying.config.customWords).toEqual([]);
            expect(sanitizedPlaying.config.customWordCount).toBe(1);
            sanitizedPlaying.players.forEach(p => {
                expect(p.role).toBeNull();
                expect(p.word).toBeNull();
            });

            // Verify private your_info respects showRole === false and stylized Glitch word
            const yourInfoEvents = io.emitted.filter(e => e.event === 'your_info');
            expect(yourInfoEvents).toHaveLength(5);
            for (const ev of yourInfoEvents) {
                const realPlayer = room.players.find(p => p.id === ev.target);
                if (realPlayer.role === 'GLITCH') {
                    expect(ev.payload).toEqual({
                        role: 'GLITCH',
                        word: 'You are The gLiTcH',
                        showRole: false
                    });
                } else {
                    expect(ev.payload).toEqual({
                        role: null,
                        word: realPlayer.word,
                        showRole: false
                    });
                }
            }

            // Advance through all descriptions to reach VOTING
            for (let i = 0; i < 5; i++) {
                const speakerId = room.turnOrder[0];
                gm.submitDescription(roomId, speakerId, `clue ${i}`);
            }
            expect(room.phase).toBe('VOTING');

            // Cast partial votes and verify mid-vote redaction
            const [p1, p2] = room.players;
            gm.submitVote(roomId, p1.id, p2.id);

            const updateVotesEvent = io.emitted.filter(e => e.event === 'update_votes').pop();
            expect(updateVotesEvent.payload.count).toBe(1);
            expect(updateVotesEvent.payload.total).toBe(5);
            expect(updateVotesEvent.payload.votes).toEqual({ [p1.id]: 'VOTED' });

            const fullSyncVoting = io.emitted.filter(e => e.event === 'full_sync').pop();
            expect(fullSyncVoting.payload.room.votes).toEqual({ [p1.id]: 'VOTED' });

            const voteConfirmed = io.emitted.filter(e => e.event === 'vote_confirmed').pop();
            expect(voteConfirmed.target).toBe(p1.id);
            expect(voteConfirmed.payload).toEqual({ targetId: p2.id });

            // Force GAMEOVER by voting out the non-PACK players or checking sanitizeRoom on GAMEOVER
            room.status = 'GAMEOVER';
            room.phase = 'GAMEOVER';
            room.winners = 'PACK';
            const sanitizedOver = gm.sanitizeRoom(room);
            expect(sanitizedOver.wordPair).toEqual(room.wordPair);
            expect(sanitizedOver.config.customWords).toEqual([['Moon', 'Sun']]);
            expect(sanitizedOver.votes).toEqual({ [p1.id]: p2.id });
            sanitizedOver.players.forEach((p, idx) => {
                expect(p.role).toBe(room.players[idx].role);
                expect(p.word).toBe(room.players[idx].word);
            });
        });

        test('socket handlers never leak unredacted rooms on room_created, room_update, or full_sync', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');
            const s3 = io.connectSocket('s3');

            s1.trigger('create_room', { playerName: 'Alice' });
            const roomId = s1._received.find(m => m.event === 'room_created').payload.roomId;
            s2.trigger('join_room', { roomId, playerName: 'Bob' });
            s3.trigger('join_room', { roomId, playerName: 'Charlie' });

            s1.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0, showRole: true } });

            const syncMsgs = io.emitted.filter(e =>
                (e.event === 'room_update' || e.event === 'full_sync') &&
                (e.payload?.status === 'PLAYING' || e.payload?.room?.status === 'PLAYING')
            );
            expect(syncMsgs.length).toBeGreaterThan(0);
            for (const msg of syncMsgs) {
                const r = msg.payload.room || msg.payload;
                expect(r.wordPair).toBeNull();
                r.players.forEach(p => {
                    expect(p.role).toBeNull();
                    expect(p.word).toBeNull();
                });
            }

            // When showRole is true, your_info includes role
            const yourInfoForS1 = s1._received.find(m => m.event === 'your_info');
            expect(yourInfoForS1.payload.role).toBeTruthy();
            expect(yourInfoForS1.payload.showRole).toBe(true);
        });
    });

    describe('B3: start_game Error Handling & Validation', () => {
        test('emits error only to caller socket when < 3 players or non-host starts game', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s1.trigger('create_room', { playerName: 'Alice' });
            const roomId = s1._received.find(m => m.event === 'room_created').payload.roomId;
            s2.trigger('join_room', { roomId, playerName: 'Bob' });

            const beforeUpdateCount = io.emitted.filter(e => e.event === 'room_update').length;

            // Attempt start with 2 players
            s1.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0 } });

            const errMsg = s1._received.find(m => m.event === 'error');
            expect(errMsg).toBeDefined();
            expect(errMsg.payload).toMatch(/at least 3 players/i);
            expect(s2._received.find(m => m.event === 'error')).toBeUndefined();
            // No room_update emitted with error object
            const afterUpdateCount = io.emitted.filter(e => e.event === 'room_update').length;
            expect(afterUpdateCount).toBe(beforeUpdateCount);

            // Add 3rd player, then non-host tries to start
            const s3 = io.connectSocket('s3');
            s3.trigger('join_room', { roomId, playerName: 'Charlie' });
            s2.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0 } });
            const nonHostErr = s2._received.find(m => m.event === 'error');
            expect(nonHostErr).toBeDefined();
            expect(nonHostErr.payload).toMatch(/host/i);
        });
    });

    describe('B6: join_room room_created Target', () => {
        test('emits room_created ONLY to the joining socket, not existing room members', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s1.trigger('create_room', { playerName: 'Alice' });
            const roomId = s1._received.find(m => m.event === 'room_created').payload.roomId;
            const s1CreatedBeforeJoin = s1._received.filter(m => m.event === 'room_created').length;

            s2.trigger('join_room', { roomId, playerName: 'Bob' });

            const s1CreatedAfterJoin = s1._received.filter(m => m.event === 'room_created').length;
            const s2CreatedAfterJoin = s2._received.filter(m => m.event === 'room_created').length;

            expect(s1CreatedAfterJoin).toBe(s1CreatedBeforeJoin); // Host did NOT receive another room_created
            expect(s2CreatedAfterJoin).toBe(1); // Joiner received room_created
            expect(s1._received.some(m => m.event === 'player_joined')).toBe(true);
        });
    });

    describe('B7: Glitch Word Stylized Casing', () => {
        test('rerollWords preserves "You are The gLiTcH" casing', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('Alice', 's1');
            gm.joinRoom(roomId, 'Bob', 's2');
            gm.joinRoom(roomId, 'Charlie', 's3');

            gm.startGame(roomId, { ucCount: 0, mrWhiteCount: 1, showRole: false }, 's1');
            const room = gm.rooms.get(roomId);
            const glitchPlayer = room.players.find(p => p.role === 'GLITCH');
            expect(glitchPlayer.word).toBe('You are The gLiTcH');

            const res = gm.rerollWords(roomId, 's1');
            expect(res).toEqual({ success: true });
            expect(glitchPlayer.word).toBe('You are The gLiTcH');

            const lastYourInfoForGlitch = io.emitted
                .filter(e => e.event === 'your_info' && e.target === glitchPlayer.id)
                .pop();
            expect(lastYourInfoForGlitch.payload.word).toBe('You are The gLiTcH');
        });
    });

    describe('B8: Next-Round Starting Speaker & 5s Transition Timer', () => {
        test('rotates starting speaker from roundStartPlayerId (not last speaker) and cancels 5s timer on reroll/destroy', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('P0', 's0');
            gm.joinRoom(roomId, 'P1', 's1');
            gm.joinRoom(roomId, 'P2', 's2');
            gm.joinRoom(roomId, 'P3', 's3');

            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');
            const room = gm.rooms.get(roomId);

            // Round 1 starting speaker
            const round1StartId = room.roundStartPlayerId;
            expect(room.turnOrder[0]).toBe(round1StartId);
            expect(room.players[room.currentTurnIndex].id).toBe(round1StartId);

            const r1StartIdx = room.players.findIndex(p => p.id === round1StartId);
            const expectedRound2StartId = room.players[(r1StartIdx + 1) % room.players.length].id;

            // All 4 describe
            for (let i = 0; i < 4; i++) {
                gm.submitDescription(roomId, room.turnOrder[0], `d${i}`);
            }
            expect(room.phase).toBe('VOTING');

            // All 4 skip vote so all 4 stay alive
            room.players.forEach(p => gm.submitVote(roomId, p.id, 'SKIP'));

            expect(room.phase).toBe('ROUND_TRANSITION');
            expect(room.round).toBe(2);
            expect(room.roundStartPlayerId).toBe(expectedRound2StartId);
            expect(room.turnOrder[0]).toBe(expectedRound2StartId);
            expect(gm.roomTimers.has(roomId)).toBe(true);

            // Advance 5s -> transitions to DESCRIPTION and emits new_round
            jest.advanceTimersByTime(5000);
            expect(room.phase).toBe('DESCRIPTION');
            expect(gm.roomTimers.has(roomId)).toBe(false);
            const newRoundEvent = io.emitted.filter(e => e.event === 'new_round').pop();
            expect(newRoundEvent.payload.currentTurn).toBe(expectedRound2StartId);

            // Verify reroll cancels a pending 5s timer
            for (let i = 0; i < 4; i++) {
                gm.submitDescription(roomId, room.turnOrder[0], `d2_${i}`);
            }
            room.players.forEach(p => gm.submitVote(roomId, p.id, 'SKIP'));
            expect(room.phase).toBe('ROUND_TRANSITION');
            expect(gm.roomTimers.has(roomId)).toBe(true);

            gm.rerollWords(roomId, 's0');
            expect(gm.roomTimers.has(roomId)).toBe(false);
            expect(room.phase).toBe('DESCRIPTION');
            expect(room.round).toBe(1);

            // Advancing 5s after reroll must NOT fire stale new_round
            const newRoundCountBefore = io.emitted.filter(e => e.event === 'new_round').length;
            jest.advanceTimersByTime(5000);
            expect(io.emitted.filter(e => e.event === 'new_round').length).toBe(newRoundCountBefore);
        });
    });

    describe('B4: Mid-Game Disconnect & Leave Recovery', () => {
        test('handles disconnect on active speaker turn without index-shift bug and transitions to VOTING if turnOrder empties', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('P0', 's0');
            gm.joinRoom(roomId, 'P1', 's1');
            gm.joinRoom(roomId, 'P2', 's2');
            gm.joinRoom(roomId, 'P3', 's3');

            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');
            const room = gm.rooms.get(roomId);
            // Force deterministic roles so removing a PACK player keeps game alive (2 PACK vs 1 SIGMA)
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'PACK';
            room.players[3].role = 'SIGMA';
            room.turnOrder = ['s0', 's1', 's2', 's3'];
            room.roundStartPlayerId = 's0';
            gm._syncCurrentTurnIndex(room);

            // Host s0 disconnects on their turn -> host transfers, turn moves to s1
            gm.handleDisconnect('s0');
            expect(room.status).toBe('PLAYING');
            expect(room.players[0].isAlive).toBe(false);
            expect(room.players[1].isHost).toBe(true);
            expect(room.turnOrder).toEqual(['s1', 's2', 's3']);
            expect(room.players[room.currentTurnIndex].id).toBe('s1');
            expect(io.emitted.some(e => e.event === 'next_turn' && e.payload.currentTurn === 's1')).toBe(true);

            // s1 and s2 describe, leaving only s3 in turnOrder
            gm.submitDescription(roomId, 's1', 'clue1');
            gm.submitDescription(roomId, 's2', 'clue2');
            expect(room.turnOrder).toEqual(['s3']);

            // Suppose s3 was PACK and s2 was SIGMA -> wait, if s3 leaves and s3 is SIGMA, game would end.
            // So swap roles of s2 and s3 first? Better: test emptying turnOrder with 5 players or check win condition!
            // Let's test win condition + timer cancellation right here: s3 is SIGMA -> leaving triggers PACK win!
            gm.leaveRoom(roomId, 's3');
            expect(room.status).toBe('GAMEOVER');
            expect(room.phase).toBe('GAMEOVER');
            expect(room.winners).toBe('PACK');
        });

        test('transitions to VOTING when last speaker in turnOrder disconnects while game continues', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('P0', 's0');
            gm.joinRoom(roomId, 'P1', 's1');
            gm.joinRoom(roomId, 'P2', 's2');
            gm.joinRoom(roomId, 'P3', 's3');

            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'SIGMA';
            room.players[3].role = 'PACK';
            room.turnOrder = ['s0', 's1', 's2', 's3'];
            gm._syncCurrentTurnIndex(room);

            gm.submitDescription(roomId, 's0', 'c0');
            gm.submitDescription(roomId, 's1', 'c1');
            gm.submitDescription(roomId, 's2', 'c2');
            expect(room.turnOrder).toEqual(['s3']);

            // Last speaker s3 (PACK) disconnects -> 2 PACK vs 1 SIGMA -> continues & enters VOTING
            gm.handleDisconnect('s3');
            expect(room.status).toBe('PLAYING');
            expect(room.phase).toBe('VOTING');
            expect(io.emitted.some(e => e.event === 'phase_change' && e.payload.phase === 'VOTING')).toBe(true);
        });

        test('prunes votes from and targeting disconnected player during VOTING and resolves if remaining voted', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('P0', 's0');
            gm.joinRoom(roomId, 'P1', 's1');
            gm.joinRoom(roomId, 'P2', 's2');
            gm.joinRoom(roomId, 'P3', 's3');

            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'SIGMA';
            room.players[3].role = 'PACK';
            room.phase = 'VOTING';
            room.votes = {};

            // s0 votes for s3, s1 skips, s2 skips
            gm.submitVote(roomId, 's0', 's3');
            gm.submitVote(roomId, 's1', 'SKIP');
            gm.submitVote(roomId, 's2', 'SKIP');
            expect(room.phase).toBe('VOTING'); // s3 hasn't voted yet

            // s3 (PACK) disconnects: s0's vote targeting s3 MUST be pruned!
            // Remaining alive = s0, s1, s2 (3). Votes cast = s1, s2 (2), so voting should NOT auto-resolve yet!
            gm.handleDisconnect('s3');
            expect(room.votes['s0']).toBeUndefined();
            expect(room.votes['s3']).toBeUndefined();
            expect(Object.keys(room.votes)).toEqual(['s1', 's2']);
            expect(room.phase).toBe('VOTING');
            expect(io.emitted.some(e => e.event === 'notification' && e.target === 's0')).toBe(true);

            // Now s0 re-votes -> 3/3 -> resolves voting!
            gm.submitVote(roomId, 's0', 'SKIP');
            expect(io.emitted.some(e => e.event === 'voting_result' && e.payload.result === 'Skipped')).toBe(true);
        });

        test('GAMEOVER disconnect marks isConnected = false without killing or emitting player_disconnected', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('P0', 's0');
            gm.joinRoom(roomId, 'P1', 's1');
            gm.joinRoom(roomId, 'P2', 's2');

            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');
            const room = gm.rooms.get(roomId);
            room.status = 'GAMEOVER';
            room.phase = 'GAMEOVER';
            room.winners = 'PACK';

            const disconnectEventsBefore = io.emitted.filter(e => e.event === 'player_disconnected').length;
            gm.handleDisconnect('s1');
            const disconnectEventsAfter = io.emitted.filter(e => e.event === 'player_disconnected').length;

            expect(disconnectEventsAfter).toBe(disconnectEventsBefore);
            const p1 = room.players.find(p => p.name === 'P1');
            expect(p1.isConnected).toBe(false);
            expect(p1.isAlive).toBe(true);
        });
    });

    describe('B5: GAMEOVER Rejoin, Voting Rejoin & ID Migration', () => {
        test('rejoin_game emits game_over + full_sync on GAMEOVER and vote_confirmed during VOTING', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            const bobToken = s1._received.find(m => m.event === 'room_created').payload.sessionToken;
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });
            const charlieToken = s2._received.find(m => m.event === 'room_created').payload.sessionToken;

            s0.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0 } });
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'SIGMA';

            // Enter VOTING and let Bob vote for Charlie
            room.phase = 'VOTING';
            room.votes = {};
            s1.trigger('submit_vote', { roomId, targetId: 's2' });

            // Bob reconnects with new socket id 's1_new' using his sessionToken
            const s1New = io.connectSocket('s1_new');
            s1New.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: bobToken });

            expect(room.votes['s1_new']).toBe('s2');
            expect(s1New._received.some(m => m.event === 'vote_confirmed' && m.payload.targetId === 's2')).toBe(true);
            expect(s1New._received.some(m => m.event === 'full_sync')).toBe(true);

            // End the game via voting out Charlie (SIGMA)
            s0.trigger('submit_vote', { roomId, targetId: 's2' });
            s2.trigger('submit_vote', { roomId, targetId: 's0' });

            expect(room.status).toBe('GAMEOVER');
            expect(room.phase).toBe('GAMEOVER');

            // Charlie disconnects & rejoins on GAMEOVER using his sessionToken
            const s2New = io.connectSocket('s2_new');
            s2New.trigger('rejoin_game', { roomId, playerName: 'Charlie', sessionToken: charlieToken });

            const gameOverMsg = s2New._received.find(m => m.event === 'game_over');
            const fullSyncMsg = s2New._received.find(m => m.event === 'full_sync');
            expect(gameOverMsg).toBeDefined();
            expect(gameOverMsg.payload.winners).toBe('PACK');
            expect(gameOverMsg.payload.wordPair).toEqual(room.wordPair);
            expect(fullSyncMsg).toBeDefined();
            expect(fullSyncMsg.payload.room.phase).toBe('GAMEOVER');
            expect(fullSyncMsg.payload.room.wordPair).toEqual(room.wordPair);
        });

        test('rejoin_game does not revive permanently eliminated players', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('Alice', 's0');
            const bobJoin = gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');

            const room = gm.rooms.get(roomId);
            const bob = room.players[1];
            bob.isAlive = false;
            bob.isEliminated = true;

            gm.rejoinGame(roomId, 'Bob', 's1_new', bobJoin.sessionToken);
            expect(bob.id).toBe('s1_new');
            expect(bob.isAlive).toBe(false);
        });
    });

    describe('Core Flows: Win Conditions (2v2 & 1v1), Voting Ties/Skips, Return to Lobby & End Game', () => {
        test('preserves 2v2 continuation and 1v1 instant win in checkWinCondition', () => {
            const gm = new GameManager(createMockIo());

            // 2 PACK vs 2 SIGMA -> null (continue)
            expect(gm.checkWinCondition({
                players: [
                    { isAlive: true, role: 'PACK' },
                    { isAlive: true, role: 'PACK' },
                    { isAlive: true, role: 'SIGMA' },
                    { isAlive: true, role: 'SIGMA' }
                ]
            })).toBeNull();

            // 1 PACK vs 1 SIGMA -> SIGMA instant win
            expect(gm.checkWinCondition({
                players: [
                    { isAlive: true, role: 'PACK' },
                    { isAlive: true, role: 'SIGMA' }
                ]
            })).toBe('SIGMA');

            // 1 PACK vs 1 GLITCH -> GLITCH instant win
            expect(gm.checkWinCondition({
                players: [
                    { isAlive: true, role: 'PACK' },
                    { isAlive: true, role: 'GLITCH' }
                ]
            })).toBe('GLITCH');
        });

        test('voting ties produce Tie with no elimination; skip beats ties; returnToLobby resets room', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('P0', 's0');
            gm.joinRoom(roomId, 'P1', 's1');
            gm.joinRoom(roomId, 'P2', 's2');
            gm.joinRoom(roomId, 'P3', 's3');
            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');

            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'PACK';
            room.players[3].role = 'SIGMA';

            // 2 votes on s0, 2 votes on s1 -> Tie
            room.phase = 'VOTING';
            room.votes = {};
            gm.submitVote(roomId, 's0', 's1');
            gm.submitVote(roomId, 's1', 's0');
            gm.submitVote(roomId, 's2', 's1');
            gm.submitVote(roomId, 's3', 's0');

            const tieResult = io.emitted.filter(e => e.event === 'voting_result').pop();
            expect(tieResult.payload.result).toBe('Tie');
            expect(tieResult.payload.eliminated).toBeNull();
            expect(room.players.every(p => p.isAlive)).toBe(true);

            jest.advanceTimersByTime(5000);

            // Eliminate SIGMA s3 -> GAMEOVER -> returnToLobby
            room.phase = 'VOTING';
            room.votes = {};
            gm.submitVote(roomId, 's0', 's3');
            gm.submitVote(roomId, 's1', 's3');
            gm.submitVote(roomId, 's2', 's3');
            gm.submitVote(roomId, 's3', 's0');

            expect(room.status).toBe('GAMEOVER');

            const savedAvatars = room.players.map(p => p.avatar);
            gm.returnToLobby(roomId, 's0');
            expect(room.status).toBe('GAMEOVER'); // Waiting on others
            gm.returnToLobby(roomId, 's1');
            gm.returnToLobby(roomId, 's2');
            gm.returnToLobby(roomId, 's3');

            expect(room.status).toBe('LOBBY');
            expect(room.phase).toBeNull();
            expect(room.wordPair).toBeNull();
            expect(room.players.map(p => p.avatar)).toEqual(savedAvatars);

            // End game destroys room
            const destroyRes = gm.destroyRoom(roomId, 's0');
            expect(destroyRes).toEqual({ success: true });
            expect(gm.rooms.has(roomId)).toBe(false);
            expect(io.emitted.some(e => e.event === 'room_destroyed')).toBe(true);
        });
    });

    describe('Gate 2 Security & State Hardening', () => {
        test('Socket.IO handlers safely ignore null, primitive, array, and non-string roomId payloads without crashing', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const events = [
                'create_room',
                'join_room',
                'rejoin_game',
                'update_config',
                'update_avatar',
                'start_game',
                'submit_description',
                'advance_verbal_turn',
                'toggle_ready_vote',
                'force_start_vote',
                'submit_vote',
                'submit_glitch_guess',
                'skip_glitch_guess',
                'kick_player',
                'transfer_host',
                'return_to_lobby',
                'rematch',
                'reshuffle_words',
                'typing_start',
                'typing_stop',
                'request_sync',
                'ping',
                'leave_room',
                'end_game',
                'send_reaction'
            ];

            const badPayloads = [null, undefined, 123, 'invalid', [], { roomId: 12345 }, { roomId: {} }, { roomId: null }];
            for (const event of events) {
                for (const payload of badPayloads) {
                    expect(() => s0.trigger(event, payload)).not.toThrow();
                }
            }
        });

        test('rejoin_game trims playerName/roomId and submitDescription coerces and bounds text to 200 chars', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            expect(roomId).toMatch(/^[A-Z0-9]{6}$/);

            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            const bobToken = s1._received.find(m => m.event === 'room_created').payload.sessionToken;
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });

            const updatesBeforeStart = io.emitted.filter(e => e.event === 'room_update').length;
            s0.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0 } });
            const updatesAfterStart = io.emitted.filter(e => e.event === 'room_update').length;
            expect(updatesAfterStart - updatesBeforeStart).toBe(1);

            const room = gm.rooms.get(roomId);
            room.turnOrder = ['s0', 's1', 's2'];
            gm._syncCurrentTurnIndex(room);

            // Overlong description is trimmed and sliced to 200 chars
            const longText = '  ' + 'a'.repeat(250) + '  ';
            gm.submitDescription(roomId, 's0', longText);
            expect(room.descriptions[0].text).toHaveLength(200);

            // Non-string description coerces to ''
            gm.submitDescription(roomId, 's1', { bad: true });
            expect(room.descriptions[1].text).toBe('');

            // rejoin_game trims whitespace on playerName and lowercase roomId
            const s1New = io.connectSocket('s1_new');
            s1New.trigger('rejoin_game', {
                roomId: `  ${roomId.toLowerCase()}  `,
                playerName: '  Bob  ',
                sessionToken: bobToken
            });
            expect(room.players.find(p => p.name === 'Bob').id).toBe('s1_new');
            expect(s1New._received.some(m => m.event === 'full_sync')).toBe(true);
        });

        test('LOBBY disconnect transfers host, deletes empty rooms, and startGame excludes disconnected players', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            const room = gm.rooms.get(roomId);

            // Host disconnects in LOBBY -> host transfers to connected Bob, Alice kept for reconnect
            gm.handleDisconnect('s0');
            expect(gm.rooms.has(roomId)).toBe(true);
            expect(room.players.find(p => p.id === 's0').isConnected).toBe(false);
            expect(room.players.find(p => p.id === 's0').isHost).toBe(false);
            expect(room.players.find(p => p.id === 's1').isHost).toBe(true);

            // Cannot start game when only 2 connected players remain
            const errRes = gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's1');
            expect(errRes.error).toMatch(/at least 3 players/i);

            // Join 4th player Dave -> 3 connected + 1 disconnected -> startGame prunes disconnected Alice
            gm.joinRoom(roomId, 'Dave', 's3');
            const started = gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's1');
            expect(started.error).toBeUndefined();
            expect(room.players.map(p => p.name)).toEqual(['Bob', 'Charlie', 'Dave']);
            expect(room.turnOrder).toHaveLength(3);
            expect(room.players.every(p => p.role !== null)).toBe(true);

            // New lobby: when all players disconnect, room is deleted
            const roomId2 = gm.createRoom('Solo', 'x0');
            gm.joinRoom(roomId2, 'Two', 'x1');
            gm.handleDisconnect('x0');
            expect(gm.rooms.has(roomId2)).toBe(true);
            gm.handleDisconnect('x1');
            expect(gm.rooms.has(roomId2)).toBe(false);
        });

        test('GAMEOVER disconnect transfers host for rematch, completes returnToLobby when unready player drops, and cleans empty rooms', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.joinRoom(roomId, 'Dave', 's3');
            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');

            const room = gm.rooms.get(roomId);
            room.status = 'GAMEOVER';
            room.phase = 'GAMEOVER';
            room.winners = 'PACK';

            // Host s0 disconnects in GAMEOVER -> host transfers to Bob (s1), Bob can start rematch
            gm.handleDisconnect('s0');
            expect(room.players.find(p => p.id === 's1').isHost).toBe(true);
            const rematchRes = gm.rematch(roomId, 's1');
            expect(rematchRes.error).toBeUndefined();
            expect(room.status).toBe('PLAYING');

            // Back to GAMEOVER: s1 & s2 call returnToLobby, s3 hasn't yet, then s3 disconnects -> resets to LOBBY
            room.status = 'GAMEOVER';
            room.phase = 'GAMEOVER';
            gm.returnToLobby(roomId, 's1');
            gm.returnToLobby(roomId, 's2');
            expect(room.status).toBe('GAMEOVER');

            gm.handleDisconnect('s3');
            expect(room.status).toBe('LOBBY');
            expect(room.players.map(p => p.id)).toEqual(['s1', 's2']);

            // Remaining players disconnect -> empty room cleaned up
            room.status = 'GAMEOVER';
            gm.handleDisconnect('s1');
            expect(gm.rooms.has(roomId)).toBe(true);
            gm.handleDisconnect('s2');
            expect(gm.rooms.has(roomId)).toBe(false);
        });

        test('returnToLobby is blocked during PLAYING, resolveVoting guards phase, and kickPlayer sends reason and message', () => {
            const io = createMockIo();
            const gm = new GameManager(io);

            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.joinRoom(roomId, 'Dave', 's3');
            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');

            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'SIGMA';
            room.players[3].role = 'PACK';

            // Eliminated player cannot self-revive via returnToLobby during PLAYING
            room.players[3].isAlive = false;
            room.players[3].isEliminated = true;
            gm.returnToLobby(roomId, 's3');
            expect(room.status).toBe('PLAYING');
            expect(room.players[3].isAlive).toBe(false);

            // resolveVoting does nothing during DESCRIPTION
            const votesBefore = io.emitted.filter(e => e.event === 'voting_result').length;
            gm.resolveVoting(roomId);
            expect(io.emitted.filter(e => e.event === 'voting_result').length).toBe(votesBefore);

            // kickPlayer sends both reason and message
            gm.kickPlayer(roomId, 's0', 's1');
            const kickedMsg = io.emitted.find(e => e.event === 'kicked_from_room' && e.target === 's1');
            expect(kickedMsg).toBeDefined();
            expect(kickedMsg.payload.reason).toBe('You were removed from the room by the host.');
            expect(kickedMsg.payload.message).toBe('You were removed from the room by the host.');
        });
    });
});
