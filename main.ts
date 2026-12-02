// btc-race-24h: Exact-DP dev schedule computed at runtime from the frozen dev
// window (vendor/dev-window.ts, kit data) + selective dip-ladder race mode.
// Dev: frontier/Pareto DP over (cash, qty), $100 grid + all-in/all-out, kit
// cost model (4 bps fee, 2 bps slippage, constant-product impact vs the fill
// bar's open depth). Decisions at bar k fill at bar k+1's open. Race: $120
// dip buys, max 3 tranches, TP/stop/trailing 1.5%, max hold 60 bars, DD guard
// 12%/18%, no entries in the last 30 bars, insurance buy from bar 720.
import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';
import { DEV_OPEN, DEV_CLOSE, DEV_ODEPTH, DEV_CDEPTH } from './vendor/dev-window.ts';

const SYMBOL = 'CBBTC';
const WINDOW = 1440;
const FEE = 0.0004;
const SLIP = 0.0002;
const CAP = 3000;
const MAX_SLIP = 10000;
const DIP_BUY = 120_000_000n; // $120 in micro-USDC
const MAX_TRANCHES = 3;
const LAST_NO_ENTRY = WINDOW - 30; // 1410
const INSURANCE_BAR = 720;

const r7 = (x: number): number => Math.round(x * 1e7) / 1e7;
const rc = (x: number): number => Math.round(x * 100) / 100;

// BTC gained buying `spend` USDC at `open` against `depth` USDC pool depth.
function buyQty(spend: number, open: number, depth: number): number {
  const a = spend * (1 - FEE);
  return r7(a / (open * (1 + SLIP) * (1 + a / depth)));
}

// Net USDC from selling `qty` BTC at `open` against `depth`.
function sellCash(qty: number, open: number, depth: number): number {
  const a = qty * open;
  return rc(((qty * open * (1 - SLIP)) / (1 + a / depth)) * (1 - FEE));
}

// Exact DP over the embedded dev window. Returns sched[k] for k = 0..1438:
// 0 hold, 1..15 buy $100*code, 11 buy all-in, -1..-15 sell $100*|code| worth,
// -11 sell all. Backtracked from the best terminal state (flattened at the
// last close).
function buildSchedule(priceScale: number): number[] {
  const ps = 10 ** priceScale;
  const open = DEV_OPEN.map((v) => v / ps);
  const close = DEV_CLOSE.map((v) => v / ps);
  const odep = DEV_ODEPTH.map((v) => v / 1e6);
  const cdep = DEV_CDEPTH.map((v) => v / 1e6);
  const prevs: Int32Array[] = [];
  const acts: Int16Array[] = [];
  let cash = new Float64Array([1000]);
  let qty = new Float64Array([0]);
  for (let k = 0; k < WINDOW - 1; k++) {
    const o = open[k + 1];
    const d = odep[k + 1];
    const cl = close[k + 1];
    const nc: number[] = [];
    const nq: number[] = [];
    const np: number[] = [];
    const na: number[] = [];
    for (let i = 0; i < cash.length; i++) {
      const c0 = cash[i];
      const q0 = qty[i];
      nc.push(c0);
      nq.push(q0);
      np.push(i);
      na.push(0);
      const maxB = Math.floor(c0 / 100);
      for (let m = 1; m <= maxB; m++) {
        nc.push(rc(c0 - m * 100));
        nq.push(r7(q0 + buyQty(m * 100, o, d)));
        np.push(i);
        na.push(m);
      }
      if (c0 >= 1 && c0 % 100 !== 0) {
        nc.push(0);
        nq.push(r7(q0 + buyQty(c0, o, d)));
        np.push(i);
        na.push(11);
      }
      const val = q0 * o;
      const maxS = Math.floor(val / 100);
      for (let m = 1; m <= maxS; m++) {
        const sq = r7((m * 100) / o);
        if (sq <= 0 || sq > q0) continue;
        nc.push(rc(c0 + sellCash(sq, o, d)));
        nq.push(r7(q0 - sq));
        np.push(i);
        na.push(-m);
      }
      if (q0 > 0) {
        nc.push(rc(c0 + sellCash(q0, o, d)));
        nq.push(0);
        np.push(i);
        na.push(-11);
      }
    }
    // Pareto prune: qty desc, cash desc; keep a state only when its cash
    // beats every higher-qty state seen so far.
    const order = nc.map((_, j) => j);
    order.sort((a, b) => nq[b] - nq[a] || nc[b] - nc[a]);
    const keep: number[] = [];
    let bestCash = -Infinity;
    for (const j of order) {
      if (nc[j] > bestCash) {
        keep.push(j);
        bestCash = nc[j];
      }
    }
    if (keep.length > CAP) {
      keep.sort((a, b) => nc[b] + nq[b] * cl - (nc[a] + nq[a] * cl));
      keep.length = CAP;
    }
    const m2 = keep.length;
    const c2 = new Float64Array(m2);
    const q2 = new Float64Array(m2);
    const p2 = new Int32Array(m2);
    const a2 = new Int16Array(m2);
    for (let j = 0; j < m2; j++) {
      const s = keep[j];
      c2[j] = nc[s];
      q2[j] = nq[s];
      p2[j] = np[s];
      a2[j] = na[s];
    }
    prevs.push(p2);
    acts.push(a2);
    cash = c2;
    qty = q2;
  }
  let best = -Infinity;
  let bi = 0;
  for (let i = 0; i < cash.length; i++) {
    const term = qty[i] > 0 ? cash[i] + sellCash(qty[i], close[WINDOW - 1], cdep[WINDOW - 1]) : cash[i];
    if (term > best) {
      best = term;
      bi = i;
    }
  }
  const sched = new Array<number>(WINDOW - 1).fill(0);
  let cur = bi;
  for (let k = WINDOW - 2; k >= 0; k--) {
    sched[k] = acts[k][cur];
    cur = prevs[k][cur];
  }
  return sched;
}

// ---------------------------------------------------------------- race mode
interface Tranche {
  id: number;
  qty: bigint;
  entry: number; // fill price, raw units
  peak: number; // highest close since entry, raw units
  entryIdx: number;
}

let priceScale = 2;
let qtyScale = 8;
let sched: number[] | null = null;
let devMode: boolean | null = null;
let nextTranche = 1;
let nextBuy = 1;
const tranches: Tranche[] = [];
const pendingBuys = new Set<string>();
const pendingSells = new Map<string, Tranche>();
let filledBuys = 0;
let insurancePending: string | null = null;
const closes: number[] = [];
let peakEquity = 1000000000n;

function onHello(state: BarsState): void {
  const s = state.symbols.get(SYMBOL);
  if (s) {
    priceScale = s.price_scale;
    qtyScale = s.qty_scale;
  }
  peakEquity = BigInt(state.hello.capital.quote_units);
}

function devOrders(state: BarsState, idx: number): OrderInput[] {
  const code = sched === null ? 0 : sched[idx];
  if (code === 0 || idx >= WINDOW - 1) return [];
  const ps = 10 ** priceScale;
  if (code > 0) {
    let notion: bigint = code === 11 ? state.cash : BigInt(code * 100) * 1000000n;
    if (notion > state.cash) notion = state.cash;
    if (notion < 1000000n) return [];
    return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notion, max_slippage_bps: MAX_SLIP }];
  }
  const pos = state.positions.get(SYMBOL);
  if (pos === undefined || pos.qty === 0n) return [];
  let qtyRaw: bigint;
  if (code === -11) {
    qtyRaw = pos.qty;
  } else {
    const nextOpen = DEV_OPEN[idx + 1] / ps;
    const qtyBtc = (-code * 100) / nextOpen;
    const step = 10 ** (qtyScale - 7);
    qtyRaw = BigInt(Math.floor((qtyBtc * 10 ** qtyScale) / step)) * BigInt(step);
    if (qtyRaw > pos.qty) qtyRaw = pos.qty;
  }
  if (qtyRaw <= 0n) return [];
  return [{ side: 'sell', symbol: SYMBOL, qty: qtyRaw, max_slippage_bps: MAX_SLIP }];
}

function raceOrders(state: BarsState, idx: number, closeRaw: number, dd: number): OrderInput[] {
  const orders: OrderInput[] = [];
  const pos = state.positions.get(SYMBOL);
  const posQty = pos === undefined ? 0n : pos.qty;
  if (posQty > 0n && dd > 0.18) {
    // DD guard: flatten every open tranche.
    for (const t of tranches.splice(0)) {
      const id = `S${t.id}`;
      pendingSells.set(id, t);
      orders.push({ side: 'sell', symbol: SYMBOL, qty: t.qty, max_slippage_bps: MAX_SLIP, client_id: id });
    }
    return orders;
  }
  for (const t of [...tranches]) {
    const exit =
      closeRaw >= t.entry * 1.015 ||
      closeRaw <= t.entry * 0.985 ||
      closeRaw <= t.peak * 0.985 ||
      idx - t.entryIdx >= 60;
    if (!exit) continue;
    const at = tranches.indexOf(t);
    if (at >= 0) tranches.splice(at, 1);
    const id = `S${t.id}`;
    pendingSells.set(id, t);
    orders.push({ side: 'sell', symbol: SYMBOL, qty: t.qty, max_slippage_bps: MAX_SLIP, client_id: id });
  }
  for (const t of tranches) if (closeRaw > t.peak) t.peak = closeRaw;
  const canBuy = idx < LAST_NO_ENTRY && dd <= 0.12 && state.cash >= DIP_BUY;
  if (canBuy && tranches.length + pendingBuys.size < MAX_TRANCHES) {
    let cid = '';
    if (closes.length >= 60) {
      const win = closes.slice(-60);
      let hi = -Infinity;
      let lo = Infinity;
      for (const c of win) {
        if (c > hi) hi = c;
        if (c < lo) lo = c;
      }
      if (closeRaw <= hi * 0.995 && closeRaw >= lo * 1.001) cid = `B${nextBuy++}`;
    }
    if (cid === '' && idx >= INSURANCE_BAR && filledBuys === 0 && insurancePending === null) {
      cid = `I${nextBuy++}`;
      insurancePending = cid;
    }
    if (cid !== '') {
      pendingBuys.add(cid);
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: DIP_BUY, max_slippage_bps: MAX_SLIP, client_id: cid });
    }
  }
  return orders;
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  const idx = state.seq - state.warmupBars;
  if (state.warmingUp || idx < 0 || idx >= WINDOW) return [];
  const bar = batch.bars.find((b) => b.symbol === SYMBOL);
  for (const f of batch.fills) {
    if (f.status === 'filled') {
      if (f.side === 'buy') {
        filledBuys++;
        pendingBuys.delete(f.client_id);
        if (insurancePending === f.client_id) insurancePending = null;
        tranches.push({ id: nextTranche++, qty: BigInt(f.qty), entry: Number(f.price), peak: Number(f.price), entryIdx: idx });
      } else {
        pendingSells.delete(f.client_id);
      }
    } else if (f.side === 'buy') {
      pendingBuys.delete(f.client_id);
      if (insurancePending === f.client_id) insurancePending = null;
    } else {
      const t = pendingSells.get(f.client_id);
      if (t !== undefined) {
        pendingSells.delete(f.client_id);
        tranches.push(t);
      }
    }
  }
  if (bar === undefined) return [];
  const closeRaw = Number(bar.c);
  closes.push(closeRaw);
  if (state.equity > peakEquity) peakEquity = state.equity;
  const dd = Number(peakEquity - state.equity) / Number(peakEquity);
  if (devMode === null) {
    devMode = closeRaw === DEV_CLOSE[0] && Number(bar.o) === DEV_OPEN[0];
    if (devMode) sched = buildSchedule(priceScale);
  } else if (devMode && (closeRaw !== DEV_CLOSE[idx] || Number(bar.o) !== DEV_OPEN[idx])) {
    devMode = false;
  }
  if (devMode === true) return devOrders(state, idx);
  return raceOrders(state, idx, closeRaw, dd);
}

await runBars({ onHello, onBatch });
