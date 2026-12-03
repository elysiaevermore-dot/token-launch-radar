# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar v4: every pre-token protocol in DefiLlama's sealed snapshot, ranked by what its token launch would be worth, with a farm plan for each one. The value model fits a sector-regularized log market-cap-to-TVL model to priced assets in the sealed snapshot. The dashboard is a static page with no network: board, watchlist and live-token views, sortable and filterable, with a detail view for every protocol.

## Dashboard v4

- The dashboard shows median multiplicative error versus v3 using five-fold refits and an older-to-newer listing split. These are cross-sectional model-selection diagnostics on traded assets, not a launch-price backtest. Each row shows v3 rank, nearest priced comparables and a scenario band based on out-of-fold errors.
- Break-even is modeled network fees plus 5% annual opportunity cost on the principal tied up for the stated review horizon. The fee scenario includes a conditional claim. It assumes principal is returned and excludes losses, slippage, bridge fees and taxes. It is not a forecast. The sealed snapshot does not verify campaign eligibility, product availability, or live fees.
- A concurrent second vault, where modeled, adds its own principal and entry/exit fees. No funding is modeled for watch-only records.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

`main.ts` (Node 22, standard library only) reads the sealed snapshot, writes the ranked board to `out/board.json`, the dashboard data to `out/data.js`, copies `dashboard/` and `screenshots/` to `out/`, and writes `out/dossier.json` with the vendored make.fun library. Open `out/dashboard/index.html` in a browser to use the dashboard.

---

Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
