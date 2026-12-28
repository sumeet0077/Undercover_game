export const WORD_CATEGORIES = {
    EASY: [
        ['Apple', 'Pear'],
        ['Cat', 'Dog'],
        ['Coffee', 'Tea'],
        ['Sun', 'Moon'],
        ['Car', 'Truck'],
        ['Ocean', 'Lake'],
        ['Pen', 'Pencil'],
        ['Chair', 'Sofa'],
        ['Shirt', 'T-Shirt'],
        ['Shoes', 'Boots'],
        ['Football', 'Basketball'],
        ['Fork', 'Spoon'],
        ['Doctor', 'Nurse'],
        ['King', 'Queen'],
        ['Gold', 'Silver'],
        ['Milk', 'Juice'],
        ['Door', 'Window'],
        ['Phone', 'Tablet'],
        ['Laptop', 'Desktop'],
        ['Train', 'Bus'],
        ['Plane', 'Helicopter'],
        ['House', 'Apartment'],
        ['River', 'Stream'],
        ['Rain', 'Snow'],
        ['Hot', 'Cold'],
    ],
    MEDIUM: [
        ['Facebook', 'Twitter'],
        ['Superman', 'Batman'],
        ['Guitar', 'Violin'],
        ['Beer', 'Wine'],
        ["McDonald's", 'Burger King'],
        ['Harry Potter', 'Lord of the Rings'],
        ['Tennis', 'Badminton'],
        ['Piano', 'Keyboard'],
        ['Taxi', 'Uber'],
        ['Hotel', 'Motel'],
        ['Netflix', 'YouTube'],
        ['Instagram', 'Snapchat'],
        ['iOS', 'Android'],
        ['Marvel', 'DC'],
        ['Coke', 'Pepsi'],
        ['Star Wars', 'Star Trek'],
        ['Visa', 'Mastercard'],
        ['Harvard', 'Yale'],
        ['Tokyo', 'Kyoto'],
        ['New York', 'Los Angeles'],
        ['Rome', 'Athens'],
        ['Dolphin', 'Whale'],
        ['Lion', 'Tiger'],
        ['Eagle', 'Falcon'],
        ['Shark', 'Octopus'],
        ['Rose', 'Tulip'],
        ['Diamond', 'Ruby'],
        ['Poker', 'Blackjack'],
        ['Skiing', 'Snowboarding'],
        ['Surf', 'Skate'],
    ],
    TRICKY: [
        ['Love', 'Like'],
        ['Crocodile', 'Alligator'],
        ['Butter', 'Margarine'],
        ['Perfume', 'Cologne'],
        ['Glasses', 'Sunglasses'],
        ['Turtle', 'Tortoise'],
        ['Biscuit', 'Cookie'],
        ['Jam', 'Jelly'],
        ['Rabbit', 'Hare'],
        ['Bee', 'Wasp'],
        ['Muffin', 'Cupcake'],
        ['Pancake', 'Waffle'],
        ['Tangerine', 'Orange'],
        ['Lemon', 'Lime'],
        ['Soup', 'Stew'],
        ['Boat', 'Ship'],
        ['Street', 'Road'],
        ['Clock', 'Watch'],
        ['Jacket', 'Coat'],
        ['Hat', 'Cap'],
        ['Stairs', 'Ladder'],
        ['Pill', 'Capsule'],
        ['Fog', 'Mist'],
        ['Thunder', 'Lightning'],
        ['Cave', 'Tunnel'],
        ['Bridge', 'Overpass'],
        ['Prison', 'Jail'],
        ['Thief', 'Robber'],
        ['Smile', 'Laugh'],
        ['Cry', 'Sob'],
    ],
    PLACES: [
        ['London', 'Paris'],
        ['Beach', 'Pool'],
        ['School', 'College'],
        ['Library', 'Bookstore'],
        ['Cinema', 'Theater'],
        ['Zoo', 'Aquarium'],
        ['Museum', 'Gallery'],
        ['Park', 'Garden'],
        ['Kitchen', 'Restaurant'],
        ['Bedroom', 'Hotel Room'],
        ['Bar', 'Club'],
        ['Church', 'Cathedral'],
        ['Castle', 'Palace'],
        ['Tent', 'Cabin'],
        ['Market', 'Supermarket'],
        ['Pharmacy', 'Hospital'],
    ],
    CONCEPTS: [
        ['Dream', 'Nightmare'],
        ['Success', 'Victory'],
        ['Genius', 'Intelligent'],
        ['Rich', 'Wealthy'],
        ['Ghost', 'Spirit'],
        ['Knowledge', 'Wisdom'],
        ['Talent', 'Skill'],
        ['Luck', 'Destiny'],
        ['Fear', 'Anxiety'],
        ['Hope', 'Faith'],
        ['War', 'Battle'],
        ['Peace', 'Silence'],
        ['Law', 'Rule'],
        ['Fact', 'Truth'],
        ['Error', 'Mistake'],
        ['Problem', 'Puzzle'],
        ['Secret', 'Mystery'],
        ['Magic', 'Illusion'],
        ['Art', 'Design'],
        ['Music', 'Noise'],
    ],
};

export const WORD_PAIRS = [
    ...WORD_CATEGORIES.EASY,
    ...WORD_CATEGORIES.MEDIUM,
    ...WORD_CATEGORIES.TRICKY,
    ...WORD_CATEGORIES.PLACES,
    ...WORD_CATEGORIES.CONCEPTS,
];

export const CATEGORY_OPTIONS = ['ALL', 'EASY', 'MEDIUM', 'TRICKY', 'PLACES', 'CONCEPTS', 'CUSTOM'];

const CUSTOM_WORDS_STORAGE_KEY = 'uc_customWords';

export function validateCustomPair(wordA, wordB) {
    const a = typeof wordA === 'string' ? wordA.trim().slice(0, 60).trim() : '';
    const b = typeof wordB === 'string' ? wordB.trim().slice(0, 60).trim() : '';
    if (!a || !b) return null;
    if (a.toLowerCase() === b.toLowerCase()) return null;
    return [a, b];
}

export function sanitizeCustomWords(pairs) {
    if (!Array.isArray(pairs)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of pairs) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const pair = validateCustomPair(entry[0], entry[1]);
        if (!pair) continue;
        const key = `${pair[0].toLowerCase()}::${pair[1].toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(pair);
        if (out.length >= 100) break;
    }
    return out;
}

export function parseCustomWordsText(text) {
    if (typeof text !== 'string') return [];
    const lines = text.split(/\r?\n/);
    const pairs = [];
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const parts = line.split(/\s*(?:\/|\||,|;|\t|->| - )\s*/);
        if (parts.length >= 2) {
            const pair = validateCustomPair(parts[0], parts[1]);
            if (pair) pairs.push(pair);
        }
    }
    return sanitizeCustomWords(pairs);
}

export function getSavedCustomWords() {
    try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(CUSTOM_WORDS_STORAGE_KEY);
        if (!raw) return [];
        return sanitizeCustomWords(JSON.parse(raw));
    } catch {
        return [];
    }
}

export function saveCustomWords(pairs) {
    const sanitized = sanitizeCustomWords(pairs);
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(CUSTOM_WORDS_STORAGE_KEY, JSON.stringify(sanitized));
        }
    } catch {
        // Ignore storage failures
    }
    return sanitized;
}

export function getPairsForCategory(category, customWords = []) {
    if (category === 'CUSTOM') {
        const sanitized = sanitizeCustomWords(customWords);
        return sanitized.length > 0 ? sanitized : WORD_PAIRS;
    }
    if (category && WORD_CATEGORIES[category]) {
        return WORD_CATEGORIES[category];
    }
    return WORD_PAIRS;
}

export function createShuffledIndices(length, rng = Math.random) {
    const indices = Array.from({ length }, (_, i) => i);
    for (let i = indices.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    return indices;
}

export function drawNextPair(pairs, deckState = null, rng = Math.random) {
    const safePairs = Array.isArray(pairs) && pairs.length > 0 ? pairs : WORD_PAIRS;
    let remaining = Array.isArray(deckState?.remaining)
        ? deckState.remaining.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < safePairs.length)
        : [];
    if (remaining.length === 0) {
        remaining = createShuffledIndices(safePairs.length, rng);
    }
    const [pickedIdx, ...rest] = remaining;
    return {
        pair: safePairs[pickedIdx],
        nextDeck: {
            remaining: rest,
            total: safePairs.length,
        },
    };
}
