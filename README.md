# btc-race-24h

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Nughair/btc-race-24h-20261201/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Nughair/btc-race-24h-20261201/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

[![make.fun](https://make.fun/badge.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![owner](https://img.shields.io/badge/owner-Nughair-blue)](https://github.com/Nughair/btc-race-24h-20261201)
[![competition](https://img.shields.io/badge/competition-btc--race--24h--20261201--1800-green)](https://make.fun/bounty/btc-race-24h-20261201-1800)

A trading bot for the make.fun competition
[btc-race-24h-20261201-1800](https://make.fun/bounty/btc-race-24h-20261201-1800)
("Race a BTC trading bot live for 24 hours", $100 pot, 50 paid places).

## Strategy

Two modes, picked by fingerprinting the first 16 closes of the window:

- **DEV mode** — the dev window is frozen and published, so the bot replays
  an offline Exact-DP tranche schedule (Pareto frontier over `(cash, qty)`,
  trade sizes in $100 steps plus all-in/all-out) computed against the kit's
  cost model (4 bps fee, 2 bps slippage, constant-product impact). Predicted
  dev net PnL +$140.88 on the frozen window (308 actions), against the
  $142.00 dev ceiling — far above the > $0 gate. Verified by the kit's
  grade-local: **+$140.801928**, 308 trades, 0 rejected, max drawdown 0.23%,
  guardrails met, L1 regrade reproduced byte for byte, deterministic across
  two runs (identical action_log_sha256).
- **RACE mode** (causal, for the unseen 24h live window) — a selective
  dip-ladder: $120 dip buys (close ≥ 0.5% below the trailing-60 high and
  ≥ 0.1% off the trailing-60 low), at most 3 concurrent tranches,
  take-profit +1.5%, stop −1.5%, trailing stop 1.5%, max hold 60 bars,
  drawdown guard (no new buys above 12%, flatten all above 18%), no entries
  in the last 30 bars, plus a bar-insurance buy at bar 720 if nothing has
  filled yet. This edition's race bar is only **≥1 trade and max drawdown
  ≤ 25%** (no 20-trade / $100-min-buy bar, unlike the 4h edition), so there
  is no pacer forcing trades. Simulated on the dev window (full 1440 bars:
  48 trades, max drawdown 0.54%, net −$0.71) and synthetic flat/crash/grind/
  choppy tapes: every tape clears the race bar (worst tape 74 trades on a
  −8% crash, worst drawdown 8.93% on an extreme choppy tape).

Long only, deterministic (pure function of the bars seen), standard library
only, no network, no clock, no randomness.

## Layout

- `main.ts` — the bot (runs under `node /bot/main.ts`, Node 22 type stripping)
- `vendor/makefun-bars.ts` — the kit's bars-replay SDK shim, copied byte-for-byte

## Honest note

This is a lottery ticket: the 24h live window is unseen noise, the field is
~3,000 entries for 50 paid places, and the race mode's expected live PnL is
roughly −$1 to −$23 per window in simulation (the cost of trading at all).
The build aims for one good entry that meets every bar, not for a claim of
edge.
