/* Self-contained ISO/IEC 18004 Byte-mode QR Code generator (EC Level L, Versions 1–6). */
(function (root) {
  'use strict';

  // ISO/IEC 18004 Table 9 (EC Level L) & Annex E alignment coordinates for Versions 1–6.
  const VERSIONS = [
    null,
    { version: 1, size: 21, totalCodewords: 26, dataCodewords: 19, ecPerBlock: 7, blocks: 1, align: [] },
    { version: 2, size: 25, totalCodewords: 44, dataCodewords: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
    { version: 3, size: 29, totalCodewords: 70, dataCodewords: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
    { version: 4, size: 33, totalCodewords: 100, dataCodewords: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
    { version: 5, size: 37, totalCodewords: 134, dataCodewords: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
    { version: 6, size: 41, totalCodewords: 172, dataCodewords: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] }
  ];

  // GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D).
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  const rsGenCache = new Map();
  function rsGenerator(degree) {
    if (rsGenCache.has(degree)) return rsGenCache.get(degree);
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      const next = new Uint8Array(poly.length + 1);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    rsGenCache.set(degree, poly);
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1];
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  function utf8Bytes(text) {
    const str = String(text ?? '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    const encoded = unescape(encodeURIComponent(str));
    const out = new Uint8Array(encoded.length);
    for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
    return out;
  }

  function selectVersion(byteLength) {
    for (let v = 1; v < VERSIONS.length; v++) {
      const spec = VERSIONS[v];
      // Byte mode (4 bits) + 8-bit char count (V1–V9) + byteLength * 8 <= dataCodewords * 8
      if (12 + byteLength * 8 <= spec.dataCodewords * 8) return spec;
    }
    throw new RangeError('QR input exceeds Version 6 EC-L capacity (134 UTF-8 bytes).');
  }

  function buildDataCodewords(bytes, spec) {
    const capacityBits = spec.dataCodewords * 8;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode indicator (0100) + 8-bit character count + payload bytes
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    // Terminator (up to 4 zero bits)
    const termLen = Math.min(4, capacityBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);

    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = new Uint8Array(spec.dataCodewords);
    const byteCount = bits.length / 8;
    for (let i = 0; i < byteCount; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
      codewords[i] = b;
    }

    // Pad codewords alternating 0xEC and 0x11
    let padToggle = 0;
    for (let i = byteCount; i < spec.dataCodewords; i++) {
      codewords[i] = padToggle === 0 ? 0xec : 0x11;
      padToggle ^= 1;
    }
    return codewords;
  }

  function interleaveBlocks(dataCodewords, spec) {
    const blockDataLen = spec.dataCodewords / spec.blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < spec.blocks; b++) {
      const start = b * blockDataLen;
      const block = dataCodewords.subarray(start, start + blockDataLen);
      dataBlocks.push(block);
      ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
    }

    const out = new Uint8Array(spec.totalCodewords);
    let pos = 0;
    for (let i = 0; i < blockDataLen; i++) {
      for (let b = 0; b < spec.blocks; b++) out[pos++] = dataBlocks[b][i];
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (let b = 0; b < spec.blocks; b++) out[pos++] = ecBlocks[b][i];
    }
    return out;
  }

  function createBaseMatrix(spec) {
    const n = spec.size;
    const modules = Array.from({ length: n }, () => new Uint8Array(n));
    const isFn = Array.from({ length: n }, () => new Uint8Array(n));

    const setFn = (r, c, dark) => {
      if (r < 0 || r >= n || c < 0 || c >= n) return;
      modules[r][c] = dark ? 1 : 0;
      isFn[r][c] = 1;
    };

    // Finder patterns (7x7) + 1-module white separators
    const drawFinder = (top, left) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || r >= n || c < 0 || c >= n) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark = inOuter && (
            dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
          );
          setFn(r, c, dark);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Timing patterns (row 6 and col 6 between separators)
    for (let i = 8; i < n - 8; i++) {
      const dark = i % 2 === 0;
      setFn(6, i, dark);
      setFn(i, 6, dark);
    }

    // Alignment patterns (5x5), skipping overlaps with finders
    for (const rc of spec.align) {
      for (const cc of spec.align) {
        if ((rc <= 8 && cc <= 8) || (rc <= 8 && cc >= n - 9) || (rc >= n - 9 && cc <= 8)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFn(rc + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    // Reserve format information areas (values written per mask below)
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFn(8, i, false);
        setFn(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) setFn(8, n - 1 - i, false);
    for (let i = 0; i < 7; i++) setFn(n - 1 - i, 8, false);

    // Always-dark module at (4*version + 9, 8)
    setFn(4 * spec.version + 9, 8, true);

    return { modules, isFn };
  }

  function placeCodewords(modules, isFn, codewords) {
    const n = modules.length;
    const totalBits = codewords.length * 8;
    let bitIdx = 0;
    let upward = true;

    for (let col = n - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < n; step++) {
        const row = upward ? n - 1 - step : step;
        for (let offset = 0; offset < 2; offset++) {
          const c = col - offset;
          if (isFn[row][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          modules[row][c] = bit;
        }
      }
      upward = !upward;
    }
  }

  function formatInfoBits(mask) {
    // EC Level L = 01, combined with 3-bit mask -> 5 data bits
    const data = (0b01 << 3) | (mask & 0b111);
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function writeFormatBits(modules, mask) {
    const n = modules.length;
    const bits = formatInfoBits(mask);
    const bit = (i) => (bits >>> i) & 1;

    // Strip 1: top-left around finder (MSB bit 14 at (8,0) -> LSB bit 0 at (0,8))
    const strip1 = [
      [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
      [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]
    ];
    for (let i = 0; i < 15; i++) {
      modules[strip1[i][0]][strip1[i][1]] = bit(i);
    }

    // Strip 2: top-right horizontal (bits 0..7) + bottom-left vertical (bits 8..14)
    for (let i = 0; i < 8; i++) modules[8][n - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) modules[n - 15 + i][8] = bit(i);
  }

  function maskBit(mask, r, c) {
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

  function applyMask(baseModules, isFn, mask) {
    const n = baseModules.length;
    const out = Array.from({ length: n }, (_, r) => {
      const row = new Uint8Array(n);
      const src = baseModules[r];
      const fnRow = isFn[r];
      for (let c = 0; c < n; c++) {
        row[c] = fnRow[c] ? src[c] : (maskBit(mask, r, c) ? (src[c] ^ 1) : src[c]);
      }
      return row;
    });
    writeFormatBits(out, mask);
    return out;
  }

  function linePenalty(getVal, n) {
    let score = 0;
    let runColor = getVal(0);
    let runLen = 1;
    for (let i = 1; i < n; i++) {
      const v = getVal(i);
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);

    // Rule 3: 10111010000 or 00001011101 (11-module finder-like patterns)
    for (let i = 0; i <= n - 11; i++) {
      const a =
        getVal(i) === 1 && getVal(i + 1) === 0 && getVal(i + 2) === 1 && getVal(i + 3) === 1 &&
        getVal(i + 4) === 1 && getVal(i + 5) === 0 && getVal(i + 6) === 1 && getVal(i + 7) === 0 &&
        getVal(i + 8) === 0 && getVal(i + 9) === 0 && getVal(i + 10) === 0;
      const b =
        getVal(i) === 0 && getVal(i + 1) === 0 && getVal(i + 2) === 0 && getVal(i + 3) === 0 &&
        getVal(i + 4) === 1 && getVal(i + 5) === 0 && getVal(i + 6) === 1 && getVal(i + 7) === 1 &&
        getVal(i + 8) === 1 && getVal(i + 9) === 0 && getVal(i + 10) === 1;
      if (a || b) score += 40;
    }
    return score;
  }

  function penaltyScore(modules) {
    const n = modules.length;
    let penalty = 0;

    // Rule 1 & Rule 3 across rows and columns
    for (let r = 0; r < n; r++) penalty += linePenalty((c) => modules[r][c], n);
    for (let c = 0; c < n; c++) penalty += linePenalty((r) => modules[r][c], n);

    // Rule 2: 2x2 same-colored blocks
    for (let r = 0; r < n - 1; r++) {
      const row0 = modules[r];
      const row1 = modules[r + 1];
      for (let c = 0; c < n - 1; c++) {
        const v = row0[c];
        if (v === row0[c + 1] && v === row1[c] && v === row1[c + 1]) penalty += 3;
      }
    }

    // Rule 4: dark module balance
    let dark = 0;
    for (let r = 0; r < n; r++) {
      const row = modules[r];
      for (let c = 0; c < n; c++) dark += row[c];
    }
    const total = n * n;
    const k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
    penalty += k * 10;

    return penalty;
  }

  function encode(text) {
    const bytes = utf8Bytes(text);
    const spec = selectVersion(bytes.length);
    const dataCodewords = buildDataCodewords(bytes, spec);
    const finalCodewords = interleaveBlocks(dataCodewords, spec);
    const { modules: base, isFn } = createBaseMatrix(spec);
    placeCodewords(base, isFn, finalCodewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMatrix = null;
    for (let mask = 0; mask < 8; mask++) {
      const candidate = applyMask(base, isFn, mask);
      const score = penaltyScore(candidate);
      if (score < bestScore) {
        bestScore = score;
        bestMask = mask;
        bestMatrix = candidate;
      }
    }

    return {
      version: spec.version,
      size: spec.size,
      mask: bestMask,
      modules: bestMatrix.map((row) => Array.from(row))
    };
  }

  function toSVG(text, size = 196) {
    const qr = encode(text);
    const quiet = 4;
    const dim = qr.size + quiet * 2;
    const px = Math.max(32, Math.round(Number(size) || 196));
    const parts = [];

    for (let r = 0; r < qr.size; r++) {
      const row = qr.modules[r];
      let c = 0;
      while (c < qr.size) {
        if (!row[c]) {
          c++;
          continue;
        }
        const start = c;
        while (c < qr.size && row[c]) c++;
        const run = c - start;
        parts.push(`M${start + quiet} ${r + quiet}h${run}v1h-${run}z`);
      }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${dim}" height="${dim}" fill="#fff"/><path fill="#111" d="${parts.join('')}"/></svg>`;
  }

  const api = { encode, toSVG };
  root.StagebookQR = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
