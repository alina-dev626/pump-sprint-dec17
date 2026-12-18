# Harbor Lantern

![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123.svg)
![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/alina-dev626/pump-sprint-dec17/rank.svg)
![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/alina-dev626/pump-sprint-dec17/reward.svg)

Entry for the [Pump.fun 6H Paper Sprint (Dec 17)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
on [make.fun](https://make.fun). Paper money only; no real funds are traded.

## Strategy
Buy the second push, not the launch spike: coin 3min–3h old, 5–40 SOL real
reserve, price pulled back to 50–85% of peak, then broad renewed buying
(>=1.5 SOL net inflow, >=10 buyers in ~6min, short window still positive).
0.08 SOL probe, one add on confirmed winners, max 5 positions.
Exits: -7% stop, trim half at +25%, trail after +15% peak, flow-flip exit,
time caps. Tiny 0.02 SOL probes keep the 20-mint guardrail in reach.
Fully deterministic.

## Layout
- `main.ts` — the whole bot.
- `vendor/makefun-bot.ts` — make.fun replay SDK shim, vendored unmodified.
## License
MIT — see [LICENSE](LICENSE).
