# token-radar-01-v2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/adriansyahsc07/token-radar-01-v2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/adriansyahsc07/token-radar-01-v2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar fitted to the snapshot's own figures. It fits a launch-value curve (log market cap on log TVL, plus shrunk per-category offsets) and a launch-odds model (category and age-band token shares, combined in log-odds space) on the protocols whose tokens already trade, testing every term by split-half held-out validation in both directions and keeping only the terms that pass twice — a 7-day-growth term failed and is shown but not priced. It then ranks all 198 pre-token protocols that are not wrapped, staked, bridged or versioned products (the whole 40-protocol watchlist included) by implied value = fitted launch FDV × launch odds, each with a concrete farm plan with dollar costs and timeframes, and writes a dark, sortable, filterable dashboard with a per-protocol detail view, the calibration peers, and a published methodology with the held-out errors.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=kj9js265&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
