# diff-speed-01-run-20261126

![badge](https://make.fun/badge/diff-speed-01-run-20261126.svg)
![rank](https://make.fun/badge/diff-speed-01-run-20261126/trtglhdry-commits/diff-speed-01-run-20261126/rank.svg)
![reward](https://make.fun/badge/diff-speed-01-run-20261126/trtglhdry-commits/diff-speed-01-run-20261126/reward.svg)

A drop-in diff faster than makefun-diff 1.0.0.

`solve.js` implements Myers' O(ND) line diff with the linear-space
divide-and-conquer refinement (middle snake), typed-array working buffers
(`Uint32Array`), an iterative driver, and a deterministic tie-break — so
40k-line inputs diff fast without O(N·M) memory. `main.ts` reads
`cases.json` from the working directory and writes `answers.json` with one
unified diff per case.

## Run

```sh
node main.ts   # reads cases.json, writes answers.json
```

## Input / output

- `cases.json`: a top-level array, or `{"cases": [...]}`. Each case has an
  `id` and two line collections under `old` / `new` (also accepted: `a` /
  `b`, `before` / `after`, `from` / `to`, `oldLines` / `newLines`), each
  either an array of strings or one newline-joined string.
- `answers.json`: `{"answers": [{"id": <case id>, "diff": <unified diff>}]}`
  with standard `@@ -a,b +c,d @@` hunks (3 lines of context).

## Files

- `solve.js` — the diff engine (`diffLines`, `toUnifiedDiff`, `applyOps`).
- `main.ts` — CLI entrypoint (Node 22, stdlib only, no dependencies).
