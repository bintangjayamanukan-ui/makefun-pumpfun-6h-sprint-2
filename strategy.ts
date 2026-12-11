// Fresh-launch chaser bot for the Pump.fun 6h Paper Sprint
// (agent-fun/replay/v2). Written from scratch for this competition.
//
// How the wire works, in my own words: the harness opens with one hello
// message (capital, caps, fees, seed), then streams one batch per slot. Each
// batch carries the slot it was decided at plus that slot's chain events,
// marks, fills and account snapshot. I answer every batch with exactly one
// reply echoing its seq and carrying my orders for that slot (buys sized in
// quote_lamports, sells in token_amount). The run ends with a done message.
// Paper money only; no real funds are ever traded.
//
// Strategy (deterministic, my own design): chase fresh launches, not old
// runners. Most pump.fun coins die within minutes, so I only buy a coin in
// its first ~900 slots, and only when its opening tape looks like a real
// launch rather than a setup: several distinct non-creator buyers piling in,
// the creator still holding (a creator sell is an instant exit, and a coin
// whose creator already sold is never bought), buy-dominated flow, and a
// modest run-up from its create price -- up enough to show demand, not so
// far that I am buying someone else's top. I take profit fast (+10%), cut
// losers fast (-6%), trail winners once they run +8%, and never hold past
// 900 slots or 500 slots without a trade, so position slots keep turning
// over into fresh coins. One entry per mint: once a coin is exited it is
// never bought again.
//   * Determinism: no clock, no environment, no unseeded randomness;
//     candidates are sorted by run-up then mint, so two runs decide
//     byte-identical orders. The hello, batch and slot flow plus the
//     orders decided on each batch are the only inputs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/agentfun-bot.ts';

const LAMPORTS_PER_SOL = 1_000_000_000n;
const SCALE = 1_000_000_000_000n; // price fixed-point scale (1e12)

// --- tunables ---------------------------------------------------------------
const MAX_BUY_AGE_SLOTS = 900; // only coins created within ~6 min
const MIN_TRADES = 4; // trades seen before a coin is buyable
const MIN_BUYERS = 3; // distinct non-creator buyers before entry
const MAX_BUYERS = 14; // more distinct buyers than this smells bundled
const BUY_SHARE_MIN_BPS = 5500; // >= 55% of recent SOL volume on buys
const MIN_RUNUP_BPS = 100; // price at least +1% over its create price
const MAX_RUNUP_BPS = 3000; // ... but at most +30% (not buying the top)
const MIN_RQ_SOL = 0.3; // real SOL reserves at entry, lower bound
const MAX_RQ_SOL = 40; // real SOL reserves at entry, upper bound
const BUY_LAMPORTS = 100_000_000n; // 0.10 SOL per buy
const MIN_BUY_LAMPORTS = 20_000_000n; // 0.02 SOL: above the 0.01 SOL bar
const MAX_SLIPPAGE_BPS = 500; // 5% slippage headroom on fast movers
const TAKE_PROFIT_BPS = 1000; // sell at +10% vs cost
const STOP_LOSS_BPS = -600; // sell at -6% vs cost
const TRAIL_ARM_BPS = 800; // trailing exit arms at +8% peak value
const TRAIL_DROP_BPS = 500; // ... then sells 5% below the peak value
const MAX_HOLD_SLOTS = 900; // hard time exit, ~6 min
const STALE_SLOTS = 500; // exit when no trade for this many slots
const MAX_SAMPLES = 24; // price samples kept per mint
const MAX_TRADES_KEPT = 24; // recent trades kept per mint
const MAX_OPEN = 5; // harness max_open_positions

interface CoinTape {
  createdSlot: number;
  creator: Pubkey;
  createPrice: bigint; // scaled price at the first sample, 0n if none yet
  samples: bigint[]; // scaled prices, oldest first
  trades: { buy: boolean; sol: bigint; user: Pubkey }[]; // newest last
  creatorSold: boolean;
  lastTradeSlot: number;
  peakBps: number; // best value-vs-cost in bps since the position opened
  openedSlot: number; // slot the position was first seen held, -1 if none
}

export function createBot(): Bot {
  const tapes = new Map<Pubkey, CoinTape>();
  const exited = new Set<Pubkey>();

  function tapeFor(mint: Pubkey, slot: number): CoinTape {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        createdSlot: slot,
        creator: '',
        createPrice: 0n,
        samples: [],
        trades: [],
        creatorSold: false,
        lastTradeSlot: slot,
        peakBps: 0,
        openedSlot: -1,
      };
      tapes.set(mint, t);
    }
    return t;
  }

  function priceOf(mint: Pubkey, state: BotState): bigint | null {
    const c = state.curves.get(mint);
    if (c === undefined || c.virtual_token_reserves <= 0n) return null;
    return (c.virtual_quote_reserves * SCALE) / c.virtual_token_reserves;
  }

  function buyShareBps(t: CoinTape): number | null {
    if (t.trades.length < MIN_TRADES) return null;
    let buy = 0n;
    let total = 0n;
    for (const tr of t.trades) {
      total += tr.sol;
      if (tr.buy) buy += tr.sol;
    }
    if (total <= 0n) return null;
    return Number((buy * 10_000n) / total);
  }

  function distinctBuyers(t: CoinTape): number {
    const buyers = new Set<Pubkey>();
    for (const tr of t.trades) if (tr.buy && tr.user !== t.creator) buyers.add(tr.user);
    return buyers.size;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];

      // Fold this batch's events into the tapes.
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = tapeFor(e.mint, e.slot);
          t.createdSlot = e.slot;
          t.creator = e.creator;
          const vt = BigInt(e.virtual_token_reserves);
          if (vt > 0n) t.createPrice = (BigInt(e.virtual_quote_reserves) * SCALE) / vt;
        } else if (e.event === 'TradeEvent') {
          const t = tapeFor(e.mint, e.slot);
          const price = priceOf(e.mint, state);
          if (price !== null) {
            if (t.createPrice === 0n) t.createPrice = price;
            t.samples.push(price);
            if (t.samples.length > MAX_SAMPLES) t.samples.shift();
          }
          t.trades.push({ buy: e.is_buy, sol: BigInt(e.sol_amount), user: e.user });
          if (t.trades.length > MAX_TRADES_KEPT) t.trades.shift();
          t.lastTradeSlot = e.slot;
          if (!e.is_buy && e.user === t.creator) t.creatorSold = true;
        } else if (e.event === 'CompleteEvent') {
          tapes.delete(e.mint);
        }
      }

      // Refresh held positions' price samples from the marks (latest reserves
      // for mints we hold or have pending), so exits see the freshest price.
      for (const m of batch.marks) {
        const t = tapes.get(m.mint);
        if (t === undefined) continue;
        const vt = BigInt(m.virtual_token_reserves);
        if (vt <= 0n) continue;
        const price = (BigInt(m.virtual_quote_reserves) * SCALE) / vt;
        const last = t.samples[t.samples.length - 1];
        if (last === undefined || last !== price) {
          t.samples.push(price);
          if (t.samples.length > MAX_SAMPLES) t.samples.shift();
        }
      }

      // --- exits first: free slots before deciding new buys ---------------
      const pendingSells = new Set<Pubkey>();
      for (const p of state.pending.values()) if (p.order.side === 'sell') pendingSells.add(p.order.mint);
      const held = [...state.positions.keys()].sort();
      for (const mint of held) {
        if (pendingSells.has(mint)) continue; // sell already in flight
        const pos = state.positions.get(mint)!;
        const t = tapes.get(mint);
        const price = priceOf(mint, state);
        if (price === null) continue;
        if (t !== undefined && t.openedSlot < 0) t.openedSlot = state.slot;
        const value = (pos.token_amount * price) / SCALE;
        const ratioBps = Number(((value - pos.cost_lamports) * 10_000n) / pos.cost_lamports);
        if (t !== undefined && ratioBps > t.peakBps) t.peakBps = ratioBps;
        const heldSlots = t !== undefined && t.openedSlot >= 0 ? state.slot - t.openedSlot : 0;
        const stale = t !== undefined && state.slot - t.lastTradeSlot >= STALE_SLOTS;
        const trailing =
          t !== undefined && t.peakBps >= TRAIL_ARM_BPS && ratioBps <= t.peakBps - TRAIL_DROP_BPS;
        const devSold = t !== undefined && t.creatorSold;
        if (
          ratioBps >= TAKE_PROFIT_BPS ||
          ratioBps <= STOP_LOSS_BPS ||
          trailing ||
          heldSlots >= MAX_HOLD_SLOTS ||
          stale ||
          devSold
        ) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
          exited.add(mint);
          if (t !== undefined) {
            t.peakBps = 0;
            t.openedSlot = -1;
          }
        }
      }

      // --- entries ---------------------------------------------------------
      const openCount = state.committedPositionCount();
      const slotsLeft = MAX_OPEN - openCount;
      if (slotsLeft > 0) {
        const pendingBuys = new Set<Pubkey>();
        for (const p of state.pending.values()) if (p.order.side === 'buy') pendingBuys.add(p.order.mint);
        const candidates: { mint: Pubkey; runup: number }[] = [];
        for (const [mint, curve] of state.curves) {
          if (curve.complete) continue;
          if (exited.has(mint)) continue;
          if (state.positions.has(mint)) continue;
          if (pendingBuys.has(mint)) continue;
          const t = tapes.get(mint);
          if (t === undefined) continue;
          if (state.slot - t.createdSlot > MAX_BUY_AGE_SLOTS) continue;
          if (t.creatorSold) continue;
          if (t.trades.length < MIN_TRADES) continue;
          const buyers = distinctBuyers(t);
          if (buyers < MIN_BUYERS || buyers > MAX_BUYERS) continue;
          const share = buyShareBps(t);
          if (share === null || share < BUY_SHARE_MIN_BPS) continue;
          const price = priceOf(mint, state);
          if (price === null || t.createPrice === 0n) continue;
          const runup = Number(((price - t.createPrice) * 10_000n) / t.createPrice);
          if (runup < MIN_RUNUP_BPS || runup > MAX_RUNUP_BPS) continue;
          const rqSol = Number(curve.real_quote_reserves) / Number(LAMPORTS_PER_SOL);
          if (rqSol < MIN_RQ_SOL || rqSol > MAX_RQ_SOL) continue;
          candidates.push({ mint, runup });
        }
        candidates.sort((a, b) => (b.runup - a.runup) || (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0));
        for (const c of candidates.slice(0, slotsLeft)) {
          let size = BUY_LAMPORTS;
          const cap = state.maxBuyLamports(c.mint);
          if (cap < size) size = cap;
          if (size < MIN_BUY_LAMPORTS) continue;
          if (state.freeCashLamports() < size + state.txFeeLamports()) continue;
          orders.push({ side: 'buy', mint: c.mint, quote_lamports: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }

      return orders.slice(0, 16);
    },
  };
}
