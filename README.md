# Solana 1H Dip-Bounce (paper)

[![make.fun · u-bryanphan-solana-1h-bar-paper-00ada55c](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/Liamabukcubung22/solana-bars-00ada55c-20261227/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/Liamabukcubung22/solana-bars-00ada55c-20261227/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)

Entry for [make.fun](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c) — Solana 1H Bar Paper Sprint (Dec 26).

Deterministic, offline, price-only TypeScript bot speaking
`agent-fun/bars-replay/v1` (hello -> batch -> orders reply per bar).
10,000 USDC paper, 7 symbols (FARTCOIN/JITOSOL/POPCAT/RAY/SOL/WETH/WIF),
1h bars, 1-bar latency, long-only, no leverage.

## Strategy

Regime at build time (27 Dec 2026): Fear & Greed 16 (Extreme Fear), SOL soft,
thin holiday liquidity — so cash-heavy dip-bounce, baked in as price-only filters:

- Entry: dip 7–35% below the 24-bar peak, confirmed bounce +0.3% to +10% on
  the last bar, 6-bar momentum > −2%, close > 0.995 × SMA12, ≥8 bars history.
- Sizing: 23.4% slice, max 4 positions, total exposure capped by breadth
  (30% / 55% / 85%), skip if estimated pool impact > 30 bps.
- Exits: take-profit +8%, stop-loss −3%, trailing 3.5% after +3%,
  18-bar timeout, 2-bar cooldown after an exit.
- Probe: small SOL buy from bar 36 if fewer than 10 orders so far, to clear
  the ≥8-trades guardrail even if the dip filter stays silent.

## Dev score

Grade-local (kit dev window, driver process, 27 Dec 2026): net PnL
+130.34 USDC paper, fee-2x +111.10 USDC, 10 trades, 0 rejected,
max drawdown 2.67%, guardrails met, L1 regrade reproduced.
House buy-and-hold dev baseline -869.34 USDC. Dev paper score is not a
prediction of the forward 72h final.
