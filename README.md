# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/elysiaevermore-dot/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks every protocol in DefiLlama's sealed snapshot that records no token by what its
launch would be worth, and gives each one a costed farm plan. Protocols whose token already trades
are kept out of the ranking and shown on their own; their market caps are what calibrate it.

## The model (radar-5-age-prior)

```
implied = TVL × category multiple × size × growth × age with no token
```

- **Category multiple and size** are fitted on the snapshot's live tokens: log market cap on log
  TVL with one dummy per category, ridge-penalised, so value grows as TVL to the fitted slope
  (about 0.55) rather than in proportion.
- **Growth** is the seven-day TVL change, clamped to −60%…+120%, at half weight. It is kept because
  it improves both inner held-out rounds of the nested selection in `lib/analysis.ts`.
- **Age with no token** is the days since DefiLlama first listed the protocol, from 0.6× for a new
  listing to 1.0× at three years. It is a stated prior, not a fitted term: a live token's age
  includes the time it has traded, so live tokens cannot test it.
- Chain breadth failed the selection and is not applied.

The held-out error is printed on the page, not hidden: on the 34 largest live tokens, which take no
part in fitting, the median miss is about 77% (the previous fixed-factor model: 86%). Read an
implied value as an order of magnitude and the rank as the claim.

## Farm plans

Every row carries 6 to 8 steps, each with its cost and time, plus a budget (capital at risk, gas,
hold, hands-on time, break-even airdrop) and stop conditions. Directional markets (perps,
prediction markets, insurance) get a check-only plan with no capital. `board.json` holds each plan
twice, as the gate's `farm_steps` strings and as `farm_plan` objects; the dashboard renders
`farm_plan`, so the page and the board always carry the same words.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

`main.ts` (Node 22, standard library only) writes `out/board.json`, `out/data.js`, copies
`dashboard/` and `screenshots/`, and writes `out/dossier.json` with the vendored make.fun library.
Open `out/dashboard/index.html`. Views are links: `#p=<slug>` opens a protocol,
`#chain=Base&grow=1` filters, `#tab=live` shows the live tokens.

## Check it

```sh
node --test test/radar.test.ts          # 13 checks; board tests need SNAPSHOT=<snapshot.json>
node scripts/screenshots.ts out         # re-take the three screenshots from out/ (Chrome or Edge)
```

The tests cover the gate's board rules, two identical builds, the product each implied value is
made of, the age prior, the single-chain plan fix, and that the page's plan is board.json's plan.
`main.ts` refuses to write an output where the last two fail. The screenshots are the three links
above, captured headless at 1440×900.

---

Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
