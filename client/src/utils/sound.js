const SFX_MUTED_KEY = 'uc_sfxMuted';
const TTS_MUTED_KEY = 'uc_ttsMuted';

export const getSfxMuted = () => {
    try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(SFX_MUTED_KEY) === 'true';
    } catch {
        return false;
    }
};

export const setSfxMuted = (muted) => {
    const next = Boolean(muted);
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(SFX_MUTED_KEY, String(next));
        }
    } catch {
        // Ignore storage errors
    }
    return next;
};

export const getTtsMuted = () => {
    try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(TTS_MUTED_KEY) === 'true';
    } catch {
        return false;
    }
};

export const setTtsMuted = (muted) => {
    const next = Boolean(muted);
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(TTS_MUTED_KEY, String(next));
        }
    } catch {
        // Ignore storage errors
    }
    return next;
};

export const speakText = (text, options = {}) => {
    const muted = options?.muted ?? getTtsMuted();
    if (muted) return;
    if (typeof window === 'undefined' || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
        return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    const femaleVoice = voices.find(
        (v) => v.name.includes('Female') || v.name.includes('Samantha') || v.name.includes('Google US English')
    );
    if (femaleVoice) utterance.voice = femaleVoice;
    utterance.rate = options.rate ?? 0.9;
    synth.speak(utterance);
};

let sharedAudioCtx = null;
let sharedAudioCtxCtor = null;
let pendingDingTimer = null;

function getSharedAudioContext() {
    if (typeof window === 'undefined') return { ctx: null, AudioCtx: null };
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return { ctx: null, AudioCtx: null };

    if (!sharedAudioCtx || sharedAudioCtxCtor !== AudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtx();
        sharedAudioCtxCtor = AudioCtx;
    }

    if (sharedAudioCtx.state === 'suspended' && typeof sharedAudioCtx.resume === 'function') {
        try {
            const res = sharedAudioCtx.resume();
            if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
            // Ignore resume errors
        }
    }

    return { ctx: sharedAudioCtx, AudioCtx };
}

export const playWinSound = (winner, options = {}) => {
    const muted = options?.muted ?? getSfxMuted();
    if (muted) return;

    const { ctx, AudioCtx } = getSharedAudioContext();
    if (!ctx || !AudioCtx) return;

    if (pendingDingTimer) {
        clearTimeout(pendingDingTimer);
        pendingDingTimer = null;
    }

    const now = ctx.currentTime;

    if (winner === 'PACK') {
        // Happy C Major Arpeggio (C4, E4, G4, C5)
        [261.63, 329.63, 392.00, 523.25].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            osc.type = 'triangle'; // Smooth but bright
            osc.frequency.setValueAtTime(freq, now + i * 0.1);

            gain.gain.setValueAtTime(0, now + i * 0.1);
            gain.gain.linearRampToValueAtTime(0.2, now + i * 0.1 + 0.05);
            gain.gain.exponentialRampToValueAtTime(0.01, now + i * 0.1 + 0.5);

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.start(now + i * 0.1);
            osc.stop(now + i * 0.1 + 0.6);
        });

        // Add a little "ding" at the end
        pendingDingTimer = setTimeout(() => {
            pendingDingTimer = null;
            if (options?.muted ?? getSfxMuted()) return;
            if (typeof window === 'undefined') return;
            const currentAudioCtx = window.AudioContext || window.webkitAudioContext;
            if (currentAudioCtx !== AudioCtx || sharedAudioCtx !== ctx || ctx.state === 'closed') return;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1046.50, ctx.currentTime);
            gain.gain.setValueAtTime(0.2, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.5);
        }, 400);

    } else {
        // SIGMA / GLITCH: Dark, suspenseful chord
        // Dissonant Cluster (C#3, G3, C4)
        [138.59, 196.00, 261.63].forEach((freq) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            osc.type = 'sawtooth'; // Rough sound
            osc.frequency.setValueAtTime(freq, now);

            // Slow fade in
            gain.gain.setValueAtTime(0, now);
            gain.gain.linearRampToValueAtTime(0.15, now + 1);
            gain.gain.linearRampToValueAtTime(0, now + 3); // Long decay

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.start(now);
            osc.stop(now + 3);
        });

        // Deep bass thud
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(60, now);
        osc.frequency.exponentialRampToValueAtTime(10, now + 1); // Pitch drop
        gain.gain.setValueAtTime(0.5, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 1.5);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 1.5);
    }
};

export const playRoleSound = (role, options = {}) => {
    // Reuse win sounds but INVERTED for elimination:
    // Pack member died = BAD = Play Danger Sound (Sigma theme)
    // Imposter died = GOOD = Play Happy Sound (Pack theme)
    const soundTheme = role === 'PACK' ? 'SIGMA' : 'PACK';
    playWinSound(soundTheme, options);
};
