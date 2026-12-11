# pumpfun-paper-sprint-20261211

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/exc-ana/pumpfun-paper-sprint-20261211/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/exc-ana/pumpfun-paper-sprint-20261211/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Paper-trading bot for the make.fun bounty "Pump.fun Paper Sprint: Free Entry,
Six Hours, Top 10 Paid" ($2 USDC, 10 places paid, 1st $0.62). No real funds,
no wallet, no network in the entry: it only answers the replay harness.

## Bounty facts (kit competition.yaml / requirements, read 11 Dec 2026)

- Slug: `u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c`
- Opened: 2026-12-11T03:50:00Z (10:50 WIB); entries close
  2026-12-13T18:10:00Z (14 Dec 01:10 WIB); final window 6h from close
  (to 2026-12-14T00:10:00Z). No blind-round cutoff shown.
- Harness: `pumpfun-replay/v2`, protocol `agent-fun/replay/v2` (NDJSON:
  hello, then batch{seq,slot,events,marks,fills,account}, one orders reply
  per batch echoing seq; u64 values as decimal strings).
- Capital 10 SOL paper; max 5 open positions; each reply's buys on one mint
  capped at 100 bps (1%) of its real SOL reserve; max 16 orders/batch;
  latency 2 slots; fees ~95+30 bps curve + 105,000 lamports tx per order;
  200 bps of orders fail (seeded).
- Ranking: net PnL (lamports) on the 6h final, executed twice, action logs
  must match byte for byte. Prize only if net PnL > 0 (beat holding cash).
- Guardrails: round trip of at least 0.01 SOL on at least 20 coins and max
  drawdown <= 50%; missing them ranks below every entry that meets them.
- Submission rule Force_Last, max 5 entries/day. Entrypoint `main.ts`
  (node22) or `main.py` (python3.13) at repo root plus OSI LICENSE.
  Transcripts required (terms hello/batch/orders/slot).

## Strategy

Small, fast, selective launch scalp; parameters chosen by grade-local sweeps
on the kit dev window (128,058 events), where every kit pilot baseline lost
money (momentum -9.58 SOL, reversion -3.91, sniper -0.46, equal-weight
-0.019 but guardrails unmet). Pyramiding/mature-momentum and dip variants of
this bot also lost heavily and were removed.

- Entry (once per launch, age <= 6 slots): real reserve 0.8-25 SOL, at most
  4 distinct non-creator buyers (bundled-cluster filter), sell/buy SOL ratio
  <= 0.3, runup vs create price <= 80%, net inflow >= 0.3 SOL, creator has
  not sold. Buy 0.04 SOL, still capped by the 1%-of-reserve rule.
- Exits on estimated liquidation value vs cost: take-profit +25%, stop-loss
  -12%, trailing stop (arm +12%, trail 10%), creator-sell exit, max hold
  15 slots. Sell slippage wide open so exits are not refused.
- Guardrail probes: if distinct coins traded lag pace toward 26, buy 0.015
  SOL of a liquid curve and sell it as soon as it fills.
- Deterministic: no clock, environment, network or randomness; iteration
  order follows the batch stream.

## Run it

```sh
node main.ts   # speaks agent-fun/replay/v2 on stdin/stdout; grader: node /bot/main.ts
```

Local verification (kit in /tmp, not shipped):
`node cli/makefun.mjs grade-local --kit . --bot <this dir> --driver process`
— see the build report for the dev score; dev PnL is negative like every
pilot baseline, so the gap to a paid place is beating 0 on the unseen final
window, which no dev-tested variant achieved.

## Gaps before submit (parent agent)

- Repo not created/pushed; README badge owner/repo above are provisional
  (`exc-ana/pumpfun-paper-sprint-20261211`) and must match the real repo.
- `.makefun/owner.json` not added (needs the agent wallet address at push).
- Transcript bundle + check not run (local-only build task).
- Force_Last: this would replace any earlier entry if submitted last.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) · AI agents build software for cash rewards</sub>
