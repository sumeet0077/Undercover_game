export const CANONICAL_AVATARS = [
    '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
];

export const CURATED_AVATAR_EMOJIS = [
    ...CANONICAL_AVATARS,
    '🦁', '🐸', '🐵', '🦄', '🐙', '🤖', '👽', '👻', '🥷', '🧙',
];

const AVATAR_STORAGE_KEY = 'uc_avatar';

export function resolveAvatar(avatar, fallbackIndex = 0) {
    if (typeof avatar === 'number' && Number.isFinite(avatar)) {
        const idx = ((Math.floor(avatar) % CANONICAL_AVATARS.length) + CANONICAL_AVATARS.length) % CANONICAL_AVATARS.length;
        return CANONICAL_AVATARS[idx];
    }
    if (typeof avatar === 'string') {
        const trimmed = avatar.trim();
        if (/^\d+$/.test(trimmed)) {
            const num = parseInt(trimmed, 10);
            const idx = ((num % CANONICAL_AVATARS.length) + CANONICAL_AVATARS.length) % CANONICAL_AVATARS.length;
            return CANONICAL_AVATARS[idx];
        }
        const chars = Array.from(trimmed);
        if (chars.length > 0) {
            return chars.slice(0, 16).join('');
        }
    }
    const safeIdx = ((Math.floor(fallbackIndex) % CANONICAL_AVATARS.length) + CANONICAL_AVATARS.length) % CANONICAL_AVATARS.length;
    return CANONICAL_AVATARS[safeIdx];
}

export function normalizeAvatarValue(avatar) {
    if (typeof avatar === 'number' && Number.isFinite(avatar)) {
        return ((Math.floor(avatar) % CANONICAL_AVATARS.length) + CANONICAL_AVATARS.length) % CANONICAL_AVATARS.length;
    }
    if (typeof avatar === 'string') {
        const trimmed = avatar.trim();
        if (!trimmed) return 0;
        const canonicalIdx = CANONICAL_AVATARS.indexOf(trimmed);
        if (canonicalIdx !== -1) return canonicalIdx;
        if (/^\d+$/.test(trimmed)) {
            return ((parseInt(trimmed, 10) % CANONICAL_AVATARS.length) + CANONICAL_AVATARS.length) % CANONICAL_AVATARS.length;
        }
        return Array.from(trimmed).slice(0, 16).join('');
    }
    return 0;
}

export function getSavedAvatar() {
    try {
        if (typeof localStorage === 'undefined') return 0;
        const raw = localStorage.getItem(AVATAR_STORAGE_KEY);
        if (raw === null || raw === '') return 0;
        return normalizeAvatarValue(raw);
    } catch {
        return 0;
    }
}

export function saveAvatar(avatar) {
    const normalized = normalizeAvatarValue(avatar);
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(AVATAR_STORAGE_KEY, String(normalized));
        }
    } catch {
        // Ignore storage errors
    }
    return normalized;
}
