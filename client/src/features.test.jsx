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
            sock.on.mockClear();
            sock.off.mockClear();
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

import { generateQrMatrix, generateQrSvgData, parseRoomInvite } from './utils/qrCode';
import { resolveAvatar, normalizeAvatarValue, CANONICAL_AVATARS } from './utils/avatars';
import { parseCustomWordsText, drawNextPair, WORD_CATEGORIES, WORD_PAIRS, validateCustomPair } from './utils/wordPacks';
import { playWinSound, setSfxMuted, setTtsMuted, speakText } from './utils/sound';
import {
    normalizeLobbyConfig,
    createPassAndPlaySession,
    startPassAndPlayMatch,
    revealHandoffCard,
    advanceHandoffCard,
    submitPassAndPlayClue,
    startPassAndPlayVoting,
    submitPassAndPlayVote,
    submitPassAndPlayGlitchGuess,
    computeSmartPresetConfig,
} from './utils/passAndPlayEngine';
import { SOCKET_EVENTS } from './utils/socketEvents';
import QrInviteModal from './components/QrInviteModal';
import Lobby from './components/Lobby';
import GameRoom from './components/GameRoom';
import PassAndPlay from './components/PassAndPlay';
import App from './App';

function setupStorageStub() {
    const store = new Map();
    vi.stubGlobal('localStorage', {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
    });
    return store;
}

describe('QR Code & Invite Parser (Feature 3)', () => {
    it('generates a valid ISO/IEC 18004 QR matrix and SVG path', () => {
        const matrix = generateQrMatrix('https://sigmabluff.app/?room=ABCD12');
        expect(matrix.size).toBeGreaterThanOrEqual(21);
        expect((matrix.size - 21) % 4).toBe(0);
        // Top-left finder corner (0,0) and center (3,3) must be dark
        expect(matrix.modules[0][0]).toBe(true);
        expect(matrix.modules[3][3]).toBe(true);
        // Dark module invariant at (4*version + 9, 8)
        expect(matrix.modules[4 * matrix.version + 9][8]).toBe(true);
        // Timing pattern invariants at (8, 6) and (6, 8) must never be overwritten by format info
        expect(matrix.modules[8][6]).toBe(true);
        expect(matrix.modules[6][8]).toBe(true);

        const svg = generateQrSvgData('https://sigmabluff.app/?room=ABCD12');
        expect(svg.viewBox).toMatch(/^0 0 \d+ \d+$/);
        expect(svg.pathD.length).toBeGreaterThan(20);
    });

    it('preserves (8, 6) timing pattern across payloads and rejects invalid invites', () => {
        for (const text of ['A', 'https://sigmabluff.app/?room=XY99', 'https://sigmabluff.app/?room=PARTY123&server=http://192.168.1.5:3000']) {
            const m = generateQrMatrix(text);
            expect(m.modules[8][6]).toBe(true);
            expect(m.modules[6][8]).toBe(true);
        }

        expect(parseRoomInvite('https://host/?other=123')).toBeNull();
        expect(parseRoomInvite('https://host/join')).toBeNull();
        expect(parseRoomInvite('hello world')).toBeNull();
        expect(parseRoomInvite('join this room please')).toBeNull();
        expect(parseRoomInvite('ab')).toBeNull();
        expect(parseRoomInvite('')).toBeNull();
    });

    it('parses room codes, web invite URLs, and mobile deep links', () => {
        expect(parseRoomInvite('ab12cd')).toEqual({ roomId: 'AB12CD', serverUrl: null });
        expect(parseRoomInvite('https://sigmabluff.app/?room=xy99&server=http://10.0.0.5:3000')).toEqual({
            roomId: 'XY99',
            serverUrl: 'http://10.0.0.5:3000',
        });
        expect(parseRoomInvite('sigmabluff://join?room=glitch1')).toEqual({
            roomId: 'GLITCH1',
            serverUrl: null,
        });
    });

    it('renders QrInviteModal with SVG QR code and room code', () => {
        render(<QrInviteModal roomId="PARTY9" onClose={vi.fn()} />);
        expect(screen.getByRole('img', { name: 'QR Code for room PARTY9' })).toBeInTheDocument();
        expect(screen.getByText('PARTY9')).toBeInTheDocument();
        expect(screen.getByText('COPY INVITE LINK')).toBeInTheDocument();
    });

    it('uses quietZone 4, supports 4-12 char room codes & ?code=, includes &server= in QrInviteModal, and handles >152-byte payload gracefully', () => {
        const matrix = generateQrMatrix('https://sigmabluff.app/?room=ABCD12');
        const svg = generateQrSvgData('https://sigmabluff.app/?room=ABCD12');
        expect(svg.totalSize).toBe(matrix.size + 8);

        expect(parseRoomInvite('ABCD12345678')).toEqual({ roomId: 'ABCD12345678', serverUrl: null });
        expect(parseRoomInvite('https://sigmabluff.app/?code=ROOM99&server=https://s.example.com')).toEqual({
            roomId: 'ROOM99',
            serverUrl: 'https://s.example.com',
        });

        const { rerender } = render(
            <QrInviteModal roomId="PARTY9" serverUrl="https://play.example.com" onClose={vi.fn()} />
        );
        expect(screen.getByText(/server=https%3A%2F%2Fplay\.example\.com/)).toBeInTheDocument();

        const longServer = `https://very-long-subdomain.example.com/${'a'.repeat(160)}`;
        rerender(<QrInviteModal roomId="PARTY9" serverUrl={longServer} onClose={vi.fn()} />);
        expect(screen.getByText('Invite URL too long for QR code — use Copy Link below')).toBeInTheDocument();
    });
});

describe('Avatars, Word Packs & Audio Mute (Features 2 & 13)', () => {
    const originalAudioContext = window.AudioContext;
    const originalSpeechSynthesis = window.speechSynthesis;

    beforeEach(() => {
        setupStorageStub();
    });

    afterEach(() => {
        window.AudioContext = originalAudioContext;
        window.speechSynthesis = originalSpeechSynthesis;
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('maps canonical avatar indices and preserves custom emojis with UTF-16 safety', () => {
        expect(resolveAvatar(0)).toBe(CANONICAL_AVATARS[0]);
        expect(resolveAvatar(5)).toBe('🦊');
        expect(resolveAvatar('🤖')).toBe('🤖');
        const tenFoxes = '🦊'.repeat(10);
        expect(Array.from(resolveAvatar(tenFoxes)).length).toBe(10);
        expect(resolveAvatar(tenFoxes)).toBe(tenFoxes);
        const twentyFoxes = '🦊'.repeat(20);
        expect(Array.from(normalizeAvatarValue(twentyFoxes)).length).toBe(16);
    });

    it('draws non-repeating word pairs and parses custom word packs', () => {
        const easy = WORD_CATEGORIES.EASY;
        let deck = null;
        const drawn = new Set();
        for (let i = 0; i < easy.length; i += 1) {
            const res = drawNextPair(easy, deck);
            drawn.add(res.pair.join('|'));
            deck = res.nextDeck;
        }
        expect(drawn.size).toBe(easy.length);
        expect(deck.remaining.length).toBe(0);

        const parsed = parseCustomWordsText('Boba / Matcha\nSame / Same\nSushi | Ramen\n');
        expect(parsed).toEqual([
            ['Boba', 'Matcha'],
            ['Sushi', 'Ramen'],
        ]);

        // 121 built-in pairs have zero duplicate words across the entire bank
        expect(WORD_PAIRS.length).toBe(121);
        const uniqueWords = new Set(WORD_PAIRS.flat().map((w) => w.toLowerCase()));
        expect(uniqueWords.size).toBe(121 * 2);

        // validateCustomPair length-bounds words to 60 chars
        const longPair = validateCustomPair('A'.repeat(80), 'B'.repeat(80));
        expect(longPair[0].length).toBe(60);
        expect(longPair[1].length).toBe(60);
    });

    it('respects sfxMuted and ttsMuted flags', () => {
        const audioSpy = vi.fn();
        window.AudioContext = audioSpy;
        setSfxMuted(true);
        playWinSound('PACK');
        expect(audioSpy).not.toHaveBeenCalled();
        setSfxMuted(false);

        const speakSpy = vi.fn();
        window.speechSynthesis = { cancel: vi.fn(), speak: speakSpy, getVoices: () => [] };
        setTtsMuted(true);
        speakText('Round 1');
        expect(speakSpy).not.toHaveBeenCalled();
        setTtsMuted(false);
    });
});

describe('Pass-and-Play Engine & UI (Feature 4)', () => {
    beforeEach(() => {
        setupStorageStub();
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('runs full loop with privacy handoff, Glitch last-guess win, scoreboard, and timer-off config', () => {
        const config = computeSmartPresetConfig('CLASSIC', 4);
        expect(config.turnTimerSeconds).toBe(0);
        expect(config.discussionTimerSeconds).toBe(0);
        expect(config.glitchGuessTimerSeconds).toBe(0);

        let state = createPassAndPlaySession(
            [
                { name: 'Alice', avatar: 0 },
                { name: 'Bob', avatar: 1 },
                { name: 'Charlie', avatar: 2 },
                { name: 'Diana', avatar: 3 },
            ],
            { ucCount: 0, mrWhiteCount: 1, discussionEnabled: true, glitchLastGuess: true, firstSpeakerNeverGlitch: true }
        );
        state = startPassAndPlayMatch(state, () => 0.1);

        // Round 1 first speaker must never be GLITCH
        const firstSpeaker = state.players.find((p) => p.id === state.turnOrder[0]);
        expect(firstSpeaker.role).not.toBe('GLITCH');

        // Handoff cards
        for (let i = 0; i < 4; i += 1) {
            state = revealHandoffCard(state);
            state = advanceHandoffCard(state);
        }
        expect(state.phase).toBe('DESCRIPTION');

        // Clues -> Discussion -> Voting
        for (let i = 0; i < 4; i += 1) {
            state = submitPassAndPlayClue(state, `clue-${i}`);
        }
        expect(state.phase).toBe('DISCUSSION');
        state = startPassAndPlayVoting(state);
        expect(state.phase).toBe('HANDOFF_VOTE');

        // All vote out the GLITCH
        const glitchPlayer = state.players.find((p) => p.role === 'GLITCH');
        for (let i = 0; i < 4; i += 1) {
            const voter = state.players.filter((p) => p.isAlive)[state.voteHandoffIndex];
            const target = voter.id === glitchPlayer.id ? 'SKIP' : glitchPlayer.id;
            state = submitPassAndPlayVote(state, target);
        }
        expect(state.phase).toBe('GLITCH_GUESS');

        // Exact Pack word guess gives GLITCH immediate win (+3 pts)
        state = submitPassAndPlayGlitchGuess(state, state.packWord.toUpperCase());
        expect(state.phase).toBe('GAMEOVER');
        expect(state.winners).toBe('GLITCH');
        const glitchScore = state.scoreboard.find((s) => s.name === glitchPlayer.name);
        expect(glitchScore.points).toBe(3);
        expect(glitchScore.wins).toBe(1);
    });

    it('renders PassAndPlay setup with Off timer chips and launches privacy-curtained handoff', () => {
        render(<PassAndPlay onExit={vi.fn()} />);

        expect(screen.getByText('PASS & PLAY (1 DEVICE)')).toBeInTheDocument();
        expect(screen.getByText('Vote Timer')).toBeInTheDocument();
        expect(screen.getAllByText('Off').length).toBe(4);

        fireEvent.click(screen.getByText('START PASS & PLAY'));
        expect(screen.getByText('PRIVACY CURTAIN')).toBeInTheDocument();
        expect(screen.getByText(/Pass device to/)).toBeInTheDocument();
        expect(screen.getByText('TAP OR HOLD TO REVEAL YOUR SECRET')).toBeInTheDocument();
    });

    it('guards against empty CUSTOM word pack and duplicate/empty player names, and keys CUSTOM deck on pair contents', () => {
        render(<PassAndPlay onExit={vi.fn()} />);

        const startBtn = screen.getByRole('button', { name: /START PASS & PLAY/ });
        expect(startBtn).not.toBeDisabled();

        // Select CUSTOM with 0 pairs -> disabled + prompt
        fireEvent.click(screen.getByText('CUSTOM'));
        expect(startBtn).toBeDisabled();
        expect(screen.getByText('Add at least 1 custom word pair to start with CUSTOM category.')).toBeInTheDocument();

        // Switch back to ALL and test duplicate player names
        fireEvent.click(screen.getByText('ALL'));
        expect(startBtn).not.toBeDisabled();

        const p2Input = screen.getByDisplayValue('Player 2');
        fireEvent.change(p2Input, { target: { value: ' Player 1 ' } });
        expect(startBtn).toBeDisabled();
        expect(screen.getByText('Player names must be unique.')).toBeInTheDocument();

        fireEvent.change(p2Input, { target: { value: '   ' } });
        expect(startBtn).toBeDisabled();
        expect(screen.getByText('All players must have a non-empty name.')).toBeInTheDocument();

        // Engine CUSTOM deck resets when pairs change without changing pair count
        const baseA = createPassAndPlaySession(
            [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
            { category: 'CUSTOM', customWords: [['Sun', 'Moon'], ['Cat', 'Dog']] }
        );
        const match1 = startPassAndPlayMatch(baseA, () => 0);
        expect(match1.sessionDeck.remaining.length).toBe(1);

        const editedSameCount = {
            ...match1,
            config: { ...match1.config, customWords: [['Alpha', 'Beta'], ['Gamma', 'Delta']] },
        };
        const match2 = startPassAndPlayMatch(editedSameCount, () => 0);
        expect(match2.sessionDeck.remaining.length).toBe(1);
        expect(['Alpha', 'Beta', 'Gamma', 'Delta']).toContain(match2.packWord);
    });

    it('supports voteTimerSeconds countdown and auto-skip in PassAndPlay voting', () => {
        vi.useFakeTimers();
        render(<PassAndPlay onExit={vi.fn()} />);

        // Set Vote Timer (2nd timer block) to 30s
        const thirtyButtons = screen.getAllByText('30s');
        fireEvent.click(thirtyButtons[1]);

        fireEvent.click(screen.getByText('START PASS & PLAY'));

        // Pass through 4 handoff reveals
        for (let i = 0; i < 4; i += 1) {
            fireEvent.click(screen.getByText('TAP OR HOLD TO REVEAL YOUR SECRET'));
            fireEvent.click(screen.getByText('Hide & Pass to Next Player'));
        }

        // Submit 4 typed clues
        for (let i = 0; i < 4; i += 1) {
            const clueInput = screen.getByPlaceholderText(/Enter clue for/);
            fireEvent.change(clueInput, { target: { value: `clue-${i}` } });
            fireEvent.keyDown(clueInput, { key: 'Enter' });
        }

        // Now in HANDOFF_VOTE: timer stays hidden until voter reveals voting options
        expect(screen.getByText(/to vote/)).toBeInTheDocument();
        expect(screen.queryByText('30s')).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('Reveal Voting Options'));
        expect(screen.getByText('30s')).toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(30000);
        });

        // First voter auto-skipped -> moved to 2nd voter (timer hidden until reveal)
        expect(screen.getByText(/Pass device to Player 2 to vote/)).toBeInTheDocument();
        expect(screen.queryByText('30s')).not.toBeInTheDocument();
    });

    it('enforces imposter cap, discussion OFF toggle, verbal timeout preservation, and missed glitchGuessResult without packWord', () => {
        expect(normalizeLobbyConfig({ ucCount: 3, mrWhiteCount: 1 }, 4)).toMatchObject({
            ucCount: 1,
            mrWhiteCount: 0,
        });
        expect(normalizeLobbyConfig({ ucCount: 2, mrWhiteCount: 1 }, 5)).toMatchObject({
            ucCount: 2,
            mrWhiteCount: 0,
        });
        expect(
            normalizeLobbyConfig({ discussionEnabled: false, discussionTimerSeconds: 60 }, 4)
        ).toMatchObject({
            discussionEnabled: false,
            discussionTimerSeconds: 0,
        });

        let state = createPassAndPlaySession(
            [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
            { verbalMode: true, ucCount: 0, mrWhiteCount: 1, discussionEnabled: false }
        );
        state = startPassAndPlayMatch(state, () => 0.1);
        for (let i = 0; i < 4; i += 1) {
            state = revealHandoffCard(state);
            state = advanceHandoffCard(state);
        }
        state = submitPassAndPlayClue(state, '(Timed out)');
        expect(state.descriptions[0].text).toBe('(Timed out)');
        expect(state.descriptions[0].isVerbal).toBe(false);

        state = submitPassAndPlayClue(state, '');
        expect(state.descriptions[1].text).toBe('🎙️ Spoken aloud');
        expect(state.descriptions[1].isVerbal).toBe(true);

        // Missed glitch guess must not expose packWord
        state = {
            ...state,
            phase: 'GLITCH_GUESS',
            glitchGuessState: { playerId: state.players[0].id, playerName: state.players[0].name },
        };
        const missed = submitPassAndPlayGlitchGuess(state, 'definitelywrongword');
        expect(missed.glitchGuessResult.correct).toBe(false);
        expect(missed.glitchGuessResult.packWord).toBeUndefined();
    });

    it('supports PassAndPlay discussion OFF timer reset, tap-to-hide handoff card, and glitch guess trim guard', () => {
        render(<PassAndPlay onExit={vi.fn()} />);

        // Turn Discussion Timer to 30s (auto-enables Pre-Vote Discussion), then toggle Pre-Vote Discussion OFF
        const thirtyButtons = screen.getAllByText('30s');
        fireEvent.click(thirtyButtons[2]);
        const discToggle = screen.getByRole('button', { name: /Pre-Vote Discussion Phase/i });
        expect(discToggle).toHaveTextContent('ON');
        fireEvent.click(discToggle);
        expect(discToggle).toHaveTextContent('OFF');

        fireEvent.click(screen.getByText('START PASS & PLAY'));
        fireEvent.click(screen.getByText('TAP OR HOLD TO REVEAL YOUR SECRET'));
        expect(screen.getByText('Tap card to hide')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Tap card to hide'));
        expect(screen.getByText('TAP OR HOLD TO REVEAL YOUR SECRET')).toBeInTheDocument();
    });
});

describe('Lobby Wave 2 Features', () => {
    beforeEach(() => {
        mockSocket.reset();
        setupStorageStub();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('emits smart presets, explicit Off timers, host kick/transfer, and opens QR modal', () => {
        window.confirm = vi.fn(() => true);
        const room = {
            id: 'LOBBY1',
            status: 'LOBBY',
            matchCount: 1,
            deckStatus: { remaining: 24, total: 25 },
            players: [
                { id: 'p1', name: 'Alice', isHost: true, avatar: 5 },
                { id: 'p2', name: 'Bob', isHost: false, avatar: 2 },
                { id: 'p3', name: 'Charlie', isHost: false, avatar: 7 },
            ],
            scoreboard: [{ name: 'Alice', avatar: 5, points: 2, wins: 1, gamesPlayed: 1 }],
            config: { ucCount: 1, mrWhiteCount: 0, turnTimerSeconds: 45 },
        };

        render(<Lobby room={room} socket={mockSocket} myId="p1" latency={18} isConnected />);

        expect(screen.getByText('18ms')).toBeInTheDocument();
        expect(screen.getByText('Deck: 24/25')).toBeInTheDocument();
        expect(screen.getByText('PARTY SCOREBOARD')).toBeInTheDocument();
        expect(screen.getAllByText('🦊').length).toBeGreaterThanOrEqual(2);

        // Preset click emits update_config
        fireEvent.click(screen.getByText('LIVING ROOM'));
        expect(mockSocket.emit).toHaveBeenCalledWith(
            SOCKET_EVENTS.UPDATE_CONFIG,
            expect.objectContaining({
                roomId: 'LOBBY1',
                config: expect.objectContaining({ preset: 'LIVING_ROOM', verbalMode: true, turnTimerSeconds: 0 }),
            })
        );

        // Kick & Make Host
        fireEvent.click(screen.getAllByText('Kick')[0]);
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.KICK_PLAYER, { roomId: 'LOBBY1', targetId: 'p2' });

        fireEvent.click(screen.getAllByText('Host')[0]);
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.TRANSFER_HOST, { roomId: 'LOBBY1', targetId: 'p2' });

        // QR Invite Modal
        fireEvent.click(screen.getByLabelText('Open QR invite'));
        expect(screen.getByRole('img', { name: 'QR Code for room LOBBY1' })).toBeInTheDocument();
    });

    it('isolates savedCustomWords, enforces imposter cap, clears discussionTimerSeconds on toggle OFF, and disables start outside LOBBY', () => {
        localStorage.setItem('uc_customWords', JSON.stringify([['SavedA', 'SavedB']]));
        const configObj = {
            ucCount: 1,
            mrWhiteCount: 0,
            discussionEnabled: true,
            discussionTimerSeconds: 30,
            customWords: [],
        };
        const room = {
            id: 'LOBBY2',
            status: 'GAMEOVER',
            players: [
                { id: 'p1', name: 'Alice', isHost: true, avatar: 0 },
                { id: 'p2', name: 'Bob', isHost: false, avatar: 1 },
                { id: 'p3', name: 'Charlie', isHost: false, avatar: 2 },
                { id: 'p4', name: 'Diana', isHost: false, avatar: 3 },
            ],
            config: configObj,
        };

        render(<Lobby room={room} socket={mockSocket} myId="p1" serverUrl="https://play.example.com" />);

        // Custom pack count must remain 0 (not leaked from localStorage)
        expect(screen.getByText('Edit Custom Pack (0)')).toBeInTheDocument();

        // START GAME disabled because status !== 'LOBBY'
        expect(screen.getByRole('button', { name: /START GAME/i })).toBeDisabled();
        expect(screen.getByText('Waiting for all players to return to lobby...')).toBeInTheDocument();

        // Toggling Pre-Vote Discussion OFF resets discussionTimerSeconds to 0
        fireEvent.click(screen.getByRole('button', { name: /Pre-Vote Discussion/i }));
        expect(mockSocket.emit).toHaveBeenCalledWith(
            SOCKET_EVENTS.UPDATE_CONFIG,
            expect.objectContaining({
                roomId: 'LOBBY2',
                config: expect.objectContaining({
                    discussionEnabled: false,
                    discussionTimerSeconds: 0,
                }),
            })
        );

        // Explicit Load Saved Pack button imports saved pairs
        fireEvent.click(screen.getByText('Edit Custom Pack (0)'));
        fireEvent.click(screen.getByText('Load Saved Pack (1)'));
        expect(mockSocket.emit).toHaveBeenCalledWith(
            SOCKET_EVENTS.UPDATE_CONFIG,
            expect.objectContaining({
                roomId: 'LOBBY2',
                config: expect.objectContaining({
                    category: 'CUSTOM',
                    customWords: [['SavedA', 'SavedB']],
                }),
            })
        );
    });
});

describe('GameRoom Wave 2 Features', () => {
    const players = [
        { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false, avatar: 0 },
        { id: 'p2', name: 'Bob', isHost: false, isAlive: true, isSpectator: false, avatar: 1 },
        { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false, avatar: 2 },
    ];

    beforeEach(() => {
        mockSocket.reset();
        setupStorageStub();
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('auto-hides Tap-to-Peek secret card after 4 seconds (Feature 14)', () => {
        vi.useFakeTimers();
        const room = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 1,
            turnOrder: ['p1', 'p2', 'p3'],
            players,
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: { showRole: true },
        };

        render(<GameRoom room={room} socket={mockSocket} myId="p1" roleInfo={{ role: 'PACK', word: 'Espresso' }} />);

        fireEvent.click(screen.getByText('TAP TO REVEAL'));
        expect(screen.getByText(/Espresso/)).toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(4200);
        });

        expect(screen.queryByText(/Espresso/)).not.toBeInTheDocument();
        expect(screen.getByText('TAP TO REVEAL')).toBeInTheDocument();
    });

    it('supports verbal mode, typing indicator, and discussion lock', () => {
        const verbalRoom = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'DESCRIPTION',
            round: 1,
            turnOrder: ['p1', 'p2', 'p3'],
            players,
            descriptions: [],
            previousRounds: [],
            votes: {},
            config: { verbalMode: true },
        };

        const { rerender } = render(
            <GameRoom room={verbalRoom} socket={mockSocket} myId="p1" roleInfo={{ role: 'PACK', word: 'Tea' }} />
        );

        expect(screen.getByText('Speak your clue aloud')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Done Speaking'));
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.ADVANCE_VERBAL_TURN, { roomId: 'ROOM1' });

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.PLAYER_TYPING, { playerId: 'p2', playerName: 'Bob', isTyping: true });
        });
        expect(screen.getByText(/Bob is typing\.\.\./)).toBeInTheDocument();

        rerender(
            <GameRoom
                room={{ ...verbalRoom, phase: 'DISCUSSION', readyToVote: ['p2'] }}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'PACK', word: 'Tea' }}
            />
        );
        expect(screen.getByText('Pre-Vote Discussion (Voting Locked)')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Ready to Vote'));
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.TOGGLE_READY_VOTE, { roomId: 'ROOM1' });
        fireEvent.click(screen.getByText('Start Vote Now'));
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.FORCE_START_VOTE, { roomId: 'ROOM1' });
    });

    it('hides mid-vote tallies, shows ballot reveal, and supersedes voting_result on glitch_guess_prompt', () => {
        const votingRoom = {
            id: 'ROOM1',
            status: 'PLAYING',
            phase: 'VOTING',
            round: 1,
            players,
            descriptions: [],
            previousRounds: [],
            votes: { p1: 'VOTED' },
            config: { glitchGuessTimerSeconds: 0 },
        };

        render(
            <GameRoom
                room={votingRoom}
                socket={mockSocket}
                myId="p1"
                roleInfo={{ role: 'PACK', word: 'Tea' }}
                myVoteTarget="p2"
            />
        );

        expect(screen.getByText('1/3 VOTED')).toBeInTheDocument();
        expect(screen.getByText('YOUR VOTE')).toBeInTheDocument();
        expect(screen.getByText('VOTED')).toBeInTheDocument();

        // Post-vote ballot reveal
        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.VOTING_RESULT, {
                result: 'Eliminated',
                eliminated: { id: 'p3', name: 'Charlie', role: 'GLITCH' },
                ballots: [
                    { voterId: 'p1', voterName: 'Alice', targetId: 'p3', targetName: 'Charlie' },
                    { voterId: 'p2', voterName: 'Bob', targetId: 'p3', targetName: 'Charlie' },
                ],
            });
        });

        expect(screen.getByText('Ballot Reveal')).toBeInTheDocument();
        expect(screen.getByText('The gLiTcH')).toBeInTheDocument();

        // glitch_guess_prompt immediately supersedes voting_result modal
        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.GLITCH_GUESS_PROMPT, {
                playerId: 'p3',
                playerName: 'Charlie',
            });
        });

        expect(screen.queryByText('Ballot Reveal')).not.toBeInTheDocument();
        expect(screen.getByText('Charlie is The gLiTcH!')).toBeInTheDocument();
        expect(screen.getByText('The gLiTcH is guessing the Pack word...')).toBeInTheDocument();

        // Host sees Skip Guess when glitchGuessTimerSeconds === 0
        fireEvent.click(screen.getByText('Skip Guess'));
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.SKIP_GLITCH_GUESS, { roomId: 'ROOM1' });
    });

    it('renders ScoreboardPanel and Host Instant Rematch on GAMEOVER', () => {
        const gameOverRoom = {
            id: 'ROOM1',
            status: 'GAMEOVER',
            phase: 'GAMEOVER',
            winners: 'PACK',
            wordPair: ['Tea', 'Coffee'],
            players: [
                { id: 'p1', name: 'Alice', isHost: true, role: 'PACK', word: 'Tea', isAlive: true, avatar: 0 },
                { id: 'p2', name: 'Bob', isHost: false, role: 'SIGMA', word: 'Coffee', isAlive: false, avatar: 1 },
                { id: 'p3', name: 'Charlie', isHost: false, role: 'PACK', word: 'Tea', isAlive: true, avatar: 2 },
            ],
            scoreboard: [{ name: 'Alice', avatar: 0, points: 2, wins: 1, gamesPlayed: 1 }],
        };

        render(<GameRoom room={gameOverRoom} socket={mockSocket} myId="p1" roleInfo={null} />);

        expect(screen.getByText('PARTY SCOREBOARD')).toBeInTheDocument();
        fireEvent.click(screen.getByText(/INSTANT REMATCH/));
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.REMATCH, { roomId: 'ROOM1' });
    });

    it('cancels deferred elimination sound when game_over follows voting_result immediately', () => {
        vi.useFakeTimers();
        const originalAudioContext = window.AudioContext;
        const audioCtorSpy = vi.fn();
        class MockAudioContext {
            constructor() {
                audioCtorSpy();
                this.currentTime = 0;
                this.destination = {};
            }
            createOscillator() {
                return {
                    type: 'sine',
                    frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
                    connect: vi.fn(),
                    start: vi.fn(),
                    stop: vi.fn(),
                };
            }
            createGain() {
                return {
                    gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
                    connect: vi.fn(),
                };
            }
        }
        window.AudioContext = MockAudioContext;

        try {
            const room = {
                id: 'ROOM1',
                status: 'PLAYING',
                phase: 'VOTING',
                round: 1,
                players,
                descriptions: [],
                previousRounds: [],
                votes: {},
                config: {},
            };

            render(<GameRoom room={room} socket={mockSocket} myId="p1" roleInfo={{ role: 'PACK', word: 'Tea' }} />);

            act(() => {
                mockSocket.trigger(SOCKET_EVENTS.VOTING_RESULT, {
                    result: 'Eliminated',
                    eliminated: { id: 'p2', name: 'Bob', role: 'SIGMA' },
                    ballots: [],
                });
                mockSocket.trigger(SOCKET_EVENTS.GAME_OVER, {
                    winners: 'PACK',
                    allRoles: players,
                    wordPair: ['Tea', 'Coffee'],
                    scoreboard: [],
                });
                vi.advanceTimersByTime(200);
            });

            // Only playWinSound should have created an AudioContext (deferred playRoleSound was cancelled)
            expect(audioCtorSpy).toHaveBeenCalledTimes(1);
        } finally {
            window.AudioContext = originalAudioContext;
        }
    });
});

describe('App.jsx Wave 2 Features (Server URL, Kick, Pass & Play)', () => {
    beforeEach(() => {
        mockSocket.reset();
        ioMock.mockClear();
        setupStorageStub();
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        window.history.replaceState({}, '', '/');
    });

    it('prefills invite room code from ?room=, allows server URL switching, and launches Pass & Play', () => {
        window.history.replaceState({}, '', '/?room=party7');
        render(<App />);

        expect(screen.getByDisplayValue('PARTY7')).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Server settings'));
        const urlInput = screen.getByPlaceholderText('http://localhost:3000');
        fireEvent.change(urlInput, { target: { value: 'https://custom-server.example.com' } });
        fireEvent.click(screen.getByText('Save & Reconnect'));

        expect(ioMock).toHaveBeenCalledWith('https://custom-server.example.com', expect.any(Object));
        expect(localStorage.getItem('uc_serverUrl')).toBe('https://custom-server.example.com');

        fireEvent.click(screen.getByText(/PASS & PLAY \(1 DEVICE\)/));
        expect(screen.getByText('Players (3–12)')).toBeInTheDocument();
    });

    it('handles kicked_from_room by returning to Landing with removal message', () => {
        localStorage.setItem('uc_roomId', 'ROOM1');
        render(<App />);

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.ROOM_CREATED, {
                roomId: 'ROOM1',
                room: { id: 'ROOM1', status: 'LOBBY', players: [{ id: 'p1', name: 'Alice', isHost: true }] },
            });
        });
        expect(screen.getByText('LOBBY')).toBeInTheDocument();

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.KICKED_FROM_ROOM, { reason: 'Removed by host' });
        });

        expect(screen.getByText('Removed by host')).toBeInTheDocument();
        expect(screen.getByText('Create New Room')).toBeInTheDocument();
        expect(localStorage.getItem('uc_roomId')).toBeNull();
    });

    it('clears myVoteTarget on vote reset and clears gameResult on rematch via syncRoomState', () => {
        render(<App />);

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.ROOM_UPDATE, {
                id: 'ROOM1',
                status: 'PLAYING',
                phase: 'VOTING',
                round: 1,
                players: [
                    { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                    { id: 'p2', name: 'Bob', isHost: false, isAlive: true, isSpectator: false },
                    { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false },
                ],
                descriptions: [],
                previousRounds: [],
                votes: { p1: 'VOTED' },
                config: {},
            });
            mockSocket.trigger(SOCKET_EVENTS.YOUR_INFO, { role: 'PACK', word: 'Tea', showRole: true });
            mockSocket.trigger(SOCKET_EVENTS.VOTE_CONFIRMED, { targetId: 'p2' });
        });

        expect(screen.getByText('YOUR VOTE')).toBeInTheDocument();

        // Target left during VOTING -> server removed p1's vote from room.votes
        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.ROOM_UPDATE, {
                id: 'ROOM1',
                status: 'PLAYING',
                phase: 'VOTING',
                round: 1,
                players: [
                    { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                    { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false },
                ],
                descriptions: [],
                previousRounds: [],
                votes: {},
                config: {},
            });
        });

        expect(screen.queryByText('YOUR VOTE')).not.toBeInTheDocument();
        expect(screen.queryByText(/VOTE SUBMITTED/)).not.toBeInTheDocument();

        // Transition to GAMEOVER, then rematch -> PLAYING must clear gameResult
        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.GAME_OVER, {
                winners: 'PACK',
                allRoles: [
                    { id: 'p1', name: 'Alice', role: 'PACK', word: 'Tea', isAlive: true },
                    { id: 'p3', name: 'Charlie', role: 'SIGMA', word: 'Coffee', isAlive: false },
                ],
                wordPair: ['Tea', 'Coffee'],
                scoreboard: [],
            });
        });
        expect(screen.getByText('THE PACK WINS!')).toBeInTheDocument();

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.ROOM_UPDATE, {
                id: 'ROOM1',
                status: 'PLAYING',
                phase: 'DESCRIPTION',
                round: 1,
                turnOrder: ['p1', 'p3'],
                players: [
                    { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                    { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false },
                ],
                descriptions: [],
                previousRounds: [],
                votes: {},
                config: {},
            });
        });
        expect(screen.queryByText('THE PACK WINS!')).not.toBeInTheDocument();
    });

    it('switches server URL and emits join_room on new socket connect when joining via ?server= invite URL', () => {
        render(<App />);

        fireEvent.change(screen.getByPlaceholderText('Your Name'), { target: { value: 'Alice' } });
        const roomInput = screen.getByPlaceholderText('Room Code or Invite Link');
        fireEvent.change(roomInput, {
            target: { value: 'https://sigmabluff.app/?room=xy99&server=https://party.example.com' },
        });
        expect(roomInput.value).toBe('XY99');

        fireEvent.click(screen.getByText('Join'));
        expect(ioMock).toHaveBeenCalledWith('https://party.example.com', expect.any(Object));
        // Should not emit join_room before new socket connects
        expect(mockSocket.emit).not.toHaveBeenCalledWith(SOCKET_EVENTS.JOIN_ROOM, expect.anything());

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.CONNECT);
        });
        expect(mockSocket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.JOIN_ROOM, {
            roomId: 'XY99',
            playerName: 'Alice',
            avatar: 0,
        });
    });

    it('shows toast notifications for player_kicked and player_disconnected', () => {
        render(<App />);

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.PLAYER_KICKED, { playerId: 'p2', playerName: 'Bob' });
        });
        expect(screen.getByText('Bob was removed from the room.')).toBeInTheDocument();

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.PLAYER_DISCONNECTED, 'Charlie');
        });
        expect(screen.getByText('Charlie disconnected.')).toBeInTheDocument();
    });

    it('routes room_created via syncRoomState (including PLAYING) and preserves local overrides across timer_sync/player_joined', () => {
        render(<App />);

        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.ROOM_CREATED, {
                roomId: 'ROOM9',
                sessionToken: 'tok-room9',
                room: {
                    id: 'ROOM9',
                    status: 'PLAYING',
                    phase: 'VOTING',
                    round: 1,
                    matchCount: 1,
                    players: [
                        { id: 'p1', name: 'Alice', isHost: true, isAlive: true, isSpectator: false },
                        { id: 'p2', name: 'Bob', isHost: false, isAlive: true, isSpectator: false },
                        { id: 'p3', name: 'Charlie', isHost: false, isAlive: true, isSpectator: false },
                    ],
                    descriptions: [],
                    previousRounds: [],
                    votes: {},
                    config: {},
                },
            });
            mockSocket.trigger(SOCKET_EVENTS.YOUR_INFO, { role: 'PACK', word: 'Latte', showRole: true });
            mockSocket.trigger(SOCKET_EVENTS.VOTE_CONFIRMED, { targetId: 'p2' });
        });

        expect(localStorage.getItem('uc_sessionToken')).toBe('tok-room9');
        expect(screen.getByText('YOUR VOTE')).toBeInTheDocument();

        // timer_sync & player_joined must NOT wipe localVoteTarget
        act(() => {
            mockSocket.trigger(SOCKET_EVENTS.TIMER_SYNC, {
                phase: 'VOTING',
                phaseDeadline: Date.now() + 20000,
                timerDuration: 30,
                serverNow: Date.now(),
            });
            mockSocket.trigger(SOCKET_EVENTS.PLAYER_JOINED, {
                player: { id: 'spec1', name: 'Spec', isSpectator: true, isAlive: false },
            });
        });
        expect(screen.getByText('YOUR VOTE')).toBeInTheDocument();
    });
});
