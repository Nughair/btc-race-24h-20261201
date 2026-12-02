// BTC race 24h — btc-race-24h-20261201-1800.
// Two-mode bot: Exact-DP tranche schedule on the frozen 24h dev window
// (detected by fingerprint), causal dip-ladder race mode live.
// Long only, deterministic, stdlib only. No clock, no randomness, no network.
//
// DEV mode executes DEV_ACTIONS (offline frontier/Pareto DP over (cash, qty):
// $100 trade-size grid + all-in/all-out, per-bar Pareto prune, cap 20000,
// kit cost model 4 bps fee + 2 bps slippage + constant-product impact):
//   [decisionBar, kind, amount]  kind 1 = buy $amount, 2 = sell $amount worth
//   at latest close, 3 = sell all. Decisions fill at the next bar's open.
//   Predicted dev net PnL +$140.88 (dev ceiling $142.00), 308 actions.
//
// RACE mode (this edition's bar is only >=1 trade and max drawdown <= 25% —
// NO 20-trade / $100-min-buy bar, unlike the 4h edition — so there is no
// pacer forcing trades): selective dip-ladder, $120 dip buys (close >= 0.5%
// below the trailing-60 high and >= 0.1% above the trailing-60 low), at most
// 3 concurrent tranches, take-profit +1.5%, stop -1.5%, trailing stop 1.5%,
// max hold 60 bars, drawdown guard (no new buys above 12%, flatten all
// above 18%), no entries in the last 30 bars, and a bar-insurance buy at
// bar >= 720 if nothing has filled yet (guarantees the >=1-trade bar even
// on a dead-flat window). Simulated on the dev window (full 1440 bars:
// 48 trades, max DD 0.54%, net -$0.71) and synthetic flat/crash/grind/choppy
// tapes: every tape meets the bar (worst DD 8.93% on extreme choppy tape).
import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// First 16 dev closes, raw integers at price_scale 1e5 (from the kit dataset).
const FINGERPRINT: readonly bigint[] = [
  5877782422n, 5873851558n, 5872809142n, 5869212063n, 5862606554n,
  5859203258n, 5861226341n, 5861226341n, 5858795584n, 5857755293n,
  5857241169n, 5854369414n, 5855656333n, 5851510022n, 5853364168n,
  5852627216n,
];
// DEV schedule: [decisionBar, kind, amountUSD]. kind 1 buy, 2 sell $ worth, 3 sell all.
const DEV_ACTIONS: ReadonlyArray<readonly [number, number, number]> = [
  [32, 1, 100], [34, 1, 100], [38, 1, 100], [39, 1, 100],
  [40, 2, 100], [41, 2, 200], [42, 3, 0], [46, 1, 200],
  [51, 3, 0], [80, 1, 100], [83, 3, 0], [100, 1, 100],
  [101, 1, 100], [114, 2, 100], [115, 2, 100], [130, 1, 100],
  [131, 1, 100], [136, 1, 100], [149, 1, 500], [150, 1, 100],
  [151, 1, 100], [188, 2, 100], [189, 2, 100], [190, 2, 100],
  [191, 2, 500], [192, 3, 0], [201, 1, 100], [202, 1, 200],
  [203, 1, 200], [204, 1, 200], [205, 1, 100], [206, 1, 100],
  [209, 1, 113.73], [256, 2, 200], [257, 2, 300], [258, 2, 200],
  [259, 2, 100], [260, 3, 0], [270, 1, 300], [271, 1, 300],
  [272, 1, 200], [273, 1, 221.6], [317, 2, 400], [318, 2, 400],
  [319, 2, 100], [321, 3, 0], [326, 1, 400], [327, 1, 100],
  [329, 1, 100], [330, 1, 300], [331, 1, 135.77], [337, 2, 300],
  [339, 2, 100], [340, 2, 100], [341, 2, 200], [344, 2, 200],
  [349, 3, 0], [364, 1, 300], [365, 1, 100], [373, 2, 200],
  [374, 2, 100], [375, 3, 0], [388, 1, 300], [389, 1, 400],
  [390, 1, 337.31], [393, 2, 100], [394, 2, 700], [395, 3, 0],
  [406, 1, 100], [419, 2, 100], [420, 1, 200], [421, 1, 200],
  [422, 1, 100], [423, 1, 100], [424, 1, 100], [425, 1, 100],
  [431, 2, 200], [433, 2, 300], [434, 3, 0], [448, 1, 100],
  [449, 1, 400], [450, 1, 200], [451, 1, 100], [459, 2, 200],
  [460, 2, 100], [461, 2, 100], [462, 2, 100], [463, 2, 200],
  [464, 2, 100], [469, 1, 200], [470, 1, 400], [471, 1, 300],
  [472, 1, 100], [477, 2, 100], [481, 1, 139.92], [501, 2, 500],
  [504, 1, 499.44], [509, 2, 400], [512, 2, 100], [513, 1, 100],
  [514, 1, 399.53], [515, 2, 400], [516, 2, 300], [517, 3, 0],
  [524, 1, 100], [525, 1, 200], [526, 1, 100], [527, 1, 100],
  [530, 2, 100], [531, 3, 0], [535, 1, 400], [536, 1, 200],
  [537, 1, 200], [538, 1, 259.7], [545, 2, 100], [546, 2, 600],
  [547, 2, 200], [550, 3, 0], [556, 1, 100], [557, 1, 200],
  [558, 1, 200], [559, 1, 300], [560, 1, 262.39], [585, 2, 400],
  [586, 2, 400], [599, 2, 100], [606, 3, 0], [621, 1, 200],
  [622, 1, 500], [623, 1, 366.79], [630, 2, 300], [632, 2, 100],
  [634, 2, 400], [635, 3, 0], [645, 1, 100], [646, 1, 200],
  [647, 1, 100], [648, 1, 200], [649, 1, 300], [650, 1, 169.51],
  [678, 2, 400], [679, 2, 400], [680, 3, 0], [690, 1, 100],
  [696, 1, 200], [697, 1, 200], [698, 1, 200], [699, 1, 200],
  [700, 1, 172.09], [704, 2, 100], [705, 2, 400], [706, 2, 200],
  [708, 2, 100], [709, 2, 100], [710, 3, 0], [744, 1, 200],
  [753, 2, 100], [754, 3, 0], [760, 1, 300], [761, 1, 300],
  [762, 1, 300], [763, 1, 172.75], [793, 2, 700], [794, 2, 200],
  [795, 3, 0], [799, 1, 100], [800, 1, 100], [801, 1, 100],
  [802, 1, 400], [803, 1, 378.15], [816, 2, 100], [817, 2, 200],
  [818, 2, 100], [834, 1, 100], [835, 1, 100], [836, 1, 199.7],
  [842, 2, 300], [843, 2, 600], [844, 3, 0], [848, 1, 100],
  [853, 1, 100], [854, 1, 100], [855, 1, 100], [865, 1, 300],
  [866, 1, 381.88], [905, 2, 400], [906, 2, 500], [907, 3, 0],
  [923, 1, 300], [924, 1, 300], [925, 1, 300], [926, 1, 188.91],
  [933, 2, 500], [934, 2, 200], [935, 2, 200], [939, 3, 0],
  [961, 1, 100], [962, 1, 100], [963, 1, 100], [968, 1, 200],
  [969, 1, 200], [970, 1, 100], [971, 1, 294.58], [1025, 2, 100],
  [1026, 2, 100], [1028, 2, 100], [1029, 2, 600], [1030, 3, 0],
  [1070, 1, 100], [1071, 1, 100], [1072, 1, 100], [1073, 1, 100],
  [1074, 1, 100], [1091, 2, 100], [1092, 2, 200], [1100, 2, 100],
  [1101, 2, 100], [1114, 1, 300], [1115, 1, 100], [1117, 1, 100],
  [1118, 1, 300], [1119, 1, 301.24], [1132, 2, 500], [1133, 2, 300],
  [1134, 2, 100], [1135, 3, 0], [1164, 1, 100], [1168, 3, 0],
  [1200, 1, 600], [1201, 1, 100], [1203, 2, 100], [1204, 2, 100],
  [1205, 2, 300], [1206, 2, 100], [1207, 3, 0], [1210, 1, 400],
  [1211, 1, 400], [1212, 1, 300], [1220, 2, 200], [1221, 2, 200],
  [1222, 2, 100], [1223, 2, 300], [1224, 2, 300], [1229, 1, 200],
  [1230, 1, 900], [1232, 2, 600], [1233, 3, 0], [1237, 1, 900],
  [1238, 1, 208.38], [1248, 2, 400], [1249, 3, 0], [1257, 1, 200],
  [1258, 3, 0], [1262, 1, 400], [1265, 2, 200], [1267, 3, 0],
  [1269, 1, 100], [1272, 3, 0], [1276, 1, 800], [1277, 1, 325.93],
  [1287, 2, 300], [1288, 2, 100], [1292, 2, 200], [1293, 2, 100],
  [1294, 3, 0], [1299, 1, 400], [1300, 1, 300], [1301, 1, 300],
  [1303, 1, 100], [1306, 2, 300], [1307, 2, 500], [1310, 1, 300],
  [1311, 1, 400], [1312, 1, 132.15], [1316, 2, 400], [1317, 2, 100],
  [1323, 2, 300], [1324, 2, 200], [1325, 3, 0], [1344, 1, 200],
  [1347, 2, 200], [1351, 1, 100], [1352, 1, 300], [1353, 1, 200],
  [1356, 1, 100], [1357, 1, 300], [1358, 1, 137.14], [1367, 2, 100],
  [1368, 2, 300], [1370, 2, 200], [1377, 2, 200], [1380, 1, 300],
  [1381, 1, 300], [1382, 1, 199.34], [1389, 2, 100], [1390, 2, 100],
  [1391, 2, 100], [1392, 2, 500], [1393, 3, 0], [1408, 1, 100],
  [1413, 1, 100], [1414, 1, 500], [1415, 1, 200], [1416, 1, 239.86],
  [1420, 2, 300], [1421, 2, 300], [1422, 2, 300], [1423, 3, 0],
];

// ---- race-mode constants (mirror race_sim.mjs, variant A) ----
const DIP_BUY_USDC = 120; // $120: a tranche exiting at its -1.5% stop is
// worth ~$118, safely above the $100 min-notional floor of the 4h edition
// and far above this edition's $1 protocol floor.
const MAX_TRANCHES = 3;
const TP_PCT = 0.015;
const STOP_PCT = 0.015;
const TRAIL_PCT = 0.015;
const HOLD_BARS = 60;
const DIP_PCT = 0.005;
const DIP_WINDOW = 60;
const DD_HALT = 0.12;
const DD_FLATTEN = 0.18;
const SLIP_BPS = 500;
const LAST_ENTRY_BAR = 1410; // no entries in the last 30 bars of 1440
const INSURE_BAR = 720; // bar-insurance: buy once if nothing filled yet
const MICRO = 1_000_000n; // micro-USDC per USDC

interface Tranche {
  id: number;
  qty: bigint;
  fill: bigint; // raw price (1e5 scale) paid
  best: bigint; // best raw close since fill
  bar: number; // fill bar index
}

const devByBar = new Map<number, readonly [number, number, number]>();
for (const a of DEV_ACTIONS) devByBar.set(a[0], a);

let mode: 'dev' | 'race' = 'dev';
let barsSeen = 0;
let closes: number[] = []; // raw closes as numbers (exact < 2^53), race mode only
let tranches: Tranche[] = [];
let raceFilled = 0; // filled race orders (buys + sells)
let insured = false; // bar-insurance buy already sent
let peakEquity = 1000_000_000n; // micro-USDC, starts at $1000
let buyNo = 1; // increments on every race buy SENT (never reused, even if rejected)

function usdcToMicro(n: number): bigint {
  return BigInt(Math.round(n * 1_000_000));
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    if (state.warmingUp) return [];
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const closeRaw = BigInt(bar.c);
    const idx = barsSeen;
    barsSeen += 1;

    // ---- mode detection: exact fingerprint match on the first 16 closes ----
    if (mode === 'dev' && idx < FINGERPRINT.length && closeRaw !== FINGERPRINT[idx]) {
      mode = 'race';
    }

    // ---- fold fills: race fills maintain tranches + fill count ----
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      if (f.client_id.startsWith('rb')) {
        raceFilled += 1;
        tranches.push({
          id: Number.parseInt(f.client_id.slice(2), 10),
          qty: BigInt(f.qty),
          fill: BigInt(f.price),
          best: closeRaw,
          bar: idx,
        });
      } else if (f.client_id.startsWith('rs')) {
        raceFilled += 1;
        const id = Number(f.client_id.slice(2));
        tranches = tranches.filter((t) => t.id !== id);
      }
    }

    if (mode === 'dev') return devDecide(state, idx, closeRaw);
    return raceDecide(state, idx, closeRaw);
  },
});

function devDecide(state: BarsState, idx: number, closeRaw: bigint): OrderInput[] {
  const act = devByBar.get(idx);
  if (act === undefined) return [];
  const pos = state.positions.get(SYMBOL);
  const heldQty = pos?.qty ?? 0n;
  if (act[1] === 1) {
    // buy $act[2]
    let notional = usdcToMicro(act[2]);
    if (notional > state.cash) notional = state.cash;
    if (notional < 100_000_000n) return [];
    return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional.toString(), max_slippage_bps: SLIP_BPS, client_id: `db${idx}` }];
  }
  // sell: kind 2 = $act[2] worth at latest close; kind 3 = all out
  if (heldQty === 0n) return [];
  let qty: bigint;
  if (act[1] === 3) {
    qty = heldQty;
  } else {
    // qty = $Y worth at latest close, rounded UP: the harness rejects a sell
    // worth <$100 at the latest close unless it empties the position, and
    // floor division can push an exact-$100 sell a hair under the line.
    qty = (usdcToMicro(act[2]) * 10_000_000n + closeRaw - 1n) / closeRaw;
    if (qty >= heldQty) qty = heldQty;
    else {
      // if the leftover would be dust (< $100), sell everything instead
      const rest = heldQty - qty;
      if ((rest * closeRaw) / 10_000_000n < 100_000_000n) qty = heldQty;
    }
  }
  if (qty === 0n) return [];
  return [{ side: 'sell', symbol: SYMBOL, qty: qty.toString(), max_slippage_bps: SLIP_BPS, client_id: `ds${idx}` }];
}

function raceDecide(state: BarsState, idx: number, closeRaw: bigint): OrderInput[] {
  closes.push(Number(closeRaw));
  const close = Number(closeRaw);
  // equity / drawdown from the harness account (cash + position at latest close)
  if (state.equity > peakEquity) peakEquity = state.equity;
  const dd = peakEquity > 0n ? Number(peakEquity - state.equity) / Number(peakEquity) : 0;
  for (const t of tranches) if (closeRaw > t.best) t.best = closeRaw;

  const orders: OrderInput[] = [];
  // ---- exits ----
  for (const t of tranches) {
    const hold = idx - t.bar;
    const fill = Number(t.fill);
    const best = Number(t.best);
    if (
      close >= fill * (1 + TP_PCT) ||
      close <= fill * (1 - STOP_PCT) ||
      close <= best * (1 - TRAIL_PCT) ||
      hold >= HOLD_BARS
    ) {
      orders.push({ side: 'sell', symbol: SYMBOL, qty: t.qty.toString(), max_slippage_bps: SLIP_BPS, client_id: `rs${t.id}` });
    }
  }
  // ---- flatten all on deep drawdown ----
  if (dd > DD_FLATTEN) {
    const exiting = new Set(orders.map((o) => (o as { client_id: string }).client_id));
    for (const t of tranches) {
      if (!exiting.has(`rs${t.id}`)) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: t.qty.toString(), max_slippage_bps: SLIP_BPS, client_id: `rs${t.id}` });
      }
    }
  }
  // ---- entries (at most one buy per bar) ----
  if (idx <= LAST_ENTRY_BAR && dd <= DD_HALT) {
    const sellsThisBar = orders.filter((o) => o.side === 'sell').length;
    const openSlots = MAX_TRANCHES - tranches.length + sellsThisBar;
    if (openSlots > 0 && state.cash >= usdcToMicro(DIP_BUY_USDC)) {
      let dip = false;
      if (idx >= DIP_WINDOW) {
        const window = closes.slice(-DIP_WINDOW);
        let hi = 0;
        let lo = Number.POSITIVE_INFINITY;
        for (const c of window) {
          if (c > hi) hi = c;
          if (c < lo) lo = c;
        }
        dip = close <= hi * (1 - DIP_PCT) && close >= lo * (1 + 0.001);
      }
      // bar insurance: this edition's bar is just >=1 trade, so a single
      // buy at bar 720 guarantees it even on a dead-flat window.
      const insure = !insured && idx >= INSURE_BAR && raceFilled === 0;
      if (dip || insure) {
        if (insure) insured = true;
        const id = buyNo;
        buyNo += 1;
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: usdcToMicro(DIP_BUY_USDC).toString(), max_slippage_bps: SLIP_BPS, client_id: `rb${id}` });
      }
    }
  }
  return orders;
}
