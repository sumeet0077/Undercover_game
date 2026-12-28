import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockSocket = vi.hoisted(() => {
    const sock = {
        id: 'p1',
        connected: true,
        handlers: {},
        on: vi.fn((event, handler) => {
            if (!sock.handlers[event]) sock.handlers[event] = [];
            sock.handlers[event].push(handler);
        }),
        off: vi.fn((event, handler) => {
            if (!sock.handlers[event]) return;
            if (handler) {
                sock.handlers[event] = sock.handlers[event].filter((h) => h !== handler);
            } else {
                delete sock.handlers[event];
            }
        }),
        connect: vi.fn(),
        emit: vi.fn(),
        disconnect: vi.fn(),
        volatile: {
            emit: vi.fn(),
        },
        trigger: (event, payload) => {
            const list = sock.handlers[event] || [];
            list.forEach((fn) => fn(payload));
        },
        reset: () => {
            sock.handlers = {};
            sock.connected = true;
            sock.on.mockClear();
            sock.off.mockClear();
            sock.connect.mockClear();
            sock.emit.mockClear();
            sock.disconnect.mockClear();
            sock.volatile.emit.mockClear();
        },
    };
    return sock;
});

const ioMock = vi.hoisted(() => vi.fn(() => mockSocket));

vi.mock('socket.io-client', () => ({
    default: ioMock,
}));

import { playWinSound, playRoleSound } from './utils/sound';
import GameRoom from './components/GameRoom';
import App from './App';

function createMockAudioContextClass() {
    const oscillators = [];
    class MockAudioContext {
        constructor() {
            this.currentTime = 0;
            this.destination = {};
        }
        createOscillator() {
            const osc = {
                type: 'sine',
                frequency: {
                    setValueAtTime: vi.fn(),
                    exponentialRampToValueAtTime: vi.fn(),
                },
                connect: vi.fn(),
                start: vi.fn(),
                stop: vi.fn(),
            };
            oscillators.push(osc);
            return osc;
        }
        createGain() {
            return {
                gain: {
                    setValueAtTime: vi.fn(),
                    linearRampToValueAtTime: vi.fn(),
                    exponentialRampToValueAtTime: vi.fn(),
                },
                connect: vi.fn(),
            };
        }
    }
    return { MockAudioContext, oscillators };
}

describe('sound.js (B1 regression)', () => {
    const originalAudioContext = window.AudioContext;

    afterEach(() => {
        window.AudioContext = originalAudioContext;
        vi.restoreAllMocks();
    });

    it('playWinSound plays Pack arpeggio for PACK and dark chord for SIGMA and GLITCH', () => {
        const packAudio = createMockAudioContextClass();
        window.AudioContext = packAudio.MockAudioContext;
        playWinSound('PACK');
        expect(packAudio.oscillators.length).toBe(4);
        expect(packAudio.oscillators.every((o) => o.type === 'triangle')).toBe(true);

        const sigmaAudio = createMockAudioContextClass();
        window.AudioContext = sigmaAudio.MockAudioContext;
        playWinSound('SIGMA');
        expect(sigmaAudio.oscillators.some((o) => o.type === 'sawtooth')).toBe(true);

        const glitchAudio = createMockAudioContextClass();
        window.AudioContext = glitchAudio.MockAudioContext;
        playWinSound('GLITCH');
        expect(glitchAudio.oscillators.some((o) => o.type === 'sawtooth')).toBe(true);
    });

    it('playRoleSound inverts audio for PACK vs SIGMA/GLITCH eliminations', () => {
        const packElimAudio = createMockAudioContextClass();
        window.AudioContext = packElimAudio.MockAudioContext;
        playRoleSound('PACK');
        expect(packElimAudio.oscillators.some((o) => o.type === 'sawtooth')).toBe(true);

        const sigmaElimAudio = createMockAudioContextClass();
        window.AudioContext = sigmaElimAudio.MockAudioContext;
        playRoleSound('SIGMA');
        expect(sigmaElimAudio.oscillators.length).toBe(4);
        expect(sigmaElimAudio.oscillators.every((o) => o.type === 'triangle')).toBe(true);

        const glitchElimAudio = createMockAudioContextClass();
        window.AudioContext = glitchElimAudio.MockAudioContext;
        playRoleSound('GLITCH');
        expect(glitchElimAudio.oscillators.length).toBe(4);
        expect(glitchElimAudio.oscillators.every((o) => o.type === 'triangle')).toBe(true);
    });

    it('reuses singleton AudioContext across calls, resumes suspended context, and guards ding timer', () => {
        vi.useFakeTimers();
        const ctorSpy = vi.fn();
        const resumeSpy = vi.fn(() => Promise.resolve());
        const oscillators = [];
        class SingletonAudioContext {
            constructor() {
                ctorSpy();
                this.currentTime = 0;
                this.destination = {};
                this.state = 'suspended';
            }
            resume() {
                return resumeSpy();
            }
            createOscillator() {
                const osc = {
                    type: 'sine',
                    frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
                    connect: vi.fn(),
                    start: vi.fn(),
                    stop: vi.fn(),
                };
                oscillators.push(osc);
                return osc;
            }
            createGain() {
                return {
                    gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
                    connect: vi.fn(),
                };
            }
        }
        window.AudioContext = SingletonAudioContext;

        playWinSound('PACK');
        playWinSound('SIGMA');
        expect(ctorSpy).toHaveBeenCalledTimes(1);
        expect(resumeSpy).toHaveBeenCalledTimes(2);

        // Advancing timers after SIGMA cancelled PACK's pending ding should not create extra ding oscillator
        const oscCountAfterSigma = oscillators.length;
        vi.advanceTimersByTime(500);
        expect(oscillators.length).toBe(oscCountAfterSigma);
        vi.useRealTimers();
    });
});

describe('GameRoom.jsx (B5, B9, role & stylized gLiTcH regression)', () => {
    const basePlayers = [
        { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
        { id: 'p2', name: 'Bob', isHost: false, isAlive: true, isSpectator: false },
        { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false },
    ];

    beforeEach(() => {
        mockSocket.reset();
        Element.prototype.scrollIntoView = vi.fn();
    });

    it('renders during PLAYING, respects room.config.showRole, and preserves stylized The gLiTcH', () => {
        const playingRoomHiddenRole = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 1,
            currentTurnIndex: 0,
            turnOrder: ['p1', 'p2', 'p3'],
            players: basePlayers,
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: { showRole: false },
        };

        const { rerender } = render(
            <GameRoom
                room={playingRoomHiddenRole}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'PACK', word: 'Coffee' }}
            />
        );

        expect(screen.getByText('Round 1')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('Describe your word...')).toBeInTheDocument();

        fireEvent.click(screen.getByText('TAP TO REVEAL'));
        expect(screen.getByText('Coffee')).toBeInTheDocument();
        expect(screen.queryByText(/\(PACK\)/)).not.toBeInTheDocument();

        // When role is GLITCH, stylized "You are The gLiTcH" and "The gLiTcH" are shown even with showRole: false
        rerender(
            <GameRoom
                room={playingRoomHiddenRole}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'GLITCH', word: 'You are The gLiTcH' }}
            />
        );
        expect(screen.getByText(/You are The gLiTcH/)).toBeInTheDocument();
        expect(screen.getByText(/\(The gLiTcH\)/)).toBeInTheDocument();
    });

    it('renders cleanly for spectators without roleInfo during PLAYING', () => {
        const roomWithSpectator = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 2,
            currentTurnIndex: 0,
            turnOrder: ['p1', 'p2', 'p3'],
            players: [
                ...basePlayers,
                { id: 'spec1', name: 'Diana', isHost: false, isAlive: false, isSpectator: true },
            ],
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: { showRole: false },
        };

        render(
            <GameRoom
                room={roomWithSpectator}
                socket={mockSocket}
                myId="spec1"
                roleInfo={null}
            />
        );

        expect(screen.getByText('SPECTATING (Queued for next match)')).toBeInTheDocument();
        expect(screen.getByText('SPECTATING')).toBeInTheDocument();
    });

    it('derives gameResult on GAMEOVER rejoin without roleInfo and preserves THE gLiTcH WINS!', () => {
        const gameOverRoom = {
            id: 'ROOM1',
            status: 'GAMEOVER',
            phase: 'GAMEOVER',
            round: 2,
            winners: 'GLITCH',
            wordPair: ['Coffee', 'Tea'],
            players: [
                { id: 'p1', name: 'Alice', role: 'PACK', word: 'Coffee', isAlive: true, isSpectator: false },
                { id: 'p2', name: 'Bob', role: 'SIGMA', word: 'Tea', isAlive: true, isSpectator: false },
                { id: 'p3', name: 'Charlie', role: 'GLITCH', word: 'You are The gLiTcH', isAlive: false, isSpectator: false },
                { id: 'spec1', name: 'Diana', role: null, word: null, isAlive: false, isSpectator: true },
            ],
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: { showRole: false },
        };

        render(
            <GameRoom
                room={gameOverRoom}
                socket={mockSocket}
                myId="p1"
                roleInfo={null}
            />
        );

        expect(screen.getByText('THE gLiTcH WINS!')).toBeInTheDocument();
        expect(screen.getByText('SYSTEM REBOOT. The gLiTcH just stole your aura.')).toBeInTheDocument();
        expect(screen.getByText('THE gLiTcH')).toBeInTheDocument();
        expect(screen.getByText(/Diana · SPECTATOR/)).toBeInTheDocument();
    });

    it('cleans up all GameRoom socket listeners on unmount using handler references (B9)', () => {
        const playingRoom = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 1,
            currentTurnIndex: 0,
            turnOrder: ['p1'],
            players: basePlayers,
            descriptions: [],
            previousRounds: [],
            votes: {},
        };

        const { unmount } = render(
            <GameRoom
                room={playingRoom}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'PACK', word: 'Coffee' }}
            />
        );

        const expectedEvents = [
            'update_descriptions',
            'next_turn',
            'phase_change',
            'game_started',
            'update_votes',
            'voting_result',
            'player_typing',
            'new_round',
            'game_over',
            'notification',
            'receive_reaction',
        ];

        expectedEvents.forEach((ev) => {
            expect(mockSocket.handlers[ev]?.length).toBe(1);
        });

        unmount();

        expectedEvents.forEach((ev) => {
            expect(mockSocket.off).toHaveBeenCalledWith(ev, expect.any(Function));
            expect(mockSocket.handlers[ev]?.length || 0).toBe(0);
        });
    });

    it('handles Tap-to-Peek quick second tap, pointerCancel, ROUND_TRANSITION, reroll hiding, and Glitch pause/skip', () => {
        const room = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 1,
            matchCount: 1,
            turnOrder: ['p1', 'p2', 'p3'],
            players: [
                { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                { id: 'p2', name: 'Bob', isHost: false, isAlive: false, isSpectator: false, isConnected: false, isEliminated: false },
                { id: 'p3', name: 'Charlie', isHost: false, isAlive: false, isSpectator: false, isEliminated: true },
            ],
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: { showRole: true, glitchGuessTimerSeconds: 30 },
        };

        const { rerender } = render(
            <GameRoom
                room={room}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'PACK', word: 'Espresso' }}
            />
        );

        // Disconnected active player vs DEAD player
        expect(screen.getByText('DISCONNECTED')).toBeInTheDocument();
        expect(screen.getByText('DEAD')).toBeInTheDocument();

        // Tap-to-Peek quick second tap hides card
        const wordBtn = screen.getByRole('button', { name: /TAP TO REVEAL/i });
        fireEvent.pointerDown(wordBtn);
        fireEvent.pointerUp(wordBtn);
        expect(screen.getByText(/Espresso/)).toBeInTheDocument();
        fireEvent.pointerDown(wordBtn);
        fireEvent.pointerUp(wordBtn);
        expect(screen.queryByText(/Espresso/)).not.toBeInTheDocument();

        // Hold & pointerCancel resets to hidden
        fireEvent.pointerDown(wordBtn);
        expect(screen.getByText(/Espresso/)).toBeInTheDocument();
        fireEvent.pointerCancel(wordBtn);
        expect(screen.queryByText(/Espresso/)).not.toBeInTheDocument();

        // ROUND_TRANSITION header and bottom dock
        rerender(
            <GameRoom
                room={{ ...room, phase: 'ROUND_TRANSITION' }}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'PACK', word: 'Espresso' }}
            />
        );
        expect(screen.getByText('Next Round Starting...')).toBeInTheDocument();
        expect(screen.getByText('Next round starting soon...')).toBeInTheDocument();

        // GLITCH_GUESS paused state hides Re-roll and shows Skip Wait & Resume even when timer > 0
        rerender(
            <GameRoom
                room={{
                    ...room,
                    phase: 'GLITCH_GUESS',
                    phaseDeadline: Date.now() + 25000,
                    glitchGuessState: { playerId: 'p3', playerName: 'Charlie', paused: true, graceDeadline: Date.now() + 25000 },
                }}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'PACK', word: 'Espresso' }}
            />
        );
        expect(screen.queryByText(/RE-ROLL/)).not.toBeInTheDocument();
        expect(screen.getByText(/Waiting for Charlie to reconnect/)).toBeInTheDocument();
        fireEvent.click(screen.getByText('Skip Wait & Resume'));
        expect(mockSocket.emit).toHaveBeenCalledWith('skip_glitch_guess', { roomId: 'ROOM1' });

        // Glitch timeout banner avoids empty quotes
        act(() => {
            mockSocket.trigger('glitch_guess_result', {
                playerId: 'p3',
                playerName: 'Charlie',
                guess: null,
                correct: false,
                timedOut: true,
                disconnected: true,
            });
        });
        expect(screen.getByText('Charlie ran out of time (disconnected)!')).toBeInTheDocument();
    });

    it('renders UNKNOWN for null role on GAMEOVER, shows glitchGuess, hides thinking from spectator, and replaces alert with toast', () => {
        const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
        const room = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 1,
            matchCount: 1,
            turnOrder: ['p1', 'p2'],
            players: [
                { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                { id: 'p2', name: 'Bob', isHost: false, isAlive: true, isSpectator: false },
                { id: 'spec1', name: 'Diana', isHost: false, isAlive: false, isSpectator: true },
            ],
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: {},
        };

        const { rerender } = render(
            <GameRoom room={room} socket={mockSocket} myId="spec1" roleInfo={null} />
        );

        expect(screen.getByText('Spectating match...')).toBeInTheDocument();
        expect(screen.queryByText(/is thinking\.\.\./)).not.toBeInTheDocument();

        act(() => {
            mockSocket.trigger('notification', { message: 'Host transferred' });
        });
        expect(alertSpy).not.toHaveBeenCalled();
        expect(screen.getByText('Host transferred')).toBeInTheDocument();

        rerender(
            <GameRoom
                room={{
                    ...room,
                    status: 'GAMEOVER',
                    phase: 'GAMEOVER',
                    winners: 'GLITCH',
                    wordPair: ['Tea', 'Coffee'],
                    glitchGuess: { playerId: 'p2', playerName: 'Bob', guess: 'Tea', correct: true },
                    players: [
                        { id: 'p1', name: 'Alice', role: 'PACK', word: 'Tea', isAlive: true, isSpectator: false },
                        { id: 'p2', name: 'Bob', role: null, word: null, isAlive: false, isSpectator: false },
                    ],
                }}
                socket={mockSocket}
                myId="p1"
                roleInfo={null}
            />
        );
        expect(screen.getByText('UNKNOWN')).toBeInTheDocument();
        expect(screen.getByText(/Bob guessed “Tea”/)).toBeInTheDocument();
    });

    it('announces Round 1 TTS on rerollWords (game_started) and does not double-announce', () => {
        vi.useFakeTimers();
        const originalSpeech = window.speechSynthesis;
        const originalUtterance = globalThis.SpeechSynthesisUtterance;
        const speakSpy = vi.fn();
        window.speechSynthesis = { cancel: vi.fn(), speak: speakSpy, getVoices: () => [] };
        globalThis.SpeechSynthesisUtterance = function MockUtterance(text) {
            this.text = text;
        };

        try {
            const room = {
                id: 'ROOM1',
                status: 'PLAYING',
                phase: 'DESCRIPTION',
                round: 1,
                matchCount: 1,
                turnOrder: ['p1', 'p2', 'p3'],
                players: basePlayers,
                descriptions: [],
                previousRounds: [],
                votes: {},
                config: {},
            };

            render(<GameRoom room={room} socket={mockSocket} myId="p1" roleInfo={{ role: 'PACK', word: 'Tea' }} />);

            act(() => {
                vi.advanceTimersByTime(600);
            });
            expect(speakSpy).toHaveBeenCalledTimes(1);
            expect(speakSpy.mock.calls[0][0].text).toBe('Round 1');

            // Reroll emits game_started in Round 1 -> re-announces Round 1
            act(() => {
                mockSocket.trigger('game_started', { status: 'PLAYING', phase: 'DESCRIPTION', currentTurn: 'p2' });
            });
            act(() => {
                vi.advanceTimersByTime(600);
            });
            expect(speakSpy).toHaveBeenCalledTimes(2);
            expect(speakSpy.mock.calls[1][0].text).toBe('Round 1');
        } finally {
            window.speechSynthesis = originalSpeech;
            globalThis.SpeechSynthesisUtterance = originalUtterance;
            vi.useRealTimers();
        }
    });
});

describe('App.jsx (B5 GAMEOVER sync & B9 listener cleanup)', () => {
    beforeEach(() => {
        mockSocket.reset();
        ioMock.mockClear();
        const store = new Map();
        vi.stubGlobal('localStorage', {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
            removeItem: (k) => store.delete(k),
            clear: () => store.clear(),
        });
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        window.history.replaceState({}, '', '/');
    });

    it('cleans up all App socket listeners including player_joined on unmount (B9)', () => {
        const { unmount } = render(<App />);

        expect(mockSocket.handlers.player_joined?.length).toBe(1);
        expect(mockSocket.handlers.game_over?.length).toBe(1);

        unmount();

        const appEvents = [
            'connect',
            'disconnect',
            'rejoin_failed',
            'connect_error',
            'room_created',
            'room_update',
            'your_info',
            'error',
            'game_started',
            'game_over',
            'update_votes',
            'room_destroyed',
            'left_room_success',
            'player_joined',
            'full_sync',
        ];

        appEvents.forEach((ev) => {
            expect(mockSocket.off).toHaveBeenCalledWith(ev, expect.any(Function));
            expect(mockSocket.handlers[ev]?.length || 0).toBe(0);
        });
    });

    it('renders GAMEOVER screen when full_sync arrives in GAMEOVER state (B5)', () => {
        render(<App />);

        act(() => {
            mockSocket.trigger('connect');
            mockSocket.trigger('full_sync', {
                room: {
                    id: 'ROOM1',
                    status: 'GAMEOVER',
                    phase: 'GAMEOVER',
                    round: 2,
                    winners: 'PACK',
                    players: [
                        { id: 'p1', name: 'Alice', role: 'PACK', word: 'Apple', isAlive: true, inLobby: false },
                        { id: 'p2', name: 'Bob', role: 'SIGMA', word: 'Pear', isAlive: false, inLobby: false },
                        { id: 'p3', name: 'Charlie', role: 'PACK', word: 'Apple', isAlive: true, inLobby: false },
                    ],
                    descriptions: [],
                    previousRounds: [],
                    votes: {},
                },
            });
        });

        expect(screen.getByText('THE PACK WINS!')).toBeInTheDocument();
        expect(screen.getByText('RETURN TO LOBBY')).toBeInTheDocument();
    });

    it('reconnects disconnected socket under React StrictMode and authenticates rejoin with uc_sessionToken', () => {
        mockSocket.connected = false;
        localStorage.setItem('uc_roomId', 'ROOM1');
        localStorage.setItem('uc_getName', 'Alice');
        localStorage.setItem('uc_sessionToken', 'tok-abc-123');

        render(
            <React.StrictMode>
                <App />
            </React.StrictMode>
        );

        expect(mockSocket.connect).toHaveBeenCalled();

        act(() => {
            mockSocket.connected = true;
            mockSocket.trigger('connect');
        });
        expect(mockSocket.emit).toHaveBeenCalledWith('rejoin_game', {
            roomId: 'ROOM1',
            playerName: 'Alice',
            sessionToken: 'tok-abc-123',
        });

        // room_destroyed replaces alert with toast and clears sessionToken
        const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
        act(() => {
            mockSocket.trigger('room_destroyed');
        });
        expect(alertSpy).not.toHaveBeenCalled();
        expect(screen.getByText('The host has ended the game.')).toBeInTheDocument();
        expect(localStorage.getItem('uc_sessionToken')).toBeNull();
        expect(localStorage.getItem('uc_roomId')).toBeNull();
    });

    it('requires explicit confirmation before connecting to ?server= query param and clears stored tokens on switch', () => {
        localStorage.setItem('uc_roomId', 'OLD1');
        localStorage.setItem('uc_sessionToken', 'secret-old-token');
        window.history.replaceState({}, '', '/?room=NEW9&server=https://custom.example.com');

        render(<App />);

        // Must NOT auto-connect to the ?server= URL on initial boot
        expect(ioMock).toHaveBeenCalledTimes(1);
        expect(ioMock).not.toHaveBeenCalledWith('https://custom.example.com', expect.any(Object));
        expect(screen.getByText('https://custom.example.com')).toBeInTheDocument();

        fireEvent.click(screen.getByText('Allow & Connect'));
        expect(ioMock).toHaveBeenCalledWith('https://custom.example.com', expect.any(Object));
        expect(localStorage.getItem('uc_roomId')).toBeNull();
        expect(localStorage.getItem('uc_sessionToken')).toBeNull();
    });

    it('preserves roleInfo on rejoin your_info->full_sync->game_started and clears stale roleInfo on LOBBY', () => {
        localStorage.setItem('uc_roomId', 'ROOM1');
        localStorage.setItem('uc_getName', 'Alice');
        localStorage.setItem('uc_sessionToken', 'tok-123');

        render(<App />);

        act(() => {
            mockSocket.trigger('connect');
            mockSocket.trigger('your_info', { role: 'PACK', word: 'Matcha', showRole: true });
            mockSocket.trigger('full_sync', {
                room: {
                    id: 'ROOM1',
                    status: 'PLAYING',
                    phase: 'DESCRIPTION',
                    round: 1,
                    turnOrder: ['p1', 'p2', 'p3'],
                    players: [
                        { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                        { id: 'p2', name: 'Bob', isHost: false, isAlive: true, isSpectator: false },
                        { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false },
                    ],
                    descriptions: [],
                    previousRounds: [],
                    votes: {},
                    config: { showRole: true },
                },
            });
            mockSocket.trigger('game_started', { status: 'PLAYING', phase: 'DESCRIPTION', currentTurn: 'p1' });
        });

        fireEvent.click(screen.getByText('TAP TO REVEAL'));
        expect(screen.getByText(/Matcha/)).toBeInTheDocument();
    });

    it('preserves new roleInfo on rerollWords (your_info->full_sync->game_started while PLAYING) and rematch, while clearing stale roleInfo when game_started has no preceding your_info', () => {
        const basePlayingRoom = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 1,
            matchCount: 1,
            turnOrder: ['p1', 'p2', 'p3'],
            players: [
                { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                { id: 'p2', name: 'Bob', isHost: false, isAlive: true, isSpectator: false },
                { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false },
            ],
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: { showRole: true },
        };

        render(<App />);

        // 1. Initial startGame flow: game_started -> full_sync -> your_info -> room_update
        act(() => {
            mockSocket.trigger('connect');
            mockSocket.trigger('game_started', { status: 'PLAYING', phase: 'DESCRIPTION', currentTurn: 'p1' });
            mockSocket.trigger('full_sync', { room: basePlayingRoom });
            mockSocket.trigger('your_info', { role: 'PACK', word: 'Espresso', showRole: true });
            mockSocket.trigger('room_update', basePlayingRoom);
        });

        fireEvent.click(screen.getByText('TAP TO REVEAL'));
        expect(screen.getByText(/Espresso/)).toBeInTheDocument();

        // 2. Mid-match rerollWords flow: your_info -> full_sync -> game_started while PLAYING
        act(() => {
            mockSocket.trigger('your_info', { role: 'SIGMA', word: 'Cappuccino', showRole: true });
            mockSocket.trigger('full_sync', { room: { ...basePlayingRoom, descriptions: [] } });
            mockSocket.trigger('game_started', { status: 'PLAYING', phase: 'DESCRIPTION', currentTurn: 'p2' });
        });

        expect(screen.queryByText(/Loading game data/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByText('TAP TO REVEAL'));
        expect(screen.getByText(/Cappuccino/)).toBeInTheDocument();

        // 3. Rematch flow: your_info -> room_update -> game_started
        act(() => {
            mockSocket.trigger('your_info', { role: 'PACK', word: 'Latte', showRole: true });
            mockSocket.trigger('room_update', { ...basePlayingRoom, matchCount: 2 });
            mockSocket.trigger('game_started', { status: 'PLAYING', phase: 'DESCRIPTION', currentTurn: 'p1' });
        });

        expect(screen.queryByText(/Loading game data/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByText('TAP TO REVEAL'));
        expect(screen.getByText(/Latte/)).toBeInTheDocument();

        // 4. Stale roleInfo without preceding your_info is cleared when game_started fires
        act(() => {
            mockSocket.trigger('game_started', { status: 'PLAYING', phase: 'DESCRIPTION', currentTurn: 'p1' });
        });

        expect(screen.getByText(/Loading game data/)).toBeInTheDocument();
        expect(screen.queryByText(/Latte/)).not.toBeInTheDocument();
    });
});
