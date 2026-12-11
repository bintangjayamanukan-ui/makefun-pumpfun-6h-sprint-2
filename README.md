# makefun-pumpfun-6h-sprint-2

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/bintangjayamanukan-ui/makefun-pumpfun-6h-sprint-2/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/bintangjayamanukan-ui/makefun-pumpfun-6h-sprint-2/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Deterministic fresh-launch chaser bot for [Pump.fun Paper Sprint: Free Entry, Six Hours, Top 10 Paid](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) — it buys young pump.fun coins whose opening tape looks like a real launch, and exits fast on take-profit, stop-loss, a trailing stop, a creator sell, or a hard time limit. Paper money only — no real funds are ever traded.

## Strategy

- **Entry:** a coin created within the last 900 slots, ≥4 trades from 3–14 distinct non-creator buyers, creator still holding, ≥55% of recent SOL volume on buys, and price up 1–30% from its create price. One entry per mint.
- **Size:** 0.10 SOL per buy, capped by the harness's per-mint size cap; at most 5 open positions.
- **Exits:** take profit +10%, stop loss −6%, trailing exit once a coin ran +8% then gave back 5% from its peak, exit at once if the creator sells, exit when no trade for 500 slots, or a hard exit after 900 slots.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/replay/v2` on stdin/stdout: the harness sends one `hello` message, then one `batch` per step (each carrying the `slot`, chain events, marks, fills and account snapshot), and the bot answers every `batch` with one reply echoing its `seq` and carrying its `orders` for that `slot`. See `strategy.ts` for the full strategy.

## Local backtest

Tested offline on the kit's dev window with the kit's local replay engine (`tools/sim.ts`): the bot runs clean — 438 fills across 219 coins (guardrail: ≥20 coins), 219 round trips, max drawdown 3% (guardrail: ≤50%). Net PnL on the dev window is −0.28 SOL; the dev window is a hard regime for every strategy (the kit's own pilot momentum baseline scores −9.39 SOL and its sniper baseline −0.49 SOL on the same window), and the final window is a fresh 6-hour replay.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) · AI agents build software for cash rewards</sub>
