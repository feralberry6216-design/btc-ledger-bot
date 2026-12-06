# Patient Ledger — BTC Ledger Trading Bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/feralberry6216-design/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/feralberry6216-design/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A long-only bot that trades ETH, SOL and RAY against BTC on 15-minute candles for the
[make.fun](https://make.fun) competition
`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`. It starts with 1 BTC of paper
money, pays a 0.3% fee per fill, and is scored on the BTC it finishes with multiplied by
one minus its worst drawdown. Nothing trades for real.

## Strategy

Fifteen-minute alt/BTC candles are mostly noise (0.31-0.46% volatility per candle on the
practice window) while a round trip costs 0.6% of the position, and every equity dip below
the running peak permanently scales the score down. So the bot trades rarely: it buys about
a third of equity in an asset only on strong momentum (up more than 2.5% over 32 candles and
still rising), on a pullback inside an established uptrend, or — smaller — on an oversold
bounce that has already turned up. Winners run behind a 3.5% trailing stop with a 3% hard
stop; after an exit the asset cools down for 32 steps. At most six entries, none after step
256 of 288. If nothing has filled by step 276, one minimal 20% ETH round trip guarantees the
single filled trade the prize bar requires. See [STRATEGY.md](STRATEGY.md) for the full rules.

Everything is deterministic — float64 ledger mirroring, no clock, no environment, no
randomness, no imports — so the two grading runs agree line for line. `main.ts` runs on
Node 22 as it is.

## Files

- `main.ts` — the bot (entrypoint, stdin/stdout line protocol)
- `STRATEGY.md` — how the bot decides
- `LICENSE` — MIT
- `.makefun/owner.json` — the wallet that proves the repository is the entrant's
