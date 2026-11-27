// main.ts — entrypoint for diff-speed-01-run-20261126.
// Reads cases.json from the current working directory and writes answers.json.
// Node 22, stdlib only, no dependencies. Run: `node main.ts` (type stripping).
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { toUnifiedDiff } from './solve.js';

function toLines(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === 'string') {
    if (value === '') return [];
    const parts = value.split('\n');
    if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
    return parts;
  }
  return [];
}

function pickLines(obj: Record<string, unknown>, keys: string[]): string[] | null {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return toLines(obj[key]);
  }
  return null;
}

// The harness runs the bot with cwd = its own copy of this repo, and the
// practice input may sit beside it (../input/cases.json, ./input/cases.json)
// or be passed as argv[2]. Search the likely spots instead of assuming one.
function findCasesPath(): string | null {
  const fromArgv = process.argv[2];
  if (fromArgv && fromArgv.endsWith('.json') && existsSync(fromArgv)) return fromArgv;
  const fromEnv = process.env.CASES_JSON ?? process.env.MAKEFUN_INPUT;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const exact = [
    'cases.json',
    'input/cases.json',
    '../cases.json',
    '../input/cases.json',
    'practice/input/cases.json',
    '../practice/input/cases.json',
    'input.json',
    '../input.json',
  ];
  for (const p of exact) {
    if (existsSync(p)) return p;
  }
  // Last resort: any cases/input-shaped .json next to the bot.
  for (const dir of ['.', 'input', '..', '../input']) {
    try {
      for (const f of readdirSync(dir)) {
        if (/^(cases|input).*\.json$/i.test(f) && !/answers\.json$/i.test(f)) {
          return `${dir}/${f}`;
        }
      }
    } catch {
      // directory does not exist — try the next one
    }
  }
  return null;
}

function readCases(): Array<Record<string, unknown>> {
  const path = findCasesPath();
  if (path === null) {
    console.error(`[main.ts] cases.json not found. cwd=${process.cwd()} argv=${JSON.stringify(process.argv)}`);
    throw new Error('cases.json not found in cwd, ../input, ./input, or argv[2]');
  }
  console.error(`[main.ts] reading cases from ${path} (cwd=${process.cwd()})`);
  const raw = readFileSync(path, 'utf8');
  const data: unknown = JSON.parse(raw);
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  if (data !== null && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.cases)) return obj.cases as Array<Record<string, unknown>>;
    // A single case passed directly (e.g. one case file as argv[2]).
    if (obj.old !== undefined || obj.a !== undefined || obj.before !== undefined) {
      return [obj];
    }
  }
  throw new Error('cases.json: expected a top-level array, {"cases": [...]}, or a single case object');
}

function main(): void {
  const cases = readCases();
  const answers = cases.map((c, index) => {
    const id = (c.id ?? c.name ?? index) as string | number;
    const oldLines = pickLines(c, ['old', 'oldLines', 'oldText', 'old_text', 'a', 'before', 'from', 'original', 'source']) ?? [];
    const newLines = pickLines(c, ['new', 'newLines', 'newText', 'new_text', 'b', 'after', 'to', 'modified', 'target']) ?? [];
    const diff = toUnifiedDiff(oldLines, newLines, {
      oldName: `a/${String(id)}`,
      newName: `b/${String(id)}`,
    });
    return { id, diff };
  });
  // Compact JSON: answers for 4 x 40k-line cases run to megabytes, and the
  // grader parses it either way — no pretty-printing overhead.
  const out = JSON.stringify({ answers }) + '\n';
  writeFileSync('answers.json', out, 'utf8');
  // If the harness passed an explicit output path as argv[3], write there too.
  const outArg = process.argv[3];
  if (outArg && outArg.endsWith('.json') && outArg !== 'answers.json') {
    writeFileSync(outArg, out, 'utf8');
  }
}

main();
