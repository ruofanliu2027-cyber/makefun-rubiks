[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ruofanliu2027-cyber/makefun-rubiks/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ruofanliu2027-cyber/makefun-rubiks/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# rubiks-two-phase

An original implementation of Herbert Kociemba's two-phase algorithm for the
3x3x3 cube, written from scratch for the make.fun competition
"Build the best Rubik's Cube solver" (`rubiks-cube-solver-01-run-20261206`).

## How it works

- **Phase 1** searches (iterative deepening, with pruning tables) for a short
  sequence taking the cube into the subgroup H = \<U, D, R2, F2, L2, B2\>,
  where every corner and edge is oriented and the four middle-slice edges sit
  in the slice. **Phase 2** then solves inside H using only H moves.
- For every phase-1 solution found, phase 2 is tried at increasing depths,
  and the shortest combined solution is kept. The search keeps improving
  until a fixed **node** budget is spent (12M nodes per cube, plus a per-depth
  phase-2 cap so one doomed depth cannot swallow the budget before any
  solution is found). The result depends only on node counts, never on the
  wall clock, so two executions produce byte-identical outputs.
- All move and pruning tables (twist, flip, slice edges, corner/edge
  permutation coordinates, corner parity) are generated at startup by
  breadth-first search; nothing is read from disk except the ten `cube.txt`
  files. Every solution is verified by replaying the moves on the cube
  before it is written.

## Usage

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` (54-letter facelet strings, Kociemba order) and
writes `/output/<id>/solution.txt` for `i001`..`i010`.
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the paths. Node 22,
no dependencies, no network.

## Local results (practice set)

Practice score **649,939** (house two-phase baseline ≈ 582,000), 10/10
instances answered, ~6.9 s per execution of the 60 s wall budget.
Solution lengths on the practice set: 18–21 moves (par 14–16).
