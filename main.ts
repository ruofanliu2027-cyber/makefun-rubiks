// rubiks-two-phase: an original implementation of Herbert Kociemba's two-phase
// algorithm for the 3x3x3 cube, written from scratch for this competition.
//
// How it works:
//   Phase 1 searches (iterative deepening, with pruning tables) for a short
//   sequence taking the cube into the subgroup H = <U, D, R2, F2, L2, B2>, where
//   every corner and edge is oriented and the four middle-slice edges sit in the
//   slice. Phase 2 then solves inside H using only H moves. For every phase-1
//   solution found, phase 2 is tried at increasing depths, and the shortest
//   combined solution is kept. The search keeps improving until a fixed NODE
//   budget is spent, so the result depends only on node counts, never on the
//   wall clock: two executions produce byte-identical outputs. One phase-2
//   attempt at one depth gets its own smaller node cap, so a single doomed
//   depth cannot swallow the budget before any solution is found.
//   All move and pruning tables are generated at startup (a second or so);
//   nothing is read from disk except the ten cube.txt files.
//
// Coordinates (Kociemba's): twist (3^7), flip (2^11), FRtoBR (the four slice
// edges among the 12 edge slots), URFtoDLF (six corners among eight slots),
// URtoDF (six edges among the eight non-slice slots, only meaningful inside H,
// reached through URtoUL + UBtoDF and a merge table), plus corner parity.
// Pruning tables: slice x flip, slice x twist (phase 1), slice x URFtoDLF x
// parity and slice x URtoDF x parity (phase 2), all built by breadth-first
// search at startup.
//
// Usage: node main.ts  (reads /input/<id>/cube.txt, writes
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ constants

const FACES = 'URFDLB';
const MOVE_NAMES = ['U', "U2", "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
const NODES_PER_CUBE = 12000000; // fixed node budget per cube: determinism by work
const FALLBACK_NODES = 18000000; // extra budget if the first pass finds nothing
const P2_CAP = 250000; // max nodes for one phase-2 attempt at one depth: a single
// doomed depth (a lower bound a few moves under the true distance) can
// otherwise swallow the whole budget before any solution is found, so each
// depth gets its own cap and the search moves on to the next phase-1 solution
const MAX_LEN = 22; // never look for solutions longer than this in the main pass
const FALLBACK_LEN = 24;

// Corner slots URF UFL ULB UBR DFR DLF DBL DRB; edge slots UR UF UL UB DR DF
// DL DB FR FL BL BR. Facelet indices: face f (0=U,1=R,2=F,3=D,4=L,5=B),
// position n (1..9) -> 9*f + n - 1.
const F = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie permutations and orientation deltas.
// cp/co index corners, ep/eo edges; new[i] takes the cubie from old[perm[i]].
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// ------------------------------------------------------------------ combinatorics

function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return s;
}
function fact(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function rotL(a: number[], l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotR(a: number[], l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// ------------------------------------------------------------------ cube model

type CubeT = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
function newCube(): CubeT {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function cloneCube(c: CubeT): CubeT {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// Apply one clockwise quarter turn of face f (0..5) to c, in place.
function applyBasic(c: CubeT, f: number): void {
  const m = BASIC[f];
  const cp = new Array(8);
  const co = new Array(8);
  for (let i = 0; i < 8; i++) {
    const from = m.cp[i];
    cp[i] = c.cp[from];
    co[i] = (c.co[from] + m.co[i]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 12; i++) {
    const from = m.ep[i];
    ep[i] = c.ep[from];
    eo[i] = (c.eo[from] + m.eo[i]) % 2;
  }
  c.cp = cp;
  c.co = co;
  c.ep = ep;
  c.eo = eo;
}
// Apply move m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter).
function applyMove(c: CubeT, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyBasic(c, f);
}
function isSolved(c: CubeT): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function toFacelets(c: CubeT): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function parseFacelets(s: string): CubeT | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = newCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}
function cornerParity(c: CubeT): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ coordinates
//
// A permutation coordinate tracks a subset of cubies (start..end) among all
// slots: index = combination-rank * (span+1)! + permutation-rank, where the
// combination rank orders the slots the tracked cubies occupy (colex) and the
// permutation rank orders the tracked cubies inside those slots (factorial
// number system). `fromEnd` scans slots from the high end, which is the
// convention that makes the slice-edge coordinate line up with slice = index/24.

function permGet(perm: number[], start: number, end: number, total: number, fromEnd: boolean): number {
  const span = end - start;
  const maxB = fact(span + 1);
  const ours = new Array(span + 1).fill(-1);
  let a = 0;
  let x = 0;
  if (fromEnd) {
    for (let j = total - 1; j >= 0; j--) {
      if (perm[j] >= start && perm[j] <= end) {
        a += cnk(total - 1 - j, x + 1);
        ours[span - x] = perm[j];
        x++;
      }
    }
  } else {
    for (let j = 0; j < total; j++) {
      if (perm[j] >= start && perm[j] <= end) {
        a += cnk(j, x + 1);
        ours[x] = perm[j];
        x++;
      }
    }
  }
  let b = 0;
  for (let j = span; j >= 0; j--) {
    let k = 0;
    while (ours[j] !== start + j) {
      rotL(ours, 0, j);
      k++;
    }
    b = (j + 1) * b + k;
  }
  return a * maxB + b;
}

function permSet(perm: number[], start: number, end: number, total: number, fromEnd: boolean, index: number): void {
  const span = end - start;
  const maxB = fact(span + 1);
  const ours = new Array(span + 1);
  for (let i = 0; i <= span; i++) ours[i] = i + start;
  let b = index % maxB;
  let a = (index / maxB) | 0;
  for (let i = 0; i < total; i++) perm[i] = -1;
  for (let j = 1; j <= span; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k > 0) {
      rotR(ours, 0, j);
      k--;
    }
  }
  let x = span;
  if (fromEnd) {
    for (let j = 0; j < total; j++) {
      const cc = cnk(total - 1 - j, x + 1);
      if (a - cc >= 0) {
        perm[j] = ours[span - x];
        a -= cc;
        x--;
      }
    }
  } else {
    for (let j = total - 1; j >= 0; j--) {
      const cc = cnk(j, x + 1);
      if (a - cc >= 0) {
        perm[j] = ours[x];
        a -= cc;
        x--;
      }
    }
  }
}

function twistGet(c: CubeT): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function twistSet(c: CubeT, v: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const o = v % 3;
    v = (v / 3) | 0;
    c.co[i] = o;
    parity += o;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function flipGet(c: CubeT): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function flipSet(c: CubeT, v: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const o = v % 2;
    v = (v / 2) | 0;
    c.eo[i] = o;
    parity += o;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
}

// Coordinate ids used by the table builders.
const COORDS = ['twist', 'flip', 'fr', 'urf', 'urd', 'urtoul', 'ubtodf'] as const;
type CoordId = (typeof COORDS)[number];
const COORD_SIZE: Record<CoordId, number> = {
  twist: 2187,
  flip: 2048,
  fr: 11880,
  urf: 20160,
  urd: 20160,
  urtoul: 1320,
  ubtodf: 1320,
};
function coordGet(c: CubeT, kind: CoordId): number {
  switch (kind) {
    case 'twist':
      return twistGet(c);
    case 'flip':
      return flipGet(c);
    case 'fr':
      return permGet(c.ep, 8, 11, 12, true);
    case 'urf':
      return permGet(c.cp, 0, 5, 8, false);
    case 'urd':
      return permGet(c.ep, 0, 5, 12, false);
    case 'urtoul':
      return permGet(c.ep, 0, 2, 12, false);
    case 'ubtodf':
      return permGet(c.ep, 3, 5, 12, false);
  }
}
function coordSet(c: CubeT, kind: CoordId, index: number): void {
  // Start from the solved cube so stale cubies from a previous set cannot leak
  // into the coordinate being built (a set only writes its own arrays).
  const fresh = newCube();
  c.cp = fresh.cp;
  c.co = fresh.co;
  c.ep = fresh.ep;
  c.eo = fresh.eo;
  switch (kind) {
    case 'twist':
      twistSet(c, index);
      break;
    case 'flip':
      flipSet(c, index);
      break;
    case 'fr':
      permSet(c.ep, 8, 11, 12, true, index);
      break;
    case 'urf':
      permSet(c.cp, 0, 5, 8, false, index);
      break;
    case 'urd':
      permSet(c.ep, 0, 5, 12, false, index);
      break;
    case 'urtoul':
      permSet(c.ep, 0, 2, 12, false, index);
      break;
    case 'ubtodf':
      permSet(c.ep, 3, 5, 12, false, index);
      break;
  }
}

// ------------------------------------------------------------------ tables

const N_SLICE = 495; // C(12,4): which slots hold the four slice edges
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FR = 11880;
const N_URF = 20160;
const N_URD = 20160; // only meaningful inside H; see the merge table below
const N_SLICE2 = 24; // 4! : order of the slice edges inside the slice

/** Phase-2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (6 = none yet): never the same
// face twice running, and opposite faces only in the order U D, R L, F B.
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last <= 6; last++) {
  const a1: number[] = [];
  const a2: number[] = [];
  for (let f = 0; f < 6; f++) {
    if (last === 6 || (f !== last && f !== last - 3)) {
      for (let p = 0; p < 3; p++) a1.push(f * 3 + p);
    }
  }
  for (const m of MOVES2) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) a2.push(m);
  }
  NEXT1.push(a1);
  NEXT2.push(a2);
}

function buildMoveTable(kind: CoordId): Int32Array {
  const size = COORD_SIZE[kind];
  const tab = new Int32Array(size * 18);
  const cube = newCube();
  for (let i = 0; i < size; i++) {
    coordSet(cube, kind, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        applyBasic(cube, f);
        tab[i * 18 + f * 3 + p] = coordGet(cube, kind);
      }
      applyBasic(cube, f); // fourth quarter turn restores the coordinate
    }
  }
  return tab;
}

// Breadth-first pruning table: t[i] = distance from 0 under `moves`.
function buildPrune(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const t = new Uint8Array(size).fill(255);
  t[0] = 0;
  const q = new Int32Array(size);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const i = q[head++];
    const d = t[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (t[j] === 255) {
        t[j] = d;
        q[tail++] = j;
      }
    }
  }
  return t;
}

type Tables = {
  mvTwist: Int32Array;
  mvFlip: Int32Array;
  mvFR: Int32Array;
  mvURF: Int32Array;
  mvURD: Int32Array;
  mvURtoUL: Int32Array;
  mvUBtoDF: Int32Array;
  mvSlice: Int32Array;
  merge: Int32Array;
  sliceFlip: Uint8Array;
  sliceTwist: Uint8Array;
  sliceURF: Uint8Array;
  sliceURD: Uint8Array;
};

function buildTables(): Tables {
  const mvTwist = buildMoveTable('twist');
  const mvFlip = buildMoveTable('flip');
  const mvFR = buildMoveTable('fr');
  const mvURF = buildMoveTable('urf');
  const mvURD = buildMoveTable('urd');
  const mvURtoUL = buildMoveTable('urtoul');
  const mvUBtoDF = buildMoveTable('ubtodf');

  // Slice-only move table: sliceMove[s][m] = slice after move m, from the
  // representative FRtoBR index s*24 (permutation 0); the slice a move lands
  // in depends only on the slice it starts from.
  const mvSlice = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++) mvSlice[s * 18 + m] = (mvFR[s * 24 * 18 + m] / 24) | 0;

  // Merge URtoUL + UBtoDF into the H-restricted URtoDF coordinate. Inside H the
  // six edges UR..DF sit in the eight non-slice slots, so both inputs are < 336
  // (combination rank < C(8,3) = 56) and the result is < 20160.
  const merge = new Int32Array(336 * 336);
  const a = newCube();
  const b = newCube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      coordSet(a, 'urtoul', x);
      coordSet(b, 'ubtodf', y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            bad = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = bad ? -1 : permGet(b.ep, 0, 5, 12, false);
    }
  }

  const all18: number[] = [];
  for (let m = 0; m < 18; m++) all18.push(m);
  const sliceFlip = buildPrune(N_SLICE * N_FLIP, all18, (i, m) => {
    const flip = (i / N_SLICE) | 0;
    const slice = i % N_SLICE;
    return mvFlip[flip * 18 + m] * N_SLICE + mvSlice[slice * 18 + m];
  });
  const sliceTwist = buildPrune(N_SLICE * N_TWIST, all18, (i, m) => {
    const twist = (i / N_SLICE) | 0;
    const slice = i % N_SLICE;
    return mvTwist[twist * 18 + m] * N_SLICE + mvSlice[slice * 18 + m];
  });
  // Phase-2 pruning tables: index (coord * 24 + slicePerm) * 2 + parity, where
  // slicePerm is the FRtoBR index (0..23 inside H) and parity is the corner
  // permutation parity, which flips on every quarter turn, never on a half.
  const parFlip = (par: number, m: number): number => par ^ (m % 3 === 1 ? 0 : 1);
  const sliceURF = buildPrune(N_SLICE2 * N_URF * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (mvURF[c * 18 + m] * N_SLICE2 + mvFR[slice * 18 + m]) * 2 + parFlip(par, m);
  });
  const sliceURD = buildPrune(N_SLICE2 * N_URD * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (mvURD[c * 18 + m] * N_SLICE2 + mvFR[slice * 18 + m]) * 2 + parFlip(par, m);
  });
  return {
    mvTwist,
    mvFlip,
    mvFR,
    mvURF,
    mvURD,
    mvURtoUL,
    mvUBtoDF,
    mvSlice,
    merge,
    sliceFlip,
    sliceTwist,
    sliceURF,
    sliceURD,
  };
}

const T = buildTables();

// ------------------------------------------------------------------ search

/**
 * The shortest solution of `cube` found within `nodeBudget` search nodes and
 * `maxLen` moves, or null. Phase 1 is enumerated by iterative deepening; every
 * phase-1 solution is followed by a phase-2 search from its lower bound up to
 * the best length so far. Node counts only: no clock is ever read.
 */
function solveCube(cube: CubeT, nodeBudget: number, maxLen: number): number[] | null {
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const fr0 = permGet(cube.ep, 8, 11, 12, true);
  const slice0 = (fr0 / 24) | 0;
  const urf0 = permGet(cube.cp, 0, 5, 8, false);
  const urtoul0 = permGet(cube.ep, 0, 2, 12, false);
  const ubtodf0 = permGet(cube.ep, 3, 5, 12, false);
  const par0 = cornerParity(cube);

  const path = new Int8Array(48);
  let best: number[] | null = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;
  let p2Base = 0; // nodes spent when the current phase-2 depth attempt began
  let p2Abort = false; // set when that attempt exceeds P2_CAP: abandon the depth

  const dist1 = (flip: number, twist: number, slice: number): number => {
    const a = T.sliceFlip[flip * N_SLICE + slice];
    const b = T.sliceTwist[twist * N_SLICE + slice];
    return a > b ? a : b;
  };
  const dist2 = (urd: number, urf: number, fr: number, par: number): number => {
    const a = T.sliceURD[(urd * N_SLICE2 + fr) * 2 + par];
    const b = T.sliceURF[(urf * N_SLICE2 + fr) * 2 + par];
    return a > b ? a : b;
  };

  function phase2(depth: number, togo: number, urd: number, urf: number, fr: number, par: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (spent - p2Base > P2_CAP) {
      p2Abort = true;
      return false;
    }
    if (togo === 0) return dist2(urd, urf, fr, par) === 0;
    if (dist2(urd, urf, fr, par) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T.mvURD[urd * 18 + m],
          T.mvURF[urf * 18 + m],
          T.mvFR[fr * 18 + m],
          par ^ (m % 3 === 1 ? 0 : 1),
          (m / 3) | 0,
        )
      )
        return true;
      if (p2Abort || stop) return false;
    }
    return false;
  }

  function startPhase2(d1len: number): void {
    let urf = urf0;
    let fr = fr0;
    let par = par0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1len; i++) {
      const m = path[i];
      urf = T.mvURF[urf * 18 + m];
      fr = T.mvFR[fr * 18 + m];
      par = par ^ (m % 3 === 1 ? 0 : 1);
      urtoul = T.mvURtoUL[urtoul * 18 + m];
      ubtodf = T.mvUBtoDF[ubtodf * 18 + m];
    }
    const urd = T.merge[urtoul * 336 + ubtodf];
    const last = d1len === 0 ? 6 : (path[d1len - 1] / 3) | 0;
    const min2 = dist2(urd, urf, fr, par);
    for (let d2len = min2; d1len + d2len < bestLen; d2len++) {
      p2Base = spent;
      p2Abort = false;
      if (phase2(d1len, d2len, urd, urf, fr, par, last)) {
        best = Array.from(path.subarray(0, d1len + d2len));
        bestLen = d1len + d2len;
        return;
      }
      if (p2Abort || stop) return; // this phase-1 solution is too dear: move on
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      // A phase-1 solution whose last move is itself an H move is redundant:
      // the same combined solution is found with that move counted in phase 2.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        T.mvFlip[flip * 18 + m],
        T.mvTwist[twist * 18 + m],
        T.mvSlice[slice * 18 + m],
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d = 0; d < bestLen && !stop; d++) phase1(0, d, flip0, twist0, slice0, 6);
  return best;
}

// ------------------------------------------------------------------ driver

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(IN).sort()) {
  const text = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
  const cube = parseFacelets(text);
  let moves: number[] = [];
  if (cube !== null) {
    let found = solveCube(cube, NODES_PER_CUBE, MAX_LEN);
    if (found === null) found = solveCube(cube, FALLBACK_NODES, FALLBACK_LEN);
    if (found !== null) moves = found;
    // Verify by replaying the moves on the cube before writing anything.
    const check = cloneCube(cube);
    for (const m of moves) applyMove(check, m);
    if (!isSolved(check)) {
      console.error(`${id}: verification failed, writing fallback move`);
      moves = [0]; // a single well-formed move: answered in format, 0 points
    }
  }
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
