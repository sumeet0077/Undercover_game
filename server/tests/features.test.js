import { jest } from '@jest/globals';
import http from 'http';
import GameManager from '../gameManager.js';
import { WORD_CATEGORIES, WORD_PAIRS } from '../words.js';
import { app, parseCorsOrigin, registerSocketHandlers } from '../index.js';

function createMockIo() {
    const emitted = [];
    const roomMembers = new Map();
    const sockets = new Map();
    let connectionCb = null;

    const recordEmit = (target, event, payload) => {
        emitted.push({ target, event, payload });
        if (roomMembers.has(target)) {
            for (const sid of roomMembers.get(target)) {
                sockets.get(sid)?._received.push({ event, payload });
            }
        } else if (sockets.has(target)) {
            sockets.get(target)._received.push({ event, payload });
        }
    };

    const io = {
        emitted,
        sockets: {
            sockets,
            get(id) { return sockets.get(id); }
        },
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
            return socket;
        }
    };

    return io;
}

describe('Sigma Bluff Wave 2 Server Features Suite (Features 1–15, CORS & Health)', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe('Words & Server Endpoints (CORS_ORIGIN, /, /health)', () => {
        test('WORD_CATEGORIES contains all 5 categories totaling 121 pairs matching WORD_PAIRS', () => {
            expect(Object.keys(WORD_CATEGORIES)).toEqual(['EASY', 'MEDIUM', 'TRICKY', 'PLACES', 'CONCEPTS']);
            const total = Object.values(WORD_CATEGORIES).reduce((sum, arr) => sum + arr.length, 0);
            expect(total).toBe(121);
            expect(WORD_PAIRS).toHaveLength(121);
        });

        test('parseCorsOrigin parses *, single origin, and comma-separated origins', () => {
            expect(parseCorsOrigin(undefined)).toBe('*');
            expect(parseCorsOrigin('')).toBe('*');
            expect(parseCorsOrigin('*')).toBe('*');
            expect(parseCorsOrigin('https://sigmabluff.app')).toBe('https://sigmabluff.app');
            expect(parseCorsOrigin('https://a.com, https://b.com')).toEqual(['https://a.com', 'https://b.com']);
        });

        test('GET / and GET /health respond properly', async () => {
            jest.useRealTimers();
            const server = http.createServer(app);
            await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
            const { port } = server.address();

            try {
                const rootRes = await new Promise((resolve, reject) => {
                    http.get(`http://127.0.0.1:${port}/`, (res) => {
                        let body = '';
                        res.on('data', c => body += c);
                        res.on('end', () => resolve({ status: res.statusCode, body }));
                    }).on('error', reject);
                });
                expect(rootRes.status).toBe(200);
                expect(rootRes.body).toBe('Undercover Server is Running!');

                const healthRes = await new Promise((resolve, reject) => {
                    http.get(`http://127.0.0.1:${port}/health`, (res) => {
                        let body = '';
                        res.on('data', c => body += c);
                        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
                    }).on('error', reject);
                });
                expect(healthRes.status).toBe(200);
                expect(healthRes.json.ok).toBe(true);
                expect(healthRes.json.status).toBe('ok');
                expect(typeof healthRes.json.rooms).toBe('number');
                expect(typeof healthRes.json.uptime).toBe('number');
            } finally {
                await new Promise(resolve => server.close(resolve));
            }
        });
    });

    describe('Feature 1 & R4: Timers with Explicit Off (0) & Expiry Behavior', () => {
        test('timers default to 0 (Off), normalize "off"/null/clamping, and schedule nothing when Off', () => {
            const gm = new GameManager(createMockIo());
            const cfg = gm.normalizeConfig({
                turnTimerSeconds: 'off',
                voteTimerSeconds: null,
                discussionTimerSeconds: 5, // clamped up to 15
                glitchGuessTimerSeconds: 500 // clamped down to 180
            }, 4);

            expect(cfg.turnTimerSeconds).toBe(0);
            expect(cfg.voteTimerSeconds).toBe(0);
            expect(cfg.discussionTimerSeconds).toBe(15);
            expect(cfg.glitchGuessTimerSeconds).toBe(180);

            const roomId = gm.createRoom('A', 's1');
            gm.joinRoom(roomId, 'B', 's2');
            gm.joinRoom(roomId, 'C', 's3');
            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0, turnTimerSeconds: 0, voteTimerSeconds: 0 }, 's1');

            const room = gm.rooms.get(roomId);
            expect(room.phaseDeadline).toBeNull();
            expect(room.timerDuration).toBe(0);
            expect(gm.roomTimers.has(roomId)).toBe(false);

            // Advancing timers with Off enabled must NOT auto-submit anything
            jest.advanceTimersByTime(300000);
            expect(room.descriptions).toEqual([]);
            expect(room.phase).toBe('DESCRIPTION');
        });

        test('turn, discussion, and vote timers auto-advance on expiry and start turn timer only after ROUND_TRANSITION', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            const roomId = gm.createRoom('A', 's1');
            gm.joinRoom(roomId, 'B', 's2');
            gm.joinRoom(roomId, 'C', 's3');

            gm.startGame(roomId, {
                ucCount: 1,
                mrWhiteCount: 0,
                turnTimerSeconds: 20,
                discussionTimerSeconds: 15,
                voteTimerSeconds: 25
            }, 's1');
            const room = gm.rooms.get(roomId);
            expect(room.phase).toBe('DESCRIPTION');
            expect(room.timerDuration).toBe(20);
            expect(room.phaseDeadline).toBeGreaterThan(Date.now());

            // 1st speaker times out after 20s
            jest.advanceTimersByTime(20000);
            expect(room.descriptions).toHaveLength(1);
            expect(room.descriptions[0].text).toBe('(Timed out)');

            // 2nd & 3rd speakers submit normally
            gm.submitDescription(roomId, room.turnOrder[0], 'clue 2');
            gm.submitDescription(roomId, room.turnOrder[0], 'clue 3');

            // Enters DISCUSSION with 15s timer
            expect(room.phase).toBe('DISCUSSION');
            expect(room.timerDuration).toBe(15);

            // Discussion timer expires -> enters VOTING with 25s timer
            jest.advanceTimersByTime(15000);
            expect(room.phase).toBe('VOTING');
            expect(room.timerDuration).toBe(25);

            // Vote timer expires -> auto-submits SKIP for non-voters & resolves voting -> ROUND_TRANSITION
            jest.advanceTimersByTime(25000);
            expect(room.phase).toBe('ROUND_TRANSITION');
            expect(room.timerDuration).toBe(0);
            expect(room.phaseDeadline).toBeNull();

            // After 5s transition -> DESCRIPTION + turnTimer restarts (20s)
            jest.advanceTimersByTime(5000);
            expect(room.phase).toBe('DESCRIPTION');
            expect(room.timerDuration).toBe(20);
            expect(room.phaseDeadline).toBeGreaterThan(Date.now());
        });
    });

    describe('Feature 2: Word Categories, Custom Packs & Non-Repeating Session Deck', () => {
        test('rejects CUSTOM category without valid pairs, filters custom pairs, and pops without repeats across rounds/rerolls/rematches', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            const roomId = gm.createRoom('A', 's1');
            gm.joinRoom(roomId, 'B', 's2');
            gm.joinRoom(roomId, 'C', 's3');

            const emptyCustomErr = gm.startGame(roomId, {
                ucCount: 1,
                mrWhiteCount: 0,
                category: 'CUSTOM',
                customWords: [['Same', 'same'], ['', 'Valid']]
            }, 's1');
            expect(emptyCustomErr.error).toMatch(/custom word pack/i);

            const customPairs = [['Alpha', 'Beta'], ['Gamma', 'Delta'], ['Epsilon', 'Zeta']];
            gm.startGame(roomId, {
                ucCount: 1,
                mrWhiteCount: 0,
                category: 'CUSTOM',
                customWords: customPairs
            }, 's1');

            const room = gm.rooms.get(roomId);
            const seenPairs = new Set([JSON.stringify([...room.wordPair].sort())]);
            expect(room.deckStatus).toEqual({ remaining: 2, total: 3 });

            // Sanitized room strips customWords during PLAYING
            const sanitized = gm.sanitizeRoom(room);
            expect(sanitized.config.customWords).toEqual([]);
            expect(sanitized.config.customWordCount).toBe(3);
            expect(sanitized.sessionDeck).toBeUndefined();
            expect(sanitized.deckStatus).toEqual({ remaining: 2, total: 3 });

            // Reroll draws 2nd unique pair
            gm.rerollWords(roomId, 's1');
            seenPairs.add(JSON.stringify([...room.wordPair].sort()));
            expect(room.deckStatus).toEqual({ remaining: 1, total: 3 });

            // Rematch after GAMEOVER draws 3rd unique pair
            room.status = 'GAMEOVER';
            room.phase = 'GAMEOVER';
            gm.rematch(roomId, 's1');
            seenPairs.add(JSON.stringify([...room.wordPair].sort()));
            expect(room.deckStatus).toEqual({ remaining: 0, total: 3 });
            expect(seenPairs.size).toBe(3);

            // Next reroll reshuffles deck cleanly
            gm.rerollWords(roomId, 's1');
            expect(room.deckStatus).toEqual({ remaining: 2, total: 3 });
        });
    });

    describe('Feature 5: The gLiTcH Last-Guess Mechanic', () => {
        test('correct Glitch guess wins immediately with +3 pts; wrong/skip/timeout falls back to checkWinCondition', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });

            s0.trigger('start_game', {
                roomId,
                config: { ucCount: 0, mrWhiteCount: 1, glitchLastGuess: true, glitchGuessTimerSeconds: 30 }
            });

            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[0].word = 'Coffee';
            room.players[1].role = 'PACK';
            room.players[1].word = 'Coffee';
            room.players[2].role = 'GLITCH';
            room.players[2].word = 'You are The gLiTcH';
            room.packWord = 'Coffee';
            room.phase = 'VOTING';
            room.votes = {};

            // Vote out Charlie (GLITCH)
            s0.trigger('submit_vote', { roomId, targetId: 's2' });
            s1.trigger('submit_vote', { roomId, targetId: 's2' });
            s2.trigger('submit_vote', { roomId, targetId: 's0' });

            expect(room.status).toBe('PLAYING');
            expect(room.phase).toBe('GLITCH_GUESS');
            expect(room.glitchGuessState).toEqual({ playerId: 's2', playerName: 'Charlie' });
            expect(gm.sanitizeRoom(room).glitchGuessState.packWord).toBeUndefined();
            expect(s2._received.some(m => m.event === 'glitch_guess_prompt')).toBe(true);

            // Non-Glitch cannot submit guess
            s0.trigger('submit_glitch_guess', { roomId, guess: 'Coffee' });
            expect(s0._received.some(m => m.event === 'error')).toBe(true);

            // Glitch submits case-insensitive exact match
            s2.trigger('submit_glitch_guess', { roomId, guess: '  coffee ' });
            expect(room.status).toBe('GAMEOVER');
            expect(room.phase).toBe('GAMEOVER');
            expect(room.winners).toBe('GLITCH');

            const charlieScore = room.scoreboard.find(e => e.name === 'Charlie');
            expect(charlieScore).toMatchObject({ points: 3, wins: 1, gamesPlayed: 1 });
        });

        test('skip_glitch_guess and timeout resolve as miss and award PACK win when no other imposters remain', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.startGame(roomId, { ucCount: 0, mrWhiteCount: 1, glitchLastGuess: true, glitchGuessTimerSeconds: 0 }, 's0');

            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'GLITCH';
            room.packWord = 'Apple';
            room.phase = 'VOTING';
            room.votes = {};

            gm.submitVote(roomId, 's0', 's2');
            gm.submitVote(roomId, 's1', 's2');
            gm.submitVote(roomId, 's2', 's0');
            expect(room.phase).toBe('GLITCH_GUESS');

            // Host skips guess when timer is Off
            const skipRes = gm.skipGlitchGuess(roomId, 's0');
            expect(skipRes).toEqual({ success: true });
            expect(room.status).toBe('GAMEOVER');
            expect(room.winners).toBe('PACK');
        });

        test('glitchGuessTimerSeconds > 0 auto-misses on timeout via jest.advanceTimersByTime', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.startGame(roomId, {
                ucCount: 0,
                mrWhiteCount: 1,
                glitchLastGuess: true,
                glitchGuessTimerSeconds: 20
            }, 's0');

            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'GLITCH';
            room.packWord = 'Mountain';
            room.phase = 'VOTING';
            room.votes = {};

            gm.submitVote(roomId, 's0', 's2');
            gm.submitVote(roomId, 's1', 's2');
            gm.submitVote(roomId, 's2', 's0');

            expect(room.status).toBe('PLAYING');
            expect(room.phase).toBe('GLITCH_GUESS');
            expect(room.timerDuration).toBe(20);
            expect(room.phaseDeadline).toBeGreaterThan(Date.now());

            jest.advanceTimersByTime(20000);

            const resultEv = io.emitted.filter(e => e.event === 'glitch_guess_result').pop();
            expect(resultEv).toBeDefined();
            expect(resultEv.payload).toMatchObject({
                playerId: 's2',
                playerName: 'Charlie',
                guess: null,
                correct: false,
                timedOut: true
            });
            expect(room.status).toBe('GAMEOVER');
            expect(room.phase).toBe('GAMEOVER');
            expect(room.winners).toBe('PACK');
        });
    });

    describe('Feature 6: Host Kick & Transfer Host', () => {
        test('kick_player removes player, blocks rejoin, and transfers host on transfer_host', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });

            // Non-host cannot kick
            s1.trigger('kick_player', { roomId, targetId: 's2' });
            expect(s1._received.some(m => m.event === 'error')).toBe(true);

            // Host kicks Charlie
            s0.trigger('kick_player', { roomId, targetId: 's2' });
            expect(s2._received.some(m => m.event === 'kicked_from_room')).toBe(true);
            expect(s1._received.some(m => m.event === 'player_kicked')).toBe(true);

            // Kicked player cannot rejoin (token revoked) and cannot re-join via join_room across LOBBY/PLAYING/GAMEOVER
            const s2RetryJoin = io.connectSocket('s2_retry_join');
            s2RetryJoin.trigger('join_room', { roomId, playerName: 'charlie' });
            expect(s2RetryJoin._received.some(m => m.event === 'error' && /removed/i.test(m.payload))).toBe(true);

            // Now test kick during PLAYING where token is revoked and kickedNames blocks rejoin/join
            const s3 = io.connectSocket('s3');
            const s4 = io.connectSocket('s4');
            s3.trigger('join_room', { roomId, playerName: 'Dave' });
            const daveToken = s3._received.find(m => m.event === 'room_created').payload.sessionToken;
            s4.trigger('join_room', { roomId, playerName: 'Eve' });
            s0.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0 } });

            const room = gm.rooms.get(roomId);
            room.players.forEach(p => { p.role = 'PACK'; });
            room.players[1].role = 'SIGMA'; // Bob is SIGMA

            s0.trigger('kick_player', { roomId, targetId: 's3' }); // Kick Dave (PACK)
            expect(s3._received.some(m => m.event === 'kicked_from_room')).toBe(true);

            const s3Retry = io.connectSocket('s3_retry');
            s3Retry.trigger('rejoin_game', { roomId, playerName: 'Dave', sessionToken: daveToken });
            expect(s3Retry._received.some(m => m.event === 'rejoin_failed' && /invalid session token|removed/i.test(m.payload))).toBe(true);

            s3Retry.trigger('join_room', { roomId, playerName: 'DAVE' });
            expect(s3Retry._received.some(m => m.event === 'error' && /removed/i.test(m.payload))).toBe(true);

            // Transfer host to Eve (s4)
            s0.trigger('transfer_host', { roomId, targetId: 's4' });
            expect(room.players.find(p => p.id === 's0').isHost).toBe(false);
            expect(room.players.find(p => p.id === 's4').isHost).toBe(true);
        });
    });

    describe('Feature 8, 9, 10: Verbal Mode, Ballot Reveal & Discussion Lock', () => {
        test('verbal mode advances turn safely; discussion locks voting until ready/force; voting_result reveals ballots', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });

            s0.trigger('start_game', {
                roomId,
                config: {
                    ucCount: 1,
                    mrWhiteCount: 0,
                    verbalMode: true,
                    discussionEnabled: true,
                    discussionTimerSeconds: 0
                }
            });

            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'SIGMA';

            // Non-host non-speaker cannot advance verbal turn
            const nonSpeaker = room.players.find(p => !p.isHost && p.id !== room.turnOrder[0]);
            const nonSpeakerSocket = io.sockets.get(nonSpeaker.id);
            nonSpeakerSocket.trigger('advance_verbal_turn', { roomId });
            expect(nonSpeakerSocket._received.some(m => m.event === 'error')).toBe(true);

            // Host advances all 3 verbal turns
            for (let i = 0; i < 3; i++) {
                s0.trigger('advance_verbal_turn', { roomId });
            }
            expect(room.descriptions.every(d => d.isVerbal && d.text === '🎙️ Spoken aloud')).toBe(true);
            expect(room.phase).toBe('DISCUSSION');

            // Votes are rejected during DISCUSSION
            s0.trigger('submit_vote', { roomId, targetId: 's2' });
            expect(Object.keys(room.votes)).toHaveLength(0);

            // Ready-to-vote lock: 2 of 3 ready stays in DISCUSSION, 3rd transitions to VOTING
            s0.trigger('toggle_ready_vote', { roomId });
            s1.trigger('toggle_ready_vote', { roomId });
            expect(room.phase).toBe('DISCUSSION');
            s2.trigger('toggle_ready_vote', { roomId });
            expect(room.phase).toBe('VOTING');

            // Cast votes and verify ballots reveal
            s0.trigger('submit_vote', { roomId, targetId: 's2' });
            s1.trigger('submit_vote', { roomId, targetId: 's2' });
            s2.trigger('submit_vote', { roomId, targetId: 'SKIP' });

            const voteResult = io.emitted.filter(e => e.event === 'voting_result').pop().payload;
            expect(voteResult.round).toBe(1);
            expect(voteResult.result).toBe('Eliminated');
            expect(voteResult.ballots).toHaveLength(3);
            expect(voteResult.ballots).toEqual(expect.arrayContaining([
                { voterId: 's0', voterName: 'Alice', targetId: 's2', targetName: 'Charlie' },
                { voterId: 's1', voterName: 'Bob', targetId: 's2', targetName: 'Charlie' },
                { voterId: 's2', voterName: 'Charlie', targetId: 'SKIP', targetName: 'SKIP' }
            ]));
            expect(room.lastVoteBallots).toEqual(voteResult);
        });

        test('discussion auto-advances when unready player disconnects and host force_start_vote works', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');
            const s3 = io.connectSocket('s3');

            s0.trigger('create_room', { playerName: 'P0' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'P1' });
            s2.trigger('join_room', { roomId, playerName: 'P2' });
            s3.trigger('join_room', { roomId, playerName: 'P3' });

            s0.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0, discussionEnabled: true } });
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'SIGMA';
            room.players[3].role = 'PACK';

            for (let i = 0; i < 4; i++) {
                gm.submitDescription(roomId, room.turnOrder[0], `c${i}`);
            }
            expect(room.phase).toBe('DISCUSSION');

            // Non-host force_start_vote is rejected
            s1.trigger('force_start_vote', { roomId });
            expect(s1._received.some(m => m.event === 'error' && /host/i.test(m.payload))).toBe(true);
            expect(room.phase).toBe('DISCUSSION');

            // Host force_start_vote immediately transitions to VOTING
            s0.trigger('force_start_vote', { roomId });
            expect(room.phase).toBe('VOTING');
            expect(io.emitted.some(e => e.event === 'phase_change' && e.payload.phase === 'VOTING')).toBe(true);

            // Also verify discussion auto-advances when last unready player disconnects
            room.phase = 'DISCUSSION';
            room.readyToVote = [];
            gm.toggleReadyVote(roomId, 's0');
            gm.toggleReadyVote(roomId, 's1');
            gm.toggleReadyVote(roomId, 's2');
            expect(room.phase).toBe('DISCUSSION');

            // Unready s3 (PACK) disconnects -> all remaining alive (s0, s1, s2) are ready -> VOTING!
            gm.handleDisconnect('s3');
            expect(room.phase).toBe('VOTING');
        });
    });

    describe('Feature 11, 12, 13, 15: First Speaker Never gLiTcH, Scoreboard, Rematch, Avatars & Spectators', () => {
        test('firstSpeakerNeverGlitch prevents GLITCH from starting Round 1', () => {
            const gm = new GameManager(createMockIo());
            const roomId = gm.createRoom('A', 's0');
            gm.joinRoom(roomId, 'B', 's1');
            gm.joinRoom(roomId, 'C', 's2');

            for (let i = 0; i < 25; i++) {
                const room = gm.rooms.get(roomId);
                room.status = 'LOBBY';
                const started = gm.startGame(roomId, { ucCount: 0, mrWhiteCount: 1, firstSpeakerNeverGlitch: true }, 's0');
                expect(started.error).toBeUndefined();
                const firstSpeaker = room.players.find(p => p.id === room.roundStartPlayerId);
                expect(firstSpeaker.role).not.toBe('GLITCH');
            }
        });

        test('canonical scoreboard formula, avatar updates, spectator queue, and rematch promotion', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s0.trigger('create_room', { playerName: 'Alice', avatar: '🦊' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob', avatar: 2 });
            s2.trigger('join_room', { roomId, playerName: 'Charlie', avatar: 5 });

            // Update avatar
            s1.trigger('update_avatar', { roomId, avatar: '🤖' });
            const room = gm.rooms.get(roomId);
            expect(room.players.find(p => p.id === 's1').avatar).toBe('🤖');

            // Start Match 1
            s0.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 1, glitchLastGuess: false } });
            room.players[0].role = 'PACK';
            room.players[1].role = 'SIGMA';
            room.players[2].role = 'GLITCH';

            // Late-joiner Dave joins mid-game as spectator
            const s3 = io.connectSocket('s3');
            s3.trigger('join_room', { roomId, playerName: 'Dave', avatar: 7 });
            const dave = room.players.find(p => p.id === 's3');
            expect(dave.isSpectator).toBe(true);
            expect(dave.isAlive).toBe(false);
            expect(s3._received.some(m => m.event === 'your_info')).toBe(false);
            expect(s3._received.some(m => m.event === 'notification')).toBe(true);

            // Spectator cannot vote or submit descriptions
            room.phase = 'VOTING';
            s3.trigger('submit_vote', { roomId, targetId: 's1' });
            expect(room.votes['s3']).toBeUndefined();

            // Simulate SIGMA win where GLITCH (Charlie) was eliminated and SIGMA (Bob) survived
            room.players[2].isAlive = false; // GLITCH eliminated
            room.players[0].isAlive = false; // PACK eliminated
            gm._endGameWithWinner(room, 'SIGMA');

            expect(room.scoreboard).toEqual(expect.arrayContaining([
                { name: 'Bob', avatar: '🤖', points: 2, wins: 1, gamesPlayed: 1 },
                { name: 'Charlie', avatar: 5, points: 1, wins: 1, gamesPlayed: 1 },
                { name: 'Alice', avatar: '🦊', points: 0, wins: 0, gamesPlayed: 1 }
            ]));
            // Spectator Dave did NOT get gamesPlayed incremented
            expect(room.scoreboard.find(e => e.name === 'Dave')).toBeUndefined();

            // Charlie disconnects on GAMEOVER, Dave (spectator) is connected -> 3 connected players remain (Alice, Bob, Dave)
            gm.handleDisconnect('s2');
            s0.trigger('rematch', { roomId });

            expect(room.status).toBe('PLAYING');
            expect(room.matchCount).toBe(2);
            expect(room.players.map(p => p.name)).toEqual(['Alice', 'Bob', 'Dave']);
            // Dave promoted from spectator to active player!
            expect(room.players.find(p => p.name === 'Dave').isSpectator).toBe(false);
            expect(room.players.find(p => p.name === 'Dave').isAlive).toBe(true);
            expect(s3._received.some(m => m.event === 'your_info')).toBe(true);
        });

        test('typing and reaction events include playerName / senderName', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob' });

            s0.trigger('typing_start', { roomId });
            const typingEv = s1._received.find(m => m.event === 'player_typing');
            expect(typingEv.payload).toEqual({ playerId: 's0', playerName: 'Alice', isTyping: true });

            s1.trigger('send_reaction', { roomId, emoji: '🔥' });
            const reactEv = s0._received.find(m => m.event === 'receive_reaction');
            expect(reactEv.payload.emoji).toBe('🔥');
            expect(reactEv.payload.senderName).toBe('Bob');
        });
    });

    describe('Milestone 1 Remediation & Parity Suite', () => {
        test('WORD_PAIRS has 121 deduplicated pairs with zero duplicate words', () => {
            const seenWords = new Set();
            const dupes = [];
            for (const [w1, w2] of WORD_PAIRS) {
                for (const w of [w1, w2]) {
                    const key = w.trim().toLowerCase();
                    if (seenWords.has(key)) dupes.push(w);
                    seenWords.add(key);
                }
            }
            expect(WORD_PAIRS).toHaveLength(121);
            expect(dupes).toEqual([]);
            expect(WORD_CATEGORIES.MEDIUM).toContainEqual(['Shark', 'Octopus']);
            expect(WORD_CATEGORIES.TRICKY).toContainEqual(['Pill', 'Capsule']);
            expect(WORD_CATEGORIES.TRICKY).toContainEqual(['Bridge', 'Overpass']);
        });

        test('Glitch 30s disconnect grace timer pauses/resumes remaining time, isolates unrelated disconnects, and supports skip_glitch_guess', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');
            const s3 = io.connectSocket('s3');

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });
            const charlieToken = s2._received.find(m => m.event === 'room_created').payload.sessionToken;
            s3.trigger('join_room', { roomId, playerName: 'Dave' });

            s0.trigger('start_game', {
                roomId,
                config: { ucCount: 0, mrWhiteCount: 1, glitchLastGuess: true, glitchGuessTimerSeconds: 20 }
            });
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'GLITCH';
            room.players[3].role = 'PACK';
            room.packWord = 'Ocean';
            room.phase = 'VOTING';
            room.votes = {};

            // Vote out Charlie (GLITCH)
            s0.trigger('submit_vote', { roomId, targetId: 's2' });
            s1.trigger('submit_vote', { roomId, targetId: 's2' });
            s2.trigger('submit_vote', { roomId, targetId: 's0' });
            s3.trigger('submit_vote', { roomId, targetId: 's2' });
            expect(room.phase).toBe('GLITCH_GUESS');

            // Advance 12s -> 8s remaining (< 15s clamp threshold)
            jest.advanceTimersByTime(12000);

            // Unrelated player Dave disconnects during GLITCH_GUESS -> does NOT abort GLITCH_GUESS
            gm.handleDisconnect('s3');
            expect(room.status).toBe('PLAYING');
            expect(room.phase).toBe('GLITCH_GUESS');

            // Glitch disconnects unexpectedly -> enters 30s grace pause
            gm.handleDisconnect('s2');
            expect(room.status).toBe('PLAYING');
            expect(room.phase).toBe('GLITCH_GUESS');
            expect(room.glitchGuessState.paused).toBe(true);
            expect(room.glitchGuessState.graceDeadline).toBeGreaterThan(Date.now());
            const sanitizedPaused = gm.sanitizeRoom(room);
            expect(sanitizedPaused.glitchGuessState).toEqual({
                playerId: 's2',
                playerName: 'Charlie',
                paused: true,
                graceDeadline: room.glitchGuessState.graceDeadline
            });
            expect(sanitizedPaused.glitchGuessState.pausedRemainingMs).toBeUndefined();

            // Advance 10s within 30s grace window -> Glitch is still allowed to reconnect
            jest.advanceTimersByTime(10000);
            expect(room.phase).toBe('GLITCH_GUESS');

            const s2New = io.connectSocket('s2_new');
            s2New.trigger('rejoin_game', { roomId, playerName: 'Charlie', sessionToken: charlieToken });

            expect(room.glitchGuessState.paused).toBe(false);
            expect(room.glitchGuessState.graceDeadline).toBeNull();
            expect(room.glitchGuessState.playerId).toBe('s2_new');
            // Preserved ~8s remaining (NOT clamped up to 15s!)
            expect(room.timerDuration).toBe(8);
            const resumedSync = io.emitted.filter(e => e.event === 'timer_sync').pop();
            expect(resumedSync.payload.paused).toBe(false);
            expect(resumedSync.payload.graceDeadline).toBeNull();
            expect(s2New._received.some(m => m.event === 'glitch_guess_prompt' && m.payload.paused === false)).toBe(true);

            // Disconnect again and let 30s grace timer expire -> resolves as missed
            gm.handleDisconnect('s2_new');
            expect(room.glitchGuessState.paused).toBe(true);

            // Host can immediately resume via skip_glitch_guess even when timer > 0
            s0.trigger('skip_glitch_guess', { roomId });
            const skipRes = io.emitted.filter(e => e.event === 'glitch_guess_result').pop();
            expect(skipRes.payload).toMatchObject({
                playerId: 's2_new',
                playerName: 'Charlie',
                guess: null,
                correct: false,
                skipped: true,
                disconnected: true
            });
            expect(room.status).toBe('GAMEOVER');
            expect(room.winners).toBe('PACK');
        });

        test('Glitch 30s grace timer expiry ends guess as timedOut + disconnected and Glitch leave_room resolves immediately', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.startGame(roomId, { ucCount: 0, mrWhiteCount: 1, glitchLastGuess: true, glitchGuessTimerSeconds: 0 }, 's0');

            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'GLITCH';
            room.packWord = 'River';
            room.phase = 'VOTING';
            room.votes = {};
            gm.submitVote(roomId, 's0', 's2');
            gm.submitVote(roomId, 's1', 's2');
            gm.submitVote(roomId, 's2', 's0');
            expect(room.phase).toBe('GLITCH_GUESS');

            // Unexpected disconnect with untimed guess -> 30s grace timer
            gm.handleDisconnect('s2');
            expect(room.glitchGuessState.paused).toBe(true);
            jest.advanceTimersByTime(30000);

            const timeoutEv = io.emitted.filter(e => e.event === 'glitch_guess_result').pop();
            expect(timeoutEv.payload).toMatchObject({
                playerId: 's2',
                playerName: 'Charlie',
                guess: null,
                correct: false,
                timedOut: true,
                disconnected: true
            });
            expect(room.status).toBe('GAMEOVER');
            expect(room.winners).toBe('PACK');

            // Second match: explicit leave_room during GLITCH_GUESS resolves immediately without 30s wait
            room.status = 'GAMEOVER';
            gm.rejoinGame(roomId, 'Charlie', 's2_re', gm.issueSessionToken(roomId, 'Charlie'));
            gm.rematch(roomId, 's0');
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'GLITCH';
            room.phase = 'VOTING';
            room.votes = {};
            gm.submitVote(roomId, 's0', 's2_re');
            gm.submitVote(roomId, 's1', 's2_re');
            gm.submitVote(roomId, 's2_re', 's0');
            expect(room.phase).toBe('GLITCH_GUESS');

            gm.leaveRoom(roomId, 's2_re');
            expect(room.status).toBe('GAMEOVER');
            expect(room.winners).toBe('PACK');
        });

        test('rejoin_game enforces 256-bit SHA-256 token auth, throttling, oldSocket eviction, and token revocation', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');

            s0.trigger('create_room', { playerName: 'Alice' });
            const created = s0._received.find(m => m.event === 'room_created').payload;
            const roomId = created.roomId;
            expect(created.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            const bobJoined = s1._received.find(m => m.event === 'room_created').payload;
            const bobToken = bobJoined.sessionToken;
            expect(bobToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

            // sessionToken is never broadcast in room_update or player_joined
            const roomUpdates = io.emitted.filter(e => e.event === 'room_update');
            for (const ev of roomUpdates) {
                expect(JSON.stringify(ev.payload)).not.toContain(bobToken);
                expect(JSON.stringify(ev.payload)).not.toContain(created.sessionToken);
            }
            // Server stores only SHA-256 hex digest, not raw token
            const storedDigest = gm.roomSessionHashes.get(roomId).get('bob');
            expect(storedDigest).toMatch(/^[a-f0-9]{64}$/);
            expect(storedDigest).not.toBe(bobToken);

            s2.trigger('join_room', { roomId, playerName: 'Charlie' });

            // Wrong token rejected; 5 failed attempts trigger 15s throttle
            const badSocket = io.connectSocket('bad');
            for (let i = 0; i < 5; i++) {
                badSocket.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: 'wrong-token' });
            }
            badSocket.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: bobToken });
            expect(badSocket._received[badSocket._received.length - 1]).toEqual({
                event: 'rejoin_failed',
                payload: 'Too many rejoin attempts. Please wait.'
            });

            // Advance 15s -> throttle expires and valid token works + evicts oldSocket
            jest.advanceTimersByTime(15000);
            const s1New = io.connectSocket('s1_new');
            s1New.trigger('rejoin_game', { roomId, playerName: 'bob', sessionToken: bobToken });
            expect(s1._joinedRooms.has(roomId)).toBe(false);
            expect(s1New._joinedRooms.has(roomId)).toBe(true);

            // Same token remains valid across subsequent reconnect
            const s1Third = io.connectSocket('s1_third');
            s1Third.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: bobToken });
            expect(s1New._joinedRooms.has(roomId)).toBe(false);
            expect(s1Third._joinedRooms.has(roomId)).toBe(true);

            // Leave revokes token
            s1Third.trigger('leave_room', { roomId });
            const s1AfterLeave = io.connectSocket('s1_after_leave');
            s1AfterLeave.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: bobToken });
            expect(s1AfterLeave._received.some(m => m.event === 'rejoin_failed' && /invalid session token/i.test(m.payload))).toBe(true);
        });

        test('rerollWords rejects GLITCH_GUESS, excludes disconnected/left/kicked players from turnOrder, and validates deck before clearing timer', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.joinRoom(roomId, 'Dave', 's3');
            gm.joinRoom(roomId, 'Eve', 's4');
            gm.joinRoom(roomId, 'Frank', 's5');

            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 1, turnTimerSeconds: 30 }, 's0');
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'PACK';
            room.players[3].role = 'PACK';
            room.players[4].role = 'SIGMA';
            room.players[5].role = 'GLITCH';

            // Disconnect Bob transiently, kick Charlie
            gm.handleDisconnect('s1');
            gm.kickPlayer(roomId, 's0', 's2');

            // Reroll must NOT put disconnected Bob or kicked Charlie into turnOrder
            const res = gm.rerollWords(roomId, 's0');
            expect(res).toEqual({ success: true });
            expect(room.turnOrder).not.toContain('s1');
            expect(room.turnOrder).not.toContain('s2');
            expect(room.players.find(p => p.id === 's1').isAlive).toBe(false);
            // Transiently disconnected Bob still gets updated word for if he rejoins
            expect(room.players.find(p => p.id === 's1').word).toBe(room.packWord);

            // If deck error occurs (e.g. CUSTOM with 0 pairs), timer must NOT be cleared
            room.config.category = 'CUSTOM';
            room.config.customWords = [];
            expect(gm.roomTimers.has(roomId)).toBe(true);
            const errRes = gm.rerollWords(roomId, 's0');
            expect(errRes.error).toMatch(/custom word pack/i);
            expect(gm.roomTimers.has(roomId)).toBe(true);

            // Reroll rejected during GLITCH_GUESS
            room.config.category = 'ALL';
            room.phase = 'GLITCH_GUESS';
            expect(gm.rerollWords(roomId, 's0').error).toMatch(/glitch guess/i);
        });

        test('startGame LOBBY guard, rematch pre-mutation validation, returnToLobby role preservation, and kicked scoreboard exclusion', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            const roomId = gm.createRoom('Alice', 's0');
            gm.joinRoom(roomId, 'Bob', 's1');
            gm.joinRoom(roomId, 'Charlie', 's2');
            gm.joinRoom(roomId, 'Dave', 's3');

            gm.startGame(roomId, { ucCount: 1, mrWhiteCount: 0 }, 's0');
            const room = gm.rooms.get(roomId);

            // startGame rejects when not in LOBBY
            expect(gm.startGame(roomId, room.config, 's0').error).toMatch(/already in progress/i);

            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'SIGMA';
            room.players[3].role = 'PACK';

            // Kick Dave during PLAYING -> Dave must be excluded from scoreboard
            gm.kickPlayer(roomId, 's0', 's3');
            gm._endGameWithWinner(room, 'PACK');
            expect(room.scoreboard.find(e => e.name === 'Dave')).toBeUndefined();

            // Rematch fails BEFORE mutating players/roles/spectators if < 3 connected remain
            gm.handleDisconnect('s2'); // Now only s0 and s1 connected (2 < 3)
            const beforePlayers = room.players.map(p => ({ id: p.id, role: p.role, word: p.word }));
            const rematchErr = gm.rematch(roomId, 's0');
            expect(rematchErr.error).toMatch(/at least 3 connected/i);
            expect(room.players.map(p => ({ id: p.id, role: p.role, word: p.word }))).toEqual(beforePlayers);

            // returnToLobby preserves role/word until all connected players return
            gm.returnToLobby(roomId, 's0');
            expect(room.status).toBe('GAMEOVER');
            expect(room.players[0].role).toBe('PACK');
            expect(room.players[0].word).toBeTruthy();

            gm.returnToLobby(roomId, 's1');
            expect(room.status).toBe('LOBBY');
            expect(room.players[0].role).toBeNull();
        });

        test('imposter cap, discussionEnabled === false, case-insensitive names, 24-char limit, self-vote rejection, membership checks, and ROUND_TRANSITION rejoin', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            // Imposter cap & discussionEnabled === false
            expect(gm.normalizeConfig({ ucCount: 2, mrWhiteCount: 1 }, 4)).toMatchObject({ ucCount: 1, mrWhiteCount: 0 });
            expect(gm.normalizeConfig({ ucCount: 1, mrWhiteCount: 1 }, 5)).toMatchObject({ ucCount: 1, mrWhiteCount: 1 });
            expect(gm.normalizeConfig({ discussionEnabled: false, discussionTimerSeconds: 45 }, 4)).toMatchObject({
                discussionEnabled: false,
                discussionTimerSeconds: 0
            });
            expect(gm.normalizeCustomWords([
                ['  Alpha  ', '  Beta '],
                ['alpha', 'BETA'],
                ['a'.repeat(70), 'b']
            ])).toEqual([
                ['Alpha', 'Beta'],
                ['a'.repeat(60), 'b']
            ]);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');
            const s3 = io.connectSocket('s3');
            const sBad = io.connectSocket('sBad');

            // 25-char name rejected on create_room and join_room
            sBad.trigger('create_room', { playerName: 'a'.repeat(25) });
            expect(sBad._received.some(m => m.event === 'error' && /24 characters/i.test(m.payload))).toBe(true);

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;

            sBad.trigger('join_room', { roomId, playerName: 'b'.repeat(25) });
            expect(sBad._received.filter(m => m.event === 'error').pop().payload).toMatch(/24 characters/i);

            // Case-insensitive name collision rejected
            sBad.trigger('join_room', { roomId, playerName: 'alice' });
            expect(sBad._received.filter(m => m.event === 'error').pop().payload).toBe('Name taken');

            // Non-member socket cannot trigger typing, request_sync, or invalid emoji reactions
            const emittedBefore = io.emitted.length;
            sBad.trigger('typing_start', { roomId });
            sBad.trigger('request_sync', { roomId });
            sBad.trigger('send_reaction', { roomId, emoji: '🔥' });
            expect(io.emitted.length).toBe(emittedBefore);

            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            const bobToken = s1._received.find(m => m.event === 'room_created').payload.sessionToken;
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });
            s3.trigger('join_room', { roomId, playerName: 'Dave' });

            // Invalid emoji ignored even for room member
            const emittedBeforeEmoji = io.emitted.length;
            s0.trigger('send_reaction', { roomId, emoji: '   ' });
            s0.trigger('send_reaction', { roomId, emoji: '123456789' });
            expect(io.emitted.length).toBe(emittedBeforeEmoji);

            s0.trigger('start_game', { roomId, config: { ucCount: 1, mrWhiteCount: 0 } });
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'PACK';
            room.players[3].role = 'SIGMA';

            // Spectator preserved on unexpected disconnect mid-PLAYING
            const sSpec = io.connectSocket('sSpec');
            sSpec.trigger('join_room', { roomId, playerName: 'Spec' });
            gm.handleDisconnect('sSpec');
            const specRecord = room.players.find(p => p.name === 'Spec');
            expect(specRecord).toBeDefined();
            expect(specRecord.isConnected).toBe(false);

            // Self-vote rejected
            room.phase = 'VOTING';
            room.votes = {};
            s0.trigger('submit_vote', { roomId, targetId: 's0' });
            expect(s0._received.some(m => m.event === 'error' && /yourself/i.test(m.payload))).toBe(true);
            expect(room.votes['s0']).toBeUndefined();

            // Skip voting -> ROUND_TRANSITION emits room_update & full_sync
            const fullSyncsBefore = io.emitted.filter(e => e.event === 'full_sync').length;
            s0.trigger('submit_vote', { roomId, targetId: 'SKIP' });
            s1.trigger('submit_vote', { roomId, targetId: 'SKIP' });
            s2.trigger('submit_vote', { roomId, targetId: 'SKIP' });
            s3.trigger('submit_vote', { roomId, targetId: 'SKIP' });
            expect(room.phase).toBe('ROUND_TRANSITION');
            expect(io.emitted.filter(e => e.event === 'full_sync').length).toBeGreaterThan(fullSyncsBefore);

            // Disconnect Bob during ROUND_TRANSITION then rejoin -> appended to end of turnOrder without displacing turnOrder[0]
            gm.handleDisconnect('s1');
            expect(room.phase).toBe('ROUND_TRANSITION');
            expect(room.turnOrder).not.toContain('s1');
            const firstSpeakerBefore = room.turnOrder[0];
            const s1New = io.connectSocket('s1_new');
            s1New.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: bobToken });
            expect(room.turnOrder[0]).toBe(firstSpeakerBefore);
            expect(room.turnOrder[room.turnOrder.length - 1]).toBe('s1_new');
        });

        test('mid-round DESCRIPTION/VOTING rejoin migrates descriptions/lastVoteBallots, broadcasts update_votes, and preserves glitchGuess on GAMEOVER rejoin', () => {
            const io = createMockIo();
            const gm = new GameManager(io);
            registerSocketHandlers(io, gm);

            const s0 = io.connectSocket('s0');
            const s1 = io.connectSocket('s1');
            const s2 = io.connectSocket('s2');
            const s3 = io.connectSocket('s3');

            s0.trigger('create_room', { playerName: 'Alice' });
            const roomId = s0._received.find(m => m.event === 'room_created').payload.roomId;
            s1.trigger('join_room', { roomId, playerName: 'Bob' });
            const bobToken = s1._received.find(m => m.event === 'room_created').payload.sessionToken;
            s2.trigger('join_room', { roomId, playerName: 'Charlie' });
            s3.trigger('join_room', { roomId, playerName: 'Dave' });
            const daveToken = s3._received.find(m => m.event === 'room_created').payload.sessionToken;

            s0.trigger('start_game', {
                roomId,
                config: { ucCount: 0, mrWhiteCount: 1, glitchLastGuess: true, glitchGuessTimerSeconds: 30 }
            });
            const room = gm.rooms.get(roomId);
            room.players[0].role = 'PACK';
            room.players[1].role = 'PACK';
            room.players[2].role = 'PACK';
            room.players[3].role = 'GLITCH';
            room.packWord = 'Sunset';
            room.turnOrder = ['s0', 's1', 's2', 's3'];
            gm._syncCurrentTurnIndex(room);

            // s0 speaks, then s1 disconnects before speaking
            s0.trigger('submit_description', { roomId, description: 'warm' });
            gm.handleDisconnect('s1');
            expect(room.turnOrder).toEqual(['s2', 's3']);

            // s1 rejoins during DESCRIPTION before speaking -> appended to end of turnOrder, s2 stays turnOrder[0]
            const s1New = io.connectSocket('s1_new');
            s1New.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: bobToken });
            expect(room.turnOrder).toEqual(['s2', 's3', 's1_new']);

            // s2 speaks, then s2 disconnects AFTER speaking -> must NOT re-enter turnOrder on rejoin
            s2.trigger('submit_description', { roomId, description: 'orange' });
            const charlieToken = s2._received.find(m => m.event === 'room_created').payload.sessionToken;
            gm.handleDisconnect('s2');
            const s2New = io.connectSocket('s2_new');
            s2New.trigger('rejoin_game', { roomId, playerName: 'Charlie', sessionToken: charlieToken });
            expect(room.turnOrder).toEqual(['s3', 's1_new']);
            expect(room.descriptions.find(d => d.name === 'Charlie').playerId).toBe('s2_new');

            // Finish descriptions -> VOTING
            s3.trigger('submit_description', { roomId, description: 'horizon' });
            s1New.trigger('submit_description', { roomId, description: 'evening' });
            expect(room.phase).toBe('VOTING');

            // Rejoin during VOTING broadcasts update_votes to room
            const updateVotesBefore = io.emitted.filter(e => e.event === 'update_votes' && e.target === roomId).length;
            const s1New2 = io.connectSocket('s1_new2');
            s1New2.trigger('rejoin_game', { roomId, playerName: 'Bob', sessionToken: bobToken });
            const updateVotesAfter = io.emitted.filter(e => e.event === 'update_votes' && e.target === roomId).length;
            expect(updateVotesAfter).toBeGreaterThan(updateVotesBefore);

            // Vote out Dave (GLITCH) -> Dave guesses right -> GAMEOVER with glitchGuess
            s0.trigger('submit_vote', { roomId, targetId: 's3' });
            s1New2.trigger('submit_vote', { roomId, targetId: 's3' });
            s2New.trigger('submit_vote', { roomId, targetId: 's3' });
            s3.trigger('submit_vote', { roomId, targetId: 's0' });
            expect(room.phase).toBe('GLITCH_GUESS');

            s3.trigger('submit_glitch_guess', { roomId, guess: 'Sunset' });
            expect(room.status).toBe('GAMEOVER');
            expect(room.winners).toBe('GLITCH');
            expect(room.glitchGuess).toEqual({
                playerId: 's3',
                playerName: 'Dave',
                guess: 'Sunset',
                correct: true
            });

            // Rejoin during GAMEOVER preserves glitchGuess and migrates lastVoteBallots
            const s3New = io.connectSocket('s3_new');
            s3New.trigger('rejoin_game', { roomId, playerName: 'Dave', sessionToken: daveToken });
            const gameOverEv = s3New._received.find(m => m.event === 'game_over');
            expect(gameOverEv.payload.glitchGuess).toEqual({
                playerId: 's3',
                playerName: 'Dave',
                guess: 'Sunset',
                correct: true
            });
            expect(room.lastVoteBallots.ballots.some(b => b.voterId === 's3_new')).toBe(true);
            expect(room.lastVoteBallots.ballots.some(b => b.targetId === 's3_new')).toBe(true);

            // Rematch resets glitchGuess
            s0.trigger('rematch', { roomId });
            expect(room.glitchGuess).toBeNull();
        });
    });
});
