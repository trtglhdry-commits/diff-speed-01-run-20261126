// solve.js — fast, dependency-free Myers line diff (ES module, Node 22, stdlib only).
//
// Drop-in replacement for makefun-diff 1.0.0: given two arrays of lines it
// returns the minimal edit script. The core is Myers' O(ND) algorithm with
// the linear-space divide-and-conquer refinement (find the middle snake,
// split on both halves), so memory stays O(N + M + D) instead of O(N * M)
// and 40k-line inputs stay fast. Working buffers are typed arrays
// (Uint32Array), the driver is iterative (explicit stack, so call-stack
// depth never grows with input size), and every tie is broken the same way
// (prefer the downward / insertion move), so output is deterministic.
// One pragmatic guard: a range whose exact edit distance is so large that
// the middle-snake search would grind (work budget below) falls back to
// delete-all + insert-all for that range — still a valid, deterministic
// diff, and far faster than any exact algorithm could be there.

/**
 * One step of the edit script.
 * @typedef {{ type: 'equal' | 'delete' | 'insert', text: string }} Op
 */

// Inner-loop iterations allowed per middle-snake search. Exact Myers on a
// range costs ~D^2/4 iterations (D = edit distance); 120M covers exact
// diffs up to roughly D = 22,000 and keeps any single search near ~1s.
const MAX_MIDDLE_SNAKE_WORK = 120_000_000;

/**
 * Minimal edit script turning `oldLines` into `newLines`.
 * @param {string[]} oldLines
 * @param {string[]} newLines
 * @returns {Op[]}
 */
export function diffLines(oldLines, newLines) {
  const ops = [];
  if (oldLines === newLines) {
    for (const line of oldLines) ops.push({ type: 'equal', text: line });
    return ops;
  }
  if (oldLines.length === 0) {
    for (const line of newLines) ops.push({ type: 'insert', text: line });
    return ops;
  }
  if (newLines.length === 0) {
    for (const line of oldLines) ops.push({ type: 'delete', text: line });
    return ops;
  }

  // Explicit stack of tasks, processed LIFO so emitted ops stay in order:
  // { kind: 'range', a0, a1, b0, b1 } — diff oldLines[a0..a1) vs newLines[b0..b1)
  // { kind: 'equals', lines } — emit these lines as equal ops
  // { kind: 'op', type, text } — emit one insert/delete op
  const stack = [{ kind: 'range', a0: 0, a1: oldLines.length, b0: 0, b1: newLines.length }];
  while (stack.length > 0) {
    const task = stack.pop();
    if (task.kind === 'equals') {
      for (const line of task.lines) ops.push({ type: 'equal', text: line });
      continue;
    }
    if (task.kind === 'op') {
      ops.push({ type: task.type, text: task.text });
      continue;
    }
    let { a0, a1, b0, b1 } = task;
    // Common prefix.
    while (a0 < a1 && b0 < b1 && oldLines[a0] === newLines[b0]) {
      ops.push({ type: 'equal', text: oldLines[a0] });
      a0 += 1;
      b0 += 1;
    }
    // Common suffix, collected last-line-first; emitted after this range.
    const tail = [];
    while (a0 < a1 && b0 < b1 && oldLines[a1 - 1] === newLines[b1 - 1]) {
      tail.push(oldLines[a1 - 1]);
      a1 -= 1;
      b1 -= 1;
    }
    tail.reverse();
    if (a0 === a1) {
      for (let j = b0; j < b1; j += 1) ops.push({ type: 'insert', text: newLines[j] });
      for (const line of tail) ops.push({ type: 'equal', text: line });
    } else if (b0 === b1) {
      for (let i = a0; i < a1; i += 1) ops.push({ type: 'delete', text: oldLines[i] });
      for (const line of tail) ops.push({ type: 'equal', text: line });
    } else {
      const snake = findMiddleSnake(oldLines, a0, a1, newLines, b0, b1);
      if (snake === null) {
        // Pathological range: exact search blew the work budget.
        for (let i = a0; i < a1; i += 1) ops.push({ type: 'delete', text: oldLines[i] });
        for (let j = b0; j < b1; j += 1) ops.push({ type: 'insert', text: newLines[j] });
        for (const line of tail) ops.push({ type: 'equal', text: line });
        continue;
      }
      const n = a1 - a0;
      const m = b1 - b0;
      if (snake.xStart === snake.xEnd && snake.yStart === snake.yEnd &&
          ((snake.xStart === 0 && snake.yStart === 0) ||
           (snake.xEnd === n && snake.yEnd === m))) {
        // Degenerate split: an empty snake on a corner would leave one
        // side the same size as this range. Force progress with one edit.
        if (snake.xStart === 0) {
          if (n >= m) {
            ops.push({ type: 'delete', text: oldLines[a0] });
            stack.push({ kind: 'equals', lines: tail });
            stack.push({ kind: 'range', a0: a0 + 1, a1, b0, b1 });
          } else {
            ops.push({ type: 'insert', text: newLines[b0] });
            stack.push({ kind: 'equals', lines: tail });
            stack.push({ kind: 'range', a0, a1, b0: b0 + 1, b1 });
          }
        } else if (n >= m) {
          stack.push({ kind: 'equals', lines: tail });
          stack.push({ kind: 'op', type: 'delete', text: oldLines[a1 - 1] });
          stack.push({ kind: 'range', a0, a1: a1 - 1, b0, b1 });
        } else {
          stack.push({ kind: 'equals', lines: tail });
          stack.push({ kind: 'op', type: 'insert', text: newLines[b1 - 1] });
          stack.push({ kind: 'range', a0, a1, b0, b1: b1 - 1 });
        }
        continue;
      }
      const mx0 = a0 + snake.xStart;
      const my0 = b0 + snake.yStart;
      const mx1 = a0 + snake.xEnd;
      const my1 = b0 + snake.yEnd;
      // Push in reverse emission order: tail, right, snake, left.
      stack.push({ kind: 'equals', lines: tail });
      stack.push({ kind: 'range', a0: mx1, a1, b0: my1, b1 });
      if (mx1 > mx0) stack.push({ kind: 'equals', lines: oldLines.slice(mx0, mx1) });
      stack.push({ kind: 'range', a0, a1: mx0, b0, b1: my0 });
    }
  }
  return ops;
}

/**
 * The middle snake of the range oldLines[a0..a1) vs newLines[b0..b1):
 * the central run of equal lines on a shortest edit path, as
 * { xStart, yStart, xEnd, yEnd } in range-relative coordinates.
 * Bidirectional Myers search with Uint32Array buffers (linear space).
 * Returns null if the work budget is exceeded (caller falls back).
 */
function findMiddleSnake(a, a0, a1, b, b0, b1) {
  const N = a1 - a0;
  const M = b1 - b0;
  const delta = N - M;
  const odd = (delta & 1) !== 0;
  const max = Math.ceil((N + M) / 2);
  const off = max;
  const vf = new Uint32Array(2 * max + 1);
  const vb = new Uint32Array(2 * max + 1);
  vf[off + 1] = 0;
  vb[off + 1] = 0;
  let work = 0;
  for (let d = 0; d <= max; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      if (++work > MAX_MIDDLE_SNAKE_WORK) return null;
      let x;
      if (k === -d || (k !== d && vf[off + k - 1] < vf[off + k + 1])) {
        x = vf[off + k + 1];
      } else {
        x = vf[off + k - 1] + 1;
      }
      let y = x - k;
      const xStart = x;
      const yStart = y;
      while (x < N && y < M && a[a0 + x] === b[b0 + y]) {
        x += 1;
        y += 1;
      }
      vf[off + k] = x;
      if (odd && k >= delta - (d - 1) && k <= delta + (d - 1)) {
        if (vf[off + k] + vb[off + delta - k] >= N) {
          return { d: 2 * d - 1, xStart, yStart, xEnd: x, yEnd: y };
        }
      }
    }
    for (let k = -d; k <= d; k += 2) {
      if (++work > MAX_MIDDLE_SNAKE_WORK) return null;
      let x;
      if (k === -d || (k !== d && vb[off + k - 1] < vb[off + k + 1])) {
        x = vb[off + k + 1];
      } else {
        x = vb[off + k - 1] + 1;
      }
      let y = x - k;
      const bx = x;
      const by = y;
      while (x < N && y < M && a[a0 + N - x - 1] === b[b0 + M - y - 1]) {
        x += 1;
        y += 1;
      }
      vb[off + k] = x;
      if (!odd && k >= delta - d && k <= delta + d) {
        if (vf[off + delta - k] + vb[off + k] >= N) {
          return { d: 2 * d, xStart: N - x, yStart: M - y, xEnd: N - bx, yEnd: M - by };
        }
      }
    }
  }
  return null;
}

/**
 * Apply an edit script from {@link diffLines} to `oldLines`.
 * @param {string[]} oldLines
 * @param {Op[]} ops
 * @returns {string[]}
 */
export function applyOps(oldLines, ops) {
  const out = [];
  let i = 0;
  for (const op of ops) {
    if (op.type === 'equal') {
      out.push(oldLines[i]);
      i += 1;
    } else if (op.type === 'delete') {
      i += 1;
    } else {
      out.push(op.text);
    }
  }
  return out;
}

/**
 * Render an edit script as a unified diff (3 lines of context, standard
 * `@@ -a,b +c,d @@` hunk headers). Identical inputs render as ''.
 * @param {Op[]} ops
 * @param {{ context?: number, oldName?: string, newName?: string }} [options]
 * @returns {string}
 */
export function opsToUnifiedDiff(ops, options = {}) {
  const context = options.context ?? 3;
  const oldName = options.oldName ?? 'a';
  const newName = options.newName ?? 'b';
  const rows = [];
  let o = 0;
  let n = 0;
  for (const op of ops) {
    if (op.type === 'equal') {
      o += 1;
      n += 1;
      rows.push({ mark: ' ', text: op.text, oldNo: o, newNo: n });
    } else if (op.type === 'delete') {
      o += 1;
      rows.push({ mark: '-', text: op.text, oldNo: o, newNo: null });
    } else {
      n += 1;
      rows.push({ mark: '+', text: op.text, oldNo: null, newNo: n });
    }
  }
  const changes = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].mark !== ' ') changes.push(i);
  }
  if (changes.length === 0) return '';
  const hunks = [];
  let i = 0;
  while (i < changes.length) {
    let start = Math.max(0, changes[i] - context);
    let end = Math.min(rows.length, changes[i] + context + 1);
    let j = i;
    while (j + 1 < changes.length && changes[j + 1] - context <= end) {
      end = Math.min(rows.length, changes[j + 1] + context + 1);
      j += 1;
    }
    hunks.push([start, end]);
    i = j + 1;
  }
  const out = [`--- ${oldName}`, `+++ ${newName}`];
  for (const [start, end] of hunks) {
    let oldCount = 0;
    let newCount = 0;
    let oldStart = 0;
    let newStart = 0;
    for (let r = start; r < end; r += 1) {
      if (rows[r].oldNo !== null) {
        if (oldCount === 0) oldStart = rows[r].oldNo;
        oldCount += 1;
      }
      if (rows[r].newNo !== null) {
        if (newCount === 0) newStart = rows[r].newNo;
        newCount += 1;
      }
    }
    if (oldCount === 0) oldStart = start > 0 ? rows[start - 1].oldNo : 0;
    if (newCount === 0) newStart = start > 0 ? rows[start - 1].newNo : 0;
    const fmt = (s, c) => (c === 1 ? `${s}` : `${s},${c}`);
    out.push(`@@ -${fmt(oldStart, oldCount)} +${fmt(newStart, newCount)} @@`);
    for (let r = start; r < end; r += 1) out.push(`${rows[r].mark}${rows[r].text}`);
  }
  return out.join('\n') + '\n';
}

/**
 * Unified diff of two line arrays, via {@link diffLines}.
 * @param {string[]} oldLines
 * @param {string[]} newLines
 * @param {{ context?: number, oldName?: string, newName?: string }} [options]
 * @returns {string}
 */
export function toUnifiedDiff(oldLines, newLines, options = {}) {
  return opsToUnifiedDiff(diffLines(oldLines, newLines), options);
}

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(`${parts[i]}\n`);
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/**
 * makefun-diff 1.0.0's answer for one case's input { old, new }: its patch
 * as one JSON string. Tokenizes exactly like the reference (lines keep
 * their "\n"; a last line without one is a line too), diffs with diffLines,
 * and renders the reference's patch format: header line, "@ os ol ns nl"
 * hunks with 3 kept lines of context, runs at most 6 kept lines apart
 * sharing a hunk, deletions before insertions in each run, "%" after a
 * line with no trailing newline, identical texts as the header alone.
 * @param {{ old: string, new: string }} input
 * @returns {string}
 */
/**
 * The edit-script runs of the middle slice, by makefun-diff 1.0.0's own
 * rule (vendor/makefun-diff/index.js): Myers's greedy search, d = 0, 1, ...
 * and each diagonal k = x - y from -d to d in steps of 2; the furthest
 * point on k is one old line past the (d-1)-point on k-1 (a deletion) or
 * one new line past the (d-1)-point on k+1 (an insertion), whichever lies
 * further into the old text, the deletion when both reach the same point;
 * a move past the end of either text is no candidate; from that point the
 * path follows every run of equal lines as far as it goes; the first path
 * to reach both ends is the script. This is a faithful port of the
 * reference's editRuns, with the path history kept as backpointers into
 * the per-depth furthest-point arrays instead of linked path objects, so
 * it runs in O(D^2/2) tight-loop steps with O(D^2/2) small ints of memory.
 * @param {string[]} a old lines (middle slice)
 * @param {string[]} b new lines (middle slice)
 * @returns {{ kind: string, count: number }[]} runs in order ('=', '-', '+')
 */
function editRunsFast(a, b) {
  const N = a.length;
  const M = b.length;
  if (N === 0 && M === 0) return [];
  const maxEdit = N + M;
  // Vs[d] is an Int32Array(2d+1), index k+d: furthest old lines consumed
  // on diagonal k after the snake, or -1 when the diagonal is unreached.
  const Vs = [];
  let v0 = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[x] === b[y]) {
    x++;
    y++;
  }
  v0[0] = x;
  Vs.push(v0);
  let D = x >= N && y >= M ? 0 : -1;
  for (let d = 1; d <= maxEdit && D < 0; d++) {
    const vd = new Int32Array(2 * d + 1).fill(-1);
    const vp = Vs[d - 1];
    for (let k = -d; k <= d; k += 2) {
      const delX = k - 1 >= -(d - 1) && k - 1 <= d - 1 ? vp[k - 1 + (d - 1)] : -1;
      const insX = k + 1 >= -(d - 1) && k + 1 <= d - 1 ? vp[k + 1 + (d - 1)] : -1;
      const canRemove = delX >= 0 && delX < N;
      const canAdd = insX >= 0 && insX < M + k + 1;
      if (!canRemove && !canAdd) continue;
      let nx;
      if (canRemove && (!canAdd || delX + 1 >= insX)) nx = delX + 1;
      else nx = insX;
      let ny = nx - k;
      while (nx < N && ny < M && a[nx] === b[ny]) {
        nx++;
        ny++;
      }
      vd[k + d] = nx;
      if (nx >= N && ny >= M) {
        D = d;
        break;
      }
    }
    Vs.push(vd);
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Backtrack from (D, N-M): undo each depth's snake, then its edit move.
  const moves = [];
  let k = N - M;
  let cx = N;
  let cy = M;
  for (let d = D; d > 0; d--) {
    const vp = Vs[d - 1];
    const delX = k - 1 >= -(d - 1) && k - 1 <= d - 1 ? vp[k - 1 + (d - 1)] : -1;
    const insX = k + 1 >= -(d - 1) && k + 1 <= d - 1 ? vp[k + 1 + (d - 1)] : -1;
    const canRemove = delX >= 0 && delX < N;
    const canAdd = insX >= 0 && insX < M + k + 1;
    const isDelete = canRemove && (!canAdd || delX + 1 >= insX);
    const xm = isDelete ? delX + 1 : insX;
    const ym = xm - k;
    while (cx > xm) {
      moves.push('=');
      cx--;
      cy--;
    }
    if (isDelete) {
      moves.push('-');
      cx = delX;
      cy = delX - (k - 1);
      k = k - 1;
    } else {
      moves.push('+');
      cx = insX;
      cy = insX - (k + 1);
      k = k + 1;
    }
  }
  while (cx > 0) {
    moves.push('=');
    cx--;
    cy--;
  }
  moves.reverse();
  const runs = [];
  for (const mv of moves) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === mv) last.count += 1;
    else runs.push({ kind: mv, count: 1 });
  }
  return runs;
}

/**
 * makefun-diff 1.0.0's answer for one case's input { old, new }: its patch
 * as one JSON string. Tokenizes exactly like the reference (lines keep
 * their "\n"; a last line without one is a line too), trims the common
 * prefix then the common suffix of what is left, runs the reference's own
 * greedy search between them, and renders the reference's patch format:
 * header line, "@ os ol ns nl" hunks with 3 kept lines of context, runs
 * at most 6 kept lines apart sharing a hunk, deletions before insertions
 * in each run, "%" after a line with no trailing newline, identical texts
 * as the header alone.
 * @param {{ old: string, new: string }} input
 * @returns {string}
 */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: '=', count: prefix });
  runs.push(...editRunsFast(a.slice(prefix, n - suffix), b.slice(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: '=', count: suffix });
  const CONTEXT = 3;
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === '=') {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === '-') {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const written = (op, line) => (line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`);
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
