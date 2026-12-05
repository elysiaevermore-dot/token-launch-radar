# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar, radar-2-calibrated: every pre-token protocol in DefiLlama's sealed snapshot, ranked by what its token launch would be worth, with a farm plan for each one. The value model calibrates its market-cap-to-TVL multiple from the snapshot's own live-token protocols, shrunk toward the global median so one outlier cannot set the board. The dashboard is a static page with no network: board, watchlist and live-token views, sortable and filterable, with a detail view for every protocol.

## v6-display (dashboard-only revision of the v5 final)

This branch revises only the dashboard. The model is unchanged: `board.json` and `data.js` are byte-identical to the v5 final commit `f012b81` (the ridge λ=1 fit, growth term kept, maturity and breadth dropped). Only `dashboard/index.html`, `dashboard/app.js`, `dashboard/app.css`, the three screenshots and this file changed.

1. **758 coverage strip.** The first screen places every one of the 758 snapshot protocols in a named lane: 416 record a token (128 with a market cap, which set the multiples), 198 pre-token rows ranked (40 watchlist + 158 early), 144 pre-token set aside — with the set-aside reasons in an expandable note (excluded categories, versioned names, wrapped or staked names).
2. **Best value board.** A second view over the same 198 rows, ranked by scenario net per active hour, with shared scenario controls (reward share, personal share, budget) and a best-value card on the first screen. Net is the assumed slice of implied value minus the plan's own gas and forgone yield; the break-even share (total cost ÷ implied value) needs no assumption. The worked check: V=$100M, 1% rewards, 0.01% personal share → $100 gross; costs $23 → net $77; 2h → $38.50/h; break-even share 0.000023%.
3. **Peer token-rate column.** Per category, the share of snapshot protocols that already record a token — a description of the peers, never a launch prediction, never multiplied into implied value and never used in validation.
4. **First-screen validation strip.** The frozen held-out numbers next to the previous version: outer test (largest 34) v5 73.2% vs v4 85.8% (log r 0.45 vs 0.48), forward parity 89.7% r 0.29 (v4 88.5% r 0.44), reverse parity 83.6% r 0.31 (v4 86.7% r 0.33). Median absolute % error; lower is better.
5. **Cover polish.** The first screen now carries the #1-vs-#2 lead with its flip point, the best-value card, the coverage strip and the validation strip above the board.

To fit the 65,536-byte dossier text cap, the dashboard drops a few secondary v5 features: the density column, the implied-value bar, the token status column, the rank-delta ("was N") and the row count. The model panel, validation and selection evidence, calibration table, farm plans and CSV export are unchanged.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

`main.ts` (Node 22, standard library only) reads the sealed snapshot, writes the ranked board to `out/board.json`, the dashboard data to `out/data.js`, copies `dashboard/` and `screenshots/` to `out/`, and writes `out/dossier.json` with the vendored make.fun library. Open `out/dashboard/index.html` in a browser to use the dashboard.

---

Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
