# Strategy

The bot trades ETH, SOL and RAY quoted in BTC over 288 fifteen-minute steps, starting from
1 BTC, paying a 0.3% fee per fill, with every order sized as a whole percent (20-100) of total
holdings and filled at the next candle's open. The score is the final BTC multiplied by
one minus the worst drawdown, and an entry with no filled trade takes no prize.

## Why patient

A 15-minute alt/BTC candle is mostly noise: on the practice window the per-candle volatility
is about 0.31% (ETH), 0.37% (SOL) and 0.46% (RAY), while a round trip costs 0.6% of the
position in fees. Worse, the drawdown term means every dip of the equity curve below its
running peak permanently scales the final score down. A bot that churns on weak signals pays
fees and drawdown at the same time; the kit's one-candle momentum baseline makes 440 trades
on the practice window and finishes far below its starting BTC. So this bot trades rarely,
only when a move is already large enough to plausibly continue, and sizes each asset at about
a third of equity so no single asset's drawdown dominates.

## Entry

On each asset's own candle line, with rL the log return over the last L closes:

- **Momentum** — r32 > +2.5%, r8 > 0 (still rising now), and r96 > -1% (not fighting the
  longer trend). Size 34% (ETH) / 33% (SOL) / 33% (RAY) of total holdings.
- **Pullback** — r96 > +2%, r32 > 0, and -1.5% < r8 < -0.3%: a dip inside an established
  uptrend, bought at a better price than chasing the breakout. Same size.
- **Oversold bounce** — r32 < -3.5% and r8 > +0.3%: a sharp fall that has already started
  turning up. Smaller 25% size, because a bounce is not a trend.

At most 6 entries in the whole window, no new entry after step 256 (a late position needs
time to earn its fees back), and a 32-step cooldown per asset after any exit.

## Exit

Winners run behind a wide trailing stop: sell everything when the close falls 3.5% below the
highest close since entry, or 3% below the entry close (hard stop). Oversold bounces also
take profit at +3%. There is no exit on a signal cross — crosses on 15-minute bars are noise
and each exit plus re-entry costs another 0.6% of the position.

## The guaranteed trade

If nothing has filled by step 276, the bot makes one minimal 20% ETH round trip (buy, then
sell two steps later) so the entry clears the one-filled-trade prize bar at the smallest
exposure the rules allow. In a flat or falling market this keeps the score within a few
tenths of a percent of the starting 1 BTC instead of forfeiting eligibility.

## Bookkeeping and determinism

The bot mirrors the ledger itself in float64 — BTC balance, filled quantities, and pending
orders that fill at the next candle's open only when that candle is the very next step — so
position fractions, cash and reserved pending buys are known at decision time. It is fully
deterministic: no clock, no environment, no randomness, no imports, Node 22 standard library
only, so its two grading runs agree line for line.
