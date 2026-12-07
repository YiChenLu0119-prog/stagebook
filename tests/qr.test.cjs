'use strict';

const assert = require('node:assert/strict');
const StagebookQR = require('../src/qr.js');

// Independent ISO/IEC 18004 EC-L Version 1–6 reference table for decoding verification.
const SPECS = {
  1: { size: 21, total: 26, data: 19, ecPerBlock: 7, blocks: 1, align: [] },
  2: { size: 25, total: 44, data: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  3: { size: 29, total: 70, data: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  4: { size: 33, total: 100, data: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  5: { size: 37, total: 134, data: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  6: { size: 41, total: 172, data: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] }
};

// Independent GF(256) (primitive poly 0x11D) for Reed-Solomon syndrome verification.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}
function gfEvalPoly(coeffs, x) {
  // Horner evaluation of c[0]*x^(m-1) + ... + c[m-1]
  let acc = 0;
  for (let i = 0; i < coeffs.length; i++) {
    acc = gfMul(acc, x) ^ coeffs[i];
  }
  return acc;
}

function bchRemainder(bits15) {
  let rem = bits15;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return rem;
}

function maskPredicate(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: throw new Error('Invalid mask: ' + mask);
  }
}

function buildFunctionMask(ver) {
  const spec = SPECS[ver];
  const n = spec.size;
  const fn = Array.from({ length: n }, () => new Uint8Array(n));
  const mark = (r, c) => {
    if (r >= 0 && r < n && c >= 0 && c < n) fn[r][c] = 1;
  };
  // 3 finders + separators
  for (const [top, left] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) mark(top + dr, left + dc);
    }
  }
  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    mark(6, i);
    mark(i, 6);
  }
  // Alignment patterns
  for (const rc of spec.align) {
    for (const cc of spec.align) {
      if ((rc <= 8 && cc <= 8) || (rc <= 8 && cc >= n - 9) || (rc >= n - 9 && cc <= 8)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) mark(rc + dr, cc + dc);
      }
    }
  }
  // Format strips + dark module
  for (let i = 0; i <= 8; i++) {
    mark(8, i);
    mark(i, 8);
  }
  for (let i = 0; i < 8; i++) mark(8, n - 1 - i);
  for (let i = 0; i < 8; i++) mark(n - 1 - i, 8);
  return fn;
}

function verifyAndDecode(qr, expectedText, expectedVersion) {
  const { version, size, mask, modules } = qr;
  assert.equal(version, expectedVersion, `Version mismatch for "${expectedText.slice(0, 32)}"`);
  const spec = SPECS[version];
  assert.ok(spec, `Unsupported version ${version}`);
  assert.equal(size, spec.size, 'Matrix size must match 4*version + 17');
  assert.equal(modules.length, size);
  for (const row of modules) assert.equal(row.length, size);

  // 1. Verify 3 corner 7x7 finder patterns + 1-module white separators
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inFinder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const want = inFinder && (
          dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
        ) ? 1 : 0;
        assert.equal(modules[r][c], want, `Finder/separator mismatch at (${r},${c})`);
      }
    }
  }

  // 2. Verify timing patterns at row 6 and col 6
  for (let i = 8; i < size - 8; i++) {
    const want = i % 2 === 0 ? 1 : 0;
    assert.equal(modules[6][i], want, `Horizontal timing mismatch at (6,${i})`);
    assert.equal(modules[i][6], want, `Vertical timing mismatch at (${i},6)`);
  }

  // 3. Verify alignment patterns (Versions 2–6)
  for (const rc of spec.align) {
    for (const cc of spec.align) {
      if ((rc <= 8 && cc <= 8) || (rc <= 8 && cc >= size - 9) || (rc >= size - 9 && cc <= 8)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const want = Math.max(Math.abs(dr), Math.abs(dc)) !== 1 ? 1 : 0;
          assert.equal(modules[rc + dr][cc + dc], want, `Alignment mismatch at (${rc + dr},${cc + dc})`);
        }
      }
    }
  }

  // 4. Verify dark module at (4*version + 9, 8)
  assert.equal(modules[4 * version + 9][8], 1, 'Dark module must be 1');

  // 5. Read BOTH 15-bit format strips and verify BCH(15,5) syndrome === 0
  const strip1Coords = [
    [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
    [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]
  ];
  let fmt1 = 0;
  for (let i = 0; i < 15; i++) fmt1 |= (modules[strip1Coords[i][0]][strip1Coords[i][1]] & 1) << i;

  let fmt2 = 0;
  for (let i = 0; i < 8; i++) fmt2 |= (modules[8][size - 1 - i] & 1) << i;
  for (let i = 8; i < 15; i++) fmt2 |= (modules[size - 15 + i][8] & 1) << i;

  assert.equal(fmt1, fmt2, 'Both format information strips must match identically');
  const unmaskedFmt = fmt1 ^ 0x5412;
  assert.equal(bchRemainder(unmaskedFmt), 0, 'Format string BCH(15,5) syndrome must be 0');
  const ecLevel = (unmaskedFmt >>> 13) & 0b11;
  const decodedMask = (unmaskedFmt >>> 10) & 0b111;
  assert.equal(ecLevel, 0b01, 'EC Level indicator must be L (01)');
  assert.equal(decodedMask, mask, 'Decoded mask from format strip must match qr.mask');

  // 6. Unmask matrix & read zig-zag bitstream back into codewords
  const isFn = buildFunctionMask(version);
  const bits = [];
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const c = col - offset;
        if (isFn[row][c]) continue;
        const raw = modules[row][c] & 1;
        const unmasked = maskPredicate(decodedMask, row, c) ? (raw ^ 1) : raw;
        bits.push(unmasked);
      }
    }
    upward = !upward;
  }

  const expectedRemainderBits = version === 1 ? 0 : 7;
  assert.equal(bits.length, spec.total * 8 + expectedRemainderBits, 'Total capacity bits must match spec');
  for (let i = spec.total * 8; i < bits.length; i++) {
    assert.equal(bits[i], 0, 'Remainder bits must be 0 before masking');
  }

  const rawCodewords = new Uint8Array(spec.total);
  for (let i = 0; i < spec.total; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    rawCodewords[i] = b;
  }

  // 7. De-interleave blocks & verify Reed-Solomon syndromes === 0 for every block
  const blockDataLen = spec.data / spec.blocks;
  const dataBlocks = Array.from({ length: spec.blocks }, () => new Uint8Array(blockDataLen));
  const ecBlocks = Array.from({ length: spec.blocks }, () => new Uint8Array(spec.ecPerBlock));
  let idx = 0;
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) dataBlocks[b][i] = rawCodewords[idx++];
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) ecBlocks[b][i] = rawCodewords[idx++];
  }
  assert.equal(idx, spec.total);

  for (let b = 0; b < spec.blocks; b++) {
    const codeword = new Uint8Array(blockDataLen + spec.ecPerBlock);
    codeword.set(dataBlocks[b], 0);
    codeword.set(ecBlocks[b], blockDataLen);
    for (let rootIdx = 0; rootIdx < spec.ecPerBlock; rootIdx++) {
      const syndrome = gfEvalPoly(codeword, GF_EXP[rootIdx]);
      assert.equal(syndrome, 0, `RS syndrome[${rootIdx}] non-zero in V${version} block ${b}`);
    }
  }

  // 8. Reassemble data bitstream and round-trip decode UTF-8 payload
  const allData = new Uint8Array(spec.data);
  for (let b = 0; b < spec.blocks; b++) allData.set(dataBlocks[b], b * blockDataLen);

  let bitPos = 0;
  const readBits = (count) => {
    let val = 0;
    for (let i = 0; i < count; i++) {
      val = (val << 1) | ((allData[bitPos >>> 3] >>> (7 - (bitPos & 7))) & 1);
      bitPos++;
    }
    return val;
  };

  const mode = readBits(4);
  assert.equal(mode, 0b0100, 'Mode indicator must be Byte mode (0100)');
  const charCount = readBits(8);
  const decodedBytes = new Uint8Array(charCount);
  for (let i = 0; i < charCount; i++) decodedBytes[i] = readBits(8);
  const decodedText = new TextDecoder().decode(decodedBytes);
  assert.equal(decodedText, expectedText, 'Round-trip decoded UTF-8 string must match input exactly');

  // Verify terminator bits (up to 4 zeros) + zero bit padding + alternating 0xEC/0x11 pad bytes
  const remBits = spec.data * 8 - bitPos;
  const termLen = Math.min(4, remBits);
  assert.equal(readBits(termLen), 0, 'Terminator bits must be zero');
  while (bitPos % 8 !== 0) assert.equal(readBits(1), 0, 'Byte-alignment pad bit must be zero');
  let padIdx = 0;
  while (bitPos < spec.data * 8) {
    const expectedPad = padIdx % 2 === 0 ? 0xec : 0x11;
    assert.equal(readBits(8), expectedPad, 'Pad codeword must alternate 0xEC / 0x11');
    padIdx++;
  }
}

function verifySVG(text, expectedSize = 196) {
  const qr = StagebookQR.encode(text);
  const svg = StagebookQR.toSVG(text, expectedSize);
  const dim = qr.size + 8;

  assert.match(svg, /^<svg\b[^>]*><rect\b[^>]*\/><path\b[^>]*\/><\/svg>$/);
  assert.ok(svg.includes(`viewBox="0 0 ${dim} ${dim}"`), 'SVG viewBox must include 4-module quiet zone');
  assert.ok(svg.includes(`width="${expectedSize}"`), 'SVG width must match requested size');
  assert.ok(svg.includes(`height="${expectedSize}"`), 'SVG height must match requested size');
  assert.ok(svg.includes('role="img"'), 'SVG must declare role="img"');
  assert.ok(svg.includes('aria-label="QR code"'), 'SVG must declare aria-label="QR code"');
  assert.ok(svg.includes('fill="#fff"'), 'SVG must render white background quiet zone');
  assert.ok(svg.includes('fill="#111"'), 'SVG must render dark #111 path');

  // Rasterize <path d="..."> back into bitmap and verify exact pixel match + clean 4-module quiet zone
  const match = svg.match(/<path\b[^>]*\bd="([^"]*)"/);
  assert.ok(match, 'SVG must contain path data');
  const grid = Array.from({ length: dim }, () => new Uint8Array(dim));
  const cmdRe = /M(\d+) (\d+)h(\d+)v1h-\3z/g;
  let m;
  let count = 0;
  while ((m = cmdRe.exec(match[1])) !== null) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    const w = Number(m[3]);
    count++;
    for (let dx = 0; dx < w; dx++) {
      assert.equal(grid[y][x + dx], 0, 'SVG path runs must not overlap');
      grid[y][x + dx] = 1;
    }
  }
  assert.ok(count > 0, 'SVG path must draw dark modules');

  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      const inQuiet = r < 4 || c < 4 || r >= dim - 4 || c >= dim - 4;
      const expected = inQuiet ? 0 : qr.modules[r - 4][c - 4];
      assert.equal(grid[r][c], expected, `SVG raster mismatch at (${r},${c})`);
    }
  }
}

// Test vectors spanning Versions 1 through 6 (including boundaries, real LAN URLs, and multi-byte UTF-8)
const cases = [
  ['', 1],
  ['HI', 1],
  ['http://10.0.0.1', 1],
  ['A'.repeat(17), 1],
  ['A'.repeat(18), 2],
  ['http://192.168.1.5:8080/?r=1', 2],
  ['B'.repeat(32), 2],
  ['B'.repeat(33), 3],
  ['http://192.168.1.24:47821/?room=4829', 3],
  ['http://192.168.100.24:47821/?room=4829', 3],
  ['C'.repeat(53), 3],
  ['C'.repeat(54), 4],
  ['http://192.168.100.24:47821/?room=4829&show=hamilton-act1', 4],
  ['http://192.168.1.24:47821/?room=4829&show=排练厅走台', 4],
  ['D'.repeat(78), 4],
  ['D'.repeat(79), 5],
  ['http://192.168.100.24:47821/?room=4829&token=stagebook&mode=rehearse&track=opening-number', 5],
  ['E'.repeat(106), 5],
  ['E'.repeat(107), 6],
  ['http://192.168.100.24:47821/?room=4829&production=stagebook-rehearsal-hall&session=dress-rehearsal-2026&role=ensemble-01', 6],
  ['F'.repeat(134), 6]
];

for (const [text, expectedVersion] of cases) {
  const qr = StagebookQR.encode(text);
  verifyAndDecode(qr, text, expectedVersion);
}

// Verify SVG rendering on representative URLs (including default size and custom size)
verifySVG('http://192.168.1.24:47821/?room=4829', 196);
verifySVG('http://192.168.100.24:47821/?room=4829&production=stagebook-rehearsal-hall&session=dress-rehearsal-2026&role=ensemble-01', 240);
assert.ok(StagebookQR.toSVG('http://192.168.1.24:47821/?room=4829').includes('width="196"'), 'Default SVG size is 196');

// Verify >134 UTF-8 bytes throws cleanly
assert.throws(() => StagebookQR.encode('X'.repeat(135)), /134 UTF-8 bytes/);
assert.throws(() => StagebookQR.encode('排'.repeat(45)), /134 UTF-8 bytes/); // 45 * 3 = 135 UTF-8 bytes

console.log(`PASS: verified ${cases.length} QR codes across Versions 1–6 (finder, timing, alignment, dark module, BCH format strips, unmasking, de-interleaving, GF(256) RS syndromes=0, UTF-8 round-trip, and SVG rasterization)`);
