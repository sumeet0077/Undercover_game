// Zero-dependency ISO/IEC 18004 Byte-mode QR Code generator (Versions 1-8, ECC Level M)

const VERSION_SPECS = [
    null,
    { size: 21, totalData: 16, blocks: [{ count: 1, data: 16, ec: 10 }], align: [] },
    { size: 25, totalData: 28, blocks: [{ count: 1, data: 28, ec: 16 }], align: [6, 18] },
    { size: 29, totalData: 44, blocks: [{ count: 1, data: 44, ec: 26 }], align: [6, 22] },
    { size: 33, totalData: 64, blocks: [{ count: 2, data: 32, ec: 18 }], align: [6, 26] },
    { size: 37, totalData: 86, blocks: [{ count: 2, data: 43, ec: 24 }], align: [6, 30] },
    { size: 41, totalData: 108, blocks: [{ count: 4, data: 27, ec: 16 }], align: [6, 34] },
    { size: 45, totalData: 124, blocks: [{ count: 4, data: 31, ec: 18 }], align: [6, 22, 38] },
    { size: 49, totalData: 154, blocks: [{ count: 2, data: 38, ec: 22 }, { count: 2, data: 39, ec: 22 }], align: [6, 24, 42] },
];

// GF(256) lookup tables for primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i += 1) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j += 1) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function rsComputeEc(dataBytes, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const buf = new Uint8Array(dataBytes.length + ecCount);
    buf.set(dataBytes);
    for (let i = 0; i < dataBytes.length; i += 1) {
        const coef = buf[i];
        if (coef !== 0) {
            for (let j = 0; j < gen.length; j += 1) {
                buf[i + j] ^= gfMul(gen[j], coef);
            }
        }
    }
    return Array.from(buf.slice(dataBytes.length));
}

function encodeUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
        return Array.from(new TextEncoder().encode(str));
    }
    const bytes = [];
    for (let i = 0; i < str.length; i += 1) {
        const code = str.charCodeAt(i);
        bytes.push(code & 0xff);
    }
    return bytes;
}

function selectVersion(byteLength) {
    for (let v = 1; v < VERSION_SPECS.length; v += 1) {
        // Byte mode header is 4 bits mode + 8 bits length = 12 bits = 1.5 bytes -> need 4 + 8 + 8*byteLength <= totalData*8
        if (12 + byteLength * 8 <= VERSION_SPECS[v].totalData * 8) {
            return v;
        }
    }
    throw new Error(`QR payload too long (${byteLength} bytes)`);
}

function buildCodewords(bytes, spec) {
    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i -= 1) {
            bits.push((val >> i) & 1);
        }
    };

    // Byte mode indicator (0100) + 8-bit character count
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) {
        pushBits(b, 8);
    }

    const totalDataBits = spec.totalData * 8;
    const terminatorLen = Math.min(4, totalDataBits - bits.length);
    for (let i = 0; i < terminatorLen; i += 1) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let j = 0; j < 8; j += 1) {
            byte = (byte << 1) | bits[i + j];
        }
        dataCodewords.push(byte);
    }

    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (dataCodewords.length < spec.totalData) {
        dataCodewords.push(padBytes[padIdx % 2]);
        padIdx += 1;
    }

    const blocksData = [];
    const blocksEc = [];
    let offset = 0;
    for (const grp of spec.blocks) {
        for (let b = 0; b < grp.count; b += 1) {
            const slice = dataCodewords.slice(offset, offset + grp.data);
            offset += grp.data;
            blocksData.push(slice);
            blocksEc.push(rsComputeEc(slice, grp.ec));
        }
    }

    const interleaved = [];
    const maxDataLen = Math.max(...blocksData.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i += 1) {
        for (const blk of blocksData) {
            if (i < blk.length) interleaved.push(blk[i]);
        }
    }
    const maxEcLen = Math.max(...blocksEc.map((b) => b.length));
    for (let i = 0; i < maxEcLen; i += 1) {
        for (const ec of blocksEc) {
            if (i < ec.length) interleaved.push(ec[i]);
        }
    }

    const finalBits = [];
    for (const cw of interleaved) {
        for (let i = 7; i >= 0; i -= 1) {
            finalBits.push((cw >> i) & 1);
        }
    }
    return finalBits;
}

function createMatrixWithFunctions(version, spec) {
    const size = spec.size;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

    const setFunc = (r, c, val) => {
        if (r >= 0 && r < size && c >= 0 && c < size) {
            modules[r][c] = Boolean(val);
            reserved[r][c] = true;
        }
    };

    const drawFinder = (top, left) => {
        for (let dr = -1; dr <= 7; dr += 1) {
            for (let dc = -1; dc <= 7; dc += 1) {
                const r = top + dr;
                const c = left + dc;
                if (r < 0 || r >= size || c < 0 || c >= size) continue;
                const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                setFunc(r, c, inOuter && (onBorder || inInner));
            }
        }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    for (const ar of spec.align) {
        for (const ac of spec.align) {
            if (reserved[ar][ac]) continue;
            for (let dr = -2; dr <= 2; dr += 1) {
                for (let dc = -2; dc <= 2; dc += 1) {
                    const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
                    setFunc(ar + dr, ac + dc, isDark);
                }
            }
        }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i += 1) {
        if (!reserved[6][i]) setFunc(6, i, i % 2 === 0);
        if (!reserved[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    // Dark module
    setFunc(4 * version + 9, 8, true);

    // Reserve format info coordinates
    for (let i = 0; i <= 8; i += 1) {
        if (i !== 6) {
            reserved[8][i] = true;
            reserved[i][8] = true;
        }
    }
    for (let i = size - 8; i < size; i += 1) {
        reserved[8][i] = true;
        if (i !== size - 8) reserved[i][8] = true;
    }

    // Version info for >= 7
    if (version >= 7) {
        let rem = version;
        for (let i = 0; i < 12; i += 1) {
            rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
        }
        const bits = (version << 12) | rem;
        for (let i = 0; i < 18; i += 1) {
            const bit = Boolean((bits >> i) & 1);
            const r = Math.floor(i / 3);
            const c = size - 11 + (i % 3);
            setFunc(r, c, bit);
            setFunc(c, r, bit);
        }
    }

    return { modules, reserved };
}

function getFormatBits(mask) {
    // Error correction level M = 00
    const data = mask & 0b111; // (0b00 << 3) | mask
    let rem = data;
    for (let i = 0; i < 10; i += 1) {
        rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    }
    return ((data << 10) | rem) ^ 0x5412;
}

function applyFormatInfo(modules, size, mask) {
    const bits = getFormatBits(mask);
    for (let i = 0; i < 15; i += 1) {
        const bit = Boolean((bits >> i) & 1);
        // Copy 1: around top-left finder
        if (i < 6) modules[i][8] = bit;
        else if (i < 8) modules[i + 1][8] = bit;
        else if (i === 8) modules[8][7] = bit;
        else modules[8][14 - i] = bit;

        // Copy 2: top-right & bottom-left
        if (i < 8) modules[8][size - 1 - i] = bit;
        else modules[size - 15 + i][8] = bit;
    }
}

function maskCondition(mask, r, c) {
    switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        default: return false;
    }
}

function computePenalty(modules, size) {
    let penalty = 0;
    // Rule 1: consecutive same-color modules >= 5
    for (let r = 0; r < size; r += 1) {
        let runColor = modules[r][0];
        let runLen = 1;
        for (let c = 1; c < size; c += 1) {
            if (modules[r][c] === runColor) {
                runLen += 1;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c += 1) {
        let runColor = modules[0][c];
        let runLen = 1;
        for (let r = 1; r < size; r += 1) {
            if (modules[r][c] === runColor) {
                runLen += 1;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r += 1) {
        for (let c = 0; c < size - 1; c += 1) {
            const color = modules[r][c];
            if (
                modules[r][c + 1] === color &&
                modules[r + 1][c] === color &&
                modules[r + 1][c + 1] === color
            ) {
                penalty += 3;
            }
        }
    }

    // Rule 4: dark module ratio
    let dark = 0;
    for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
            if (modules[r][c]) dark += 1;
        }
    }
    const percent = (dark * 100) / (size * size);
    const prev5 = Math.floor(Math.abs(percent - 50) / 5);
    penalty += prev5 * 10;

    return penalty;
}

export function generateQrMatrix(text) {
    const str = String(text ?? '');
    const bytes = encodeUtf8Bytes(str);
    const version = selectVersion(bytes.length);
    const spec = VERSION_SPECS[version];
    const dataBits = buildCodewords(bytes, spec);
    const { modules: base, reserved } = createMatrixWithFunctions(version, spec);
    const size = spec.size;

    // Place data bits in zig-zag pattern
    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let step = 0; step < size; step += 1) {
            const r = upward ? size - 1 - step : step;
            for (let dc = 0; dc < 2; dc += 1) {
                const c = right - dc;
                if (!reserved[r][c]) {
                    base[r][c] = bitIdx < dataBits.length ? Boolean(dataBits[bitIdx]) : false;
                    bitIdx += 1;
                }
            }
        }
        upward = !upward;
    }

    let bestMask = 0;
    let bestPenalty = Infinity;
    let bestModules = base;

    for (let mask = 0; mask < 8; mask += 1) {
        const candidate = base.map((row, r) =>
            row.map((val, c) => (!reserved[r][c] && maskCondition(mask, r, c) ? !val : val))
        );
        applyFormatInfo(candidate, size, mask);
        const penalty = computePenalty(candidate, size);
        if (penalty < bestPenalty) {
            bestPenalty = penalty;
            bestMask = mask;
            bestModules = candidate;
        }
    }

    return {
        version,
        size,
        mask: bestMask,
        modules: bestModules,
    };
}

export function generateQrSvgData(text, quietZone = 4) {
    const { size, modules, version } = generateQrMatrix(text);
    const total = size + quietZone * 2;
    const parts = [];
    for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
            if (modules[r][c]) {
                parts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
            }
        }
    }
    return {
        version,
        size,
        totalSize: total,
        viewBox: `0 0 ${total} ${total}`,
        pathD: parts.join(''),
    };
}

export function parseRoomInvite(rawInput) {
    const trimmed = typeof rawInput === 'string' ? rawInput.trim() : '';
    if (!trimmed) return null;

    const looksLikeUrl =
        trimmed.includes('://') ||
        trimmed.includes('?') ||
        trimmed.includes('/') ||
        /^(https?|sigmabluff):/i.test(trimmed);

    // URL parsing (supports https://...?room=..., https://...?code=..., sigmabluff://join?room=...)
    if (looksLikeUrl) {
        try {
            const normalizedUrl = trimmed.startsWith('?') ? `https://placeholder.local${trimmed}` : trimmed;
            const parsed = new URL(normalizedUrl);
            const roomParam = parsed.searchParams.get('room') || parsed.searchParams.get('code');
            const serverParam = parsed.searchParams.get('server');
            if (roomParam) {
                const cleanRoom = roomParam.trim().toUpperCase();
                if (/^[A-Z0-9]{4,12}$/.test(cleanRoom)) {
                    return {
                        roomId: cleanRoom,
                        serverUrl: serverParam && serverParam.trim() ? serverParam.trim() : null,
                    };
                }
            }
            return null;
        } catch {
            // Fall through to regex extraction for query-like fragments with ? or /
        }
        const match = trimmed.match(/(?:^|[?&])(?:room|code)=([A-Z0-9]{4,12})(?:&|#|$)/i);
        if (match && match[1]) {
            const serverMatch = trimmed.match(/(?:^|[?&])server=([^&#]+)/i);
            let serverUrl = null;
            if (serverMatch && serverMatch[1]) {
                try {
                    serverUrl = decodeURIComponent(serverMatch[1]).trim() || null;
                } catch {
                    serverUrl = serverMatch[1].trim() || null;
                }
            }
            return { roomId: match[1].trim().toUpperCase(), serverUrl };
        }
        return null;
    }

    // Bare room code: only accept clean 4-12 char alphanumeric strings
    if (/^[A-Z0-9]{4,12}$/i.test(trimmed)) {
        return {
            roomId: trimmed.toUpperCase(),
            serverUrl: null,
        };
    }

    return null;
}
