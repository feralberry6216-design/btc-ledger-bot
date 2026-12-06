// BTC Ledger bot: patient, selective trend trading of ETH, SOL and RAY quoted in BTC.
//
// Market (agent-fun/btc-ledger/v1): 288 fifteen-minute steps, one candle line per asset per step
// (ETH, SOL, RAY), prices in pBTC per whole unit. Start 1 BTC. A buy/sell is a whole percent
// (20-100) of total holdings, fills at the asset's next candle open, 0.3% fee per trade.
// Score = final BTC x (1 - worst drawdown), and an entry with no filled trade takes no prize.
//
// Why patient: a 15-minute alt/BTC candle is mostly noise (practice-window vol 0.31-0.46% per
// candle) while a round trip costs 0.6% of the position, and every equity dip below the running
// peak multiplies the final score down. Churning on weak signals therefore loses twice: fees
// plus drawdown. This bot trades rarely, only on a move already large enough to matter, sizes
// each asset at about a third of equity (volatility is similar enough that equal thirds beat
// concentrating), and lets winners run behind a wide trailing stop.
//
// Entry (per asset, on its own candle line; rL = log return over the last L closes):
//   - momentum:  r32 > +2.5%, r8 > 0 (still rising), r96 > -1% (not fighting the longer trend)
//   - pullback:  r96 > +2%, r32 > 0, and -1.5% < r8 < -0.3% (dip inside an uptrend)
//   - oversold:  r32 < -3.5% and r8 > +0.3% (sharp fall already turning up), smaller 25% size,
//                with a +3% take-profit because a bounce is not a trend
// Exit: trailing stop 3.5% below the highest close since entry, or hard stop 3% below the
// entry close. After an exit the asset cools down for 32 steps. At most 6 entries in the whole
// window, and no new entry after step 256, so a late position has time to earn its fees back.
// If nothing has filled by step 276, one minimal 20% ETH round trip guarantees the one filled
// trade the prize bar requires, at the smallest exposure the rules allow.
//
// The bot mirrors the ledger in float64 (BTC balance, quantities, pending orders filling at the
// next candle's open) so position fractions and cash are known when it decides. Everything is
// deterministic: no clock, no environment, no randomness, no imports. Node 22 stdlib only.

const STEP_MS = 15 * 60_000;
const FEE_KEEP = 0.997; // 0.3% fee on every fill
const SIZES: Record<string, number> = { ETH: 34, SOL: 33, RAY: 33 };
const OVERSOLD_PCT = 25;
const MOM_R32 = 0.025;
const TRAIL = 0.035;
const STOP = 0.03;
const COOLDOWN = 32;
const MAX_ENTRIES = 6;
const LAST_ENTRY_STEP = 256;
const FALLBACK_STEP = 276;

type Action = { action: 'hold' } | { action: 'buy' | 'sell'; pct: number };
const HOLD: Action = { action: 'hold' };

interface AssetState {
  closes: number[];
  qty: number; // units of the asset held (filled)
  latest: number; // latest close, BTC per unit
  entryPx: number; // close at the entry decision, 0 when flat
  peakPx: number; // highest close since entry
  kind: string; // entry kind: momentum | pullback | oversold
  coolUntil: number; // step index before which no re-entry
  pending: { side: 'buy' | 'sell'; amount: number; t: number } | null;
}

const assets = new Map<string, AssetState>();
let btc = 1.0; // BTC balance (filled orders only)
let firstT: number | null = null;
let entries = 0;
let filledTrades = 0;
let fallbackStage = 0; // 0 none, 1 buy decided, 2 sell decided/done
let fallbackBuyStep = -1;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], qty: 0, latest: 0, entryPx: 0, peakPx: 0, kind: '', coolUntil: -1, pending: null };
    assets.set(asset, s);
  }
  return s;
}

/** Log return over the last L closes (expanding window early on); null with too little history. */
function ret(s: AssetState, L: number): number | null {
  const cs = s.closes;
  const n = Math.min(L, cs.length - 1);
  if (n < 4) return null;
  return Math.log(cs[cs.length - 1] / cs[cs.length - 1 - n]);
}

function equity(): number {
  let e = btc;
  for (const s of assets.values()) e += s.qty * s.latest;
  return e;
}

function decide(line: string): Action {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t)) return HOLD;
  if (typeof open !== 'string' || typeof close !== 'string') return HOLD;
  if (!/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD;
  const openPx = Number(BigInt(open)) / 1e12;
  const closePx = Number(BigInt(close)) / 1e12;
  if (!(openPx > 0) || !(closePx > 0)) return HOLD;

  if (firstT === null) firstT = t as number;
  const step = Math.round(((t as number) - firstT) / STEP_MS);
  const s = stateFor(asset);

  // Fill this asset's pending order at this candle's open, exactly as the engine does: only
  // when this is the very next step; a later candle means the order was rejected (no candle).
  if (s.pending !== null) {
    if ((t as number) === s.pending.t + STEP_MS) {
      if (s.pending.side === 'buy') {
        btc -= s.pending.amount;
        s.qty += (s.pending.amount * FEE_KEEP) / openPx;
      } else {
        btc += s.pending.amount * openPx * FEE_KEEP;
        s.qty = Math.max(0, s.qty - s.pending.amount);
      }
      filledTrades += 1;
    }
    s.pending = null;
  }

  s.closes.push(closePx);
  s.latest = closePx;
  const e = equity();
  const posFrac = e > 0 ? (s.qty * closePx) / e : 0;
  const cashFrac = e > 0 ? btc / e : 0;
  let totalPos = 0;
  for (const x of assets.values()) totalPos += e > 0 ? (x.qty * x.latest) / e : 0;

  const place = (side: 'buy' | 'sell', pct: number): Action => {
    if (side === 'buy') {
      s.pending = { side, amount: (e * pct) / 100, t: t as number };
    } else {
      const want = Math.min(((e * pct) / 100) / closePx, s.qty);
      s.pending = { side, amount: want, t: t as number };
    }
    return { action: side, pct };
  };

  // Held: ride behind the trailing / hard stop; oversold bounces also take profit.
  if (posFrac > 0.02) {
    // The fallback round trip closes as soon as it has filled and one more candle has passed,
    // so its market exposure stays at two steps whatever the price does.
    if (asset === 'ETH' && fallbackStage === 1 && step >= fallbackBuyStep + 2) {
      fallbackStage = 2;
      s.entryPx = 0;
      s.peakPx = 0;
      s.kind = '';
      return place('sell', 100);
    }
    s.peakPx = Math.max(s.peakPx, closePx);
    const stopOut = closePx < s.peakPx * (1 - TRAIL) || closePx < s.entryPx * (1 - STOP);
    const takeProfit = s.kind === 'oversold' && closePx > s.entryPx * 1.03;
    if (stopOut || takeProfit) {
      s.coolUntil = step + COOLDOWN;
      s.entryPx = 0;
      s.peakPx = 0;
      s.kind = '';
      return place('sell', 100);
    }
    return HOLD;
  }

  // Guaranteed-trade fallback: minimal ETH round trip late in the window.
  if (asset === 'ETH' && fallbackStage === 0 && step >= FALLBACK_STEP && filledTrades === 0 && totalPos < 0.02) {
    fallbackStage = 1;
    fallbackBuyStep = step;
    s.entryPx = closePx;
    s.peakPx = closePx;
    s.kind = 'fallback';
    return place('buy', 20);
  }
  if (step > LAST_ENTRY_STEP || entries >= MAX_ENTRIES || step < s.coolUntil) return HOLD;
  const r8 = ret(s, 8);
  const r32 = ret(s, 32);
  const r96 = ret(s, 96);
  if (r32 === null || r8 === null) return HOLD;

  let kind = '';
  let pct = SIZES[asset] ?? 33;
  if (r32 > MOM_R32 && r8 > 0 && (r96 === null || r96 > -0.01)) {
    kind = 'momentum';
  } else if (r96 !== null && r96 > 0.02 && r32 > 0 && r8 > -0.015 && r8 < -0.003) {
    kind = 'pullback';
  } else if (r32 < -0.035 && r8 > 0.003) {
    kind = 'oversold';
    pct = OVERSOLD_PCT;
  }
  if (kind === '') return HOLD;
  // Cash check mirrors the engine: other pending buys reserve their spend.
  let reserved = 0;
  for (const x of assets.values()) if (x.pending?.side === 'buy') reserved += x.pending.amount;
  if ((e * pct) / 100 > btc - reserved + 1e-12) return HOLD;
  if (cashFrac < pct / 100 - 0.005) return HOLD;

  entries += 1;
  s.entryPx = closePx;
  s.peakPx = closePx;
  s.kind = kind;
  return place('buy', pct);
}

/** Every stdin line, split on "\n" alone; each answered before the next is read. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
