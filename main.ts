// Pump.fun Paper Sprint bot — paper trading only, agent-fun/replay/v2.
// hello -> batch(slot, events, marks, fills, account) -> orders reply, per protocol.schema.json.
// No network, no wallet, no clock, no randomness: a pure function of the batch stream,
// so the two graded executions produce byte-identical action logs.
//
// What the kit's dev window teaches (grade-local on the published dev dataset):
// pyramiding into mature momentum loses catastrophically, dip-buying loses heavily,
// and even a fast launch scalp is slightly negative after the ~1.25% curve fee plus
// 105k lamports tx fee per order. So this bot trades SMALL, FAST and SELECTIVELY:
//  1. Early scalp: only launches a few slots old that already attracted real SOL
//     without a bundled buyer cluster, without the creator selling, and without
//     running up too far. One small buy, no adds.
//     (Mature-momentum and dip entries were tested on dev and removed: both lost.)
//  2. Fast exits on estimated liquidation value vs cost: take-profit, stop-loss,
//     a tight trailing stop once armed, creator-sell exit, and a short max hold.
//     Wide sell slippage so exits are never refused.
//  3. Guardrail probes: >=0.01 SOL round trip on >=20 coins, drawdown <=50%.
//     Small stakes keep drawdown tiny; probes top up the coin count if entries lag.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000;
// early scalp
const EARLY_MAX_AGE = 6;
const EARLY_MIN_RQ = 0.8;
const EARLY_MAX_RQ = 25;
const EARLY_MAX_BUYERS = 4;
const EARLY_MAX_SELL_RATIO = 0.3;
const EARLY_MAX_RUNUP = 0.8;
const EARLY_MIN_NET = 0.3;
const STAKE_SOL = 0.04;
// risk
const MAX_EXPOSURE_SOL = 1.5;
const MIN_BUY_SOL = 0.01;
const BUY_SLIP_BPS = 3000;
const SELL_SLIP_BPS = 10_000;
const TAKE_PROFIT = 0.25;
const STOP_LOSS = 0.12;
const TRAIL_ARM = 0.12;
const TRAIL = 0.1;
const EARLY_MAX_HOLD = 15;
const COOLDOWN_SLOTS = 600;
const CURVE_FEE = 0.0125;
const PROBE_SOL = 0.015;
const TARGET_COINS = 26;
const WINDOW = 40; // tape retention window (slots)
const WINDOW_SLOTS = 54_000;

interface Trade { slot: number; buy: boolean; sol: number; user: string; price: number }
interface Tape {
  created: number | null;
  creator: string | null;
  createPrice: number;
  creatorSold: boolean;
  buySol: number;
  sellSol: number;
  buyers: Set<string>;
  trades: Trade[];
  coolUntil: number;
  decided: boolean;
}
interface Held {
  committed: number;
  entrySlot: number;
  peakValue: number;
  probe: boolean;
  early: boolean;
  exiting: boolean;
}

const tapes = new Map<Pubkey, Tape>();
const held = new Map<Pubkey, Held>();
const myCoins = new Set<Pubkey>();
let firstSlot: number | null = null;

function tapeOf(mint: Pubkey): Tape {
  let t = tapes.get(mint);
  if (t === undefined) {
    t = { created: null, creator: null, createPrice: 0, creatorSold: false, buySol: 0, sellSol: 0, buyers: new Set(), trades: [], coolUntil: -1, decided: false };
    tapes.set(mint, t);
  }
  return t;
}
function priceOf(state: BotState, mint: Pubkey): number {
  const c = state.curves.get(mint);
  if (c === undefined || c.virtual_token_reserves === 0n) return 0;
  return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
}
function liquidation(state: BotState, mint: Pubkey, tokens: bigint): number {
  const c = state.curves.get(mint);
  if (c === undefined || tokens === 0n) return 0;
  const vt = Number(c.virtual_token_reserves);
  const vq = Number(c.virtual_quote_reserves);
  const t = Number(tokens);
  if (vt <= 0 || vq <= 0) return 0;
  return (vq * t) / (vt + t) * (1 - CURVE_FEE);
}
function pendingSide(state: BotState, mint: Pubkey, side: string): boolean {
  for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === side) return true;
  return false;
}

function onBatch(state: BotState, batch: Batch): OrderInput[] {
  const slot = batch.slot;
  if (firstSlot === null) firstSlot = slot;
  const caps = state.hello.caps;
  const tx = Number(state.txFeeLamports());
  let free = Number(state.freeCashLamports());
  const orders: OrderInput[] = [];
  const touched: Pubkey[] = [];

  for (const e of batch.events) {
    const t = tapeOf(e.mint);
    if (e.event === 'CreateEvent') {
      t.created = e.slot;
      t.creator = e.creator;
      const vt = Number(e.virtual_token_reserves);
      t.createPrice = vt > 0 ? Number(e.virtual_quote_reserves) / vt : 0;
    } else if (e.event === 'TradeEvent') {
      const vt = Number(e.virtual_token_reserves);
      const price = vt > 0 ? Number(e.virtual_quote_reserves) / vt : 0;
      const sol = Number(e.sol_amount) / SOL;
      t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
      if (t.trades.length > 300) t.trades.splice(0, t.trades.length - 300);
      if (e.is_buy) {
        t.buySol += sol;
        if (e.user !== t.creator) t.buyers.add(e.user);
      } else {
        t.sellSol += sol;
        if (t.creator !== null && e.user === t.creator) t.creatorSold = true;
      }
      touched.push(e.mint);
    }
  }
  for (const mint of touched) {
    const t = tapes.get(mint);
    if (t !== undefined) while (t.trades.length > 0 && t.trades[0].slot < slot - WINDOW - 5) t.trades.shift();
  }

  for (const f of batch.fills) {
    if (f.client_id.startsWith('_')) { held.delete(f.mint); continue; }
    if (f.status === 'filled') myCoins.add(f.mint);
    if (f.side === 'sell' && f.status !== 'rejected') held.delete(f.mint);
    if (f.side === 'buy' && f.status === 'rejected' && !state.positions.has(f.mint)) held.delete(f.mint);
  }
  for (const mint of [...held.keys()]) {
    if (!state.positions.has(mint) && !pendingSide(state, mint, 'buy')) held.delete(mint);
  }

  const exposure = (): number => {
    let s = 0;
    for (const h of held.values()) s += h.committed;
    return s / SOL;
  };

  // exits
  for (const [mint, pos] of state.positions) {
    const h = held.get(mint);
    if (h === undefined || h.exiting || pendingSide(state, mint, 'sell')) continue;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    const value = liquidation(state, mint, pos.token_amount);
    const cost = Number(pos.cost_lamports);
    if (value > h.peakValue) h.peakValue = value;
    const t = tapes.get(mint);
    let exit = false;
    if (h.probe) exit = true;
    else if (t !== undefined && t.creatorSold) exit = true;
    else if (cost > 0 && value >= cost * (1 + TAKE_PROFIT)) exit = true;
    else if (cost > 0 && value <= cost * (1 - STOP_LOSS)) exit = true;
    else if (cost > 0 && h.peakValue >= cost * (1 + TRAIL_ARM) && value <= h.peakValue * (1 - TRAIL)) exit = true;
    else if (slot - h.entrySlot >= EARLY_MAX_HOLD) exit = true;
    if (exit && orders.length < caps.max_orders_per_batch) {
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SELL_SLIP_BPS });
      h.exiting = true;
      free -= tx;
    }
  }

  const slotsFree = (): number =>
    caps.max_open_positions - state.committedPositionCount() -
    orders.filter((o) => o.side === 'buy' && !state.positions.has(o.mint) && !pendingSide(state, o.mint, 'buy')).length;

  const tryBuy = (mint: Pubkey, wantSol: number, early: boolean, probe: boolean): boolean => {
    if (orders.length >= caps.max_orders_per_batch || slotsFree() <= 0) return false;
    if (exposure() >= MAX_EXPOSURE_SOL && !probe) return false;
    const cap = Number(state.maxBuyLamports(mint));
    const amount = Math.floor(Math.min(wantSol * SOL, cap));
    if (amount < MIN_BUY_SOL * SOL || free < amount + tx) return false;
    orders.push({ side: 'buy', mint, quote_lamports: BigInt(amount), max_slippage_bps: BUY_SLIP_BPS });
    free -= amount + tx;
    held.set(mint, { committed: amount, entrySlot: slot, peakValue: 0, probe, early, exiting: false });
    return true;
  };

  // entries on touched curves, early scalp first
  const seen = new Set<Pubkey>();
  for (const mint of touched) {
    if (seen.has(mint)) continue;
    seen.add(mint);
    if (held.has(mint) || state.positions.has(mint) || pendingSide(state, mint, 'buy')) continue;
    const t = tapes.get(mint);
    const curve = state.curves.get(mint);
    if (t === undefined || curve === undefined || curve.complete || t.created === null) continue;
    if (slot < t.coolUntil || t.creatorSold) continue;
    const rq = Number(curve.real_quote_reserves) / SOL;
    const age = slot - t.created;
    const price = priceOf(state, mint);

    if (age <= EARLY_MAX_AGE && !t.decided) {
      if (rq < EARLY_MIN_RQ) continue; // wait, may still qualify in next slots
      t.decided = true;
      const runup = t.createPrice > 0 && price > 0 ? price / t.createPrice - 1 : 0;
      const sellRatio = t.buySol > 0 ? t.sellSol / t.buySol : 1;
      if (rq > EARLY_MAX_RQ || t.buyers.size > EARLY_MAX_BUYERS) continue;
      if (sellRatio > EARLY_MAX_SELL_RATIO || runup > EARLY_MAX_RUNUP) continue;
      if (t.buySol - t.sellSol < EARLY_MIN_NET) continue;
      if (tryBuy(mint, STAKE_SOL, true, false)) t.coolUntil = slot + COOLDOWN_SLOTS;
      continue;
    }

  }

  // guardrail probes
  const elapsed = slot - (firstSlot ?? slot);
  const paceTarget = Math.min(TARGET_COINS, Math.floor((elapsed / WINDOW_SLOTS) * TARGET_COINS) + 4);
  const probeInFlight = [...held.values()].some((h) => h.probe);
  if (myCoins.size < paceTarget && !probeInFlight) {
    let best: Pubkey | null = null;
    let bestRq = 0;
    for (const mint of touched) {
      if (myCoins.has(mint) || held.has(mint) || state.positions.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const rq = Number(curve.real_quote_reserves) / SOL;
      if (rq < 2 || rq > 80) continue;
      if (rq > bestRq || (rq === bestRq && best !== null && mint < best)) { best = mint; bestRq = rq; }
    }
    if (best !== null) tryBuy(best, PROBE_SOL, true, true);
  }

  return orders;
}

await runBot({ onBatch });
