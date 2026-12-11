# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks every protocol in DefiLlama's sealed snapshot that records no token by what its
launch would be worth, and gives each one a costed farm plan. Protocols whose token already trades
are never ranked; their market caps are what the value is fitted on. v8 puts the evidence first:
every value factor was tested on live tokens the fit never saw, and the page prints the results
above the board, including the ones that came out badly.

## The model (radar-8-tested)

```
implied = TVL × base multiple × (TVL / reference)^(slope − 1) × 7-day growth × age with no token
```

The base and slope are a ridge fit (λ = 3) of log market cap on log TVL over the snapshot's 128
live tokens. Growth is half the 7-day TVL change (clamped −60%…+120%); age runs from 0.6× for a new
listing to 1.0× at three years.

## What the held-out test found (this snapshot)

Each factor was dropped in turn from a five-factor model and the held-out error compared, token by
token: 5-fold cross-validation repeated 20 times (90% bootstrap interval, at λ = 1, 3 and 10), plus a
split by listing date (fit on 44 tokens listed before 2024, test on 51 listed since).

| Factor | Error rise if dropped (λ=3) | Date split | Result |
| --- | --- | --- | --- |
| TVL size | +0.075 [+0.031, +0.122] | +0.093 | passed, kept |
| 7-day growth | −0.002 [−0.005, +0.001] | −0.001 | failed, kept: the bounty's value model names it |
| Age with no token | −0.001 [−0.010, +0.006] | −0.016 | failed, kept: the bounty's value model names it |
| Category multiple | −0.011 [−0.038, +0.015] | −0.023 | failed, dropped (v7 used it) |
| Chain count | −0.002 [−0.003, 0.000] | −0.004 | failed, dropped |
| Noise (slug hash) | −0.001 | — | does not help, as it must |

Held-out typical miss (10^median absolute log10 error, same folds): v8 3.6× (45% within 3×); TVL
size alone 3.4× (41%); v7's factors with category 3.7× (47%). Growth and age therefore make the
model slightly worse on held-out tokens; they stay because the value model has to use them, and the
page says so. Age can only be tested through listing age, because a live token's age includes time
it has traded. Read a value as an order of magnitude.

Each row also carries a rank range (5th–95th percentile over 1,000 bootstrap refits of the value
line) and a value band (the middle half of held-out misses). The integrity check accounts for all
758 protocols: 198 ranked, 128 live tokens that fit the value, 288 with a token but no market cap,
144 with no token left off by the watchlist rule; 40/40 watchlist covered; no traded token ranked.

## Farm plans

Every funded plan opens with its economics: if a drop gives users 10% of the implied value pro rata
(an upper bound: it assumes a drop happens), the reward on the plan's capital, minus gas, minus the
T-bill interest the capital gives up (about 4.2%, the US 3-month T-bill yield in mid-November 2026),
per hands-on hour. At the plans' sizes **none of the 181 funded plans beats T-bills**: gas dominates.
Each row says from what capital it would (median about $790; never, for the largest protocols).
Directional markets get a check-only plan with no capital.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

`main.ts` (Node 22, standard library only) runs the tests in `lib/evidence.ts`, builds the board
from `lib/model.ts`, writes `out/board.json` and `out/data.js`, copies `dashboard/` and
`screenshots/`, and writes `out/dossier.json` with the vendored make.fun library. It refuses to
write an output if an integrity check, the gate's board rules or the page recompute fails. Views
are links: `#p=<slug>` opens a protocol, `#chain=Base&grow=1` filters, `#tab=live` shows the tokens
that trade.

## Check it

```sh
node --test test/radar.test.ts          # 17 checks; board tests need SNAPSHOT=<snapshot.json>
node scripts/screenshots.ts out         # re-take the three screenshots from out/ (Chrome or Edge)
```

---

Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
