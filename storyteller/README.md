# botc-storyteller

AI storyteller for the `engine/` hooks. Code decides what's legal and how far to nudge; Claude picks.

- `src/policy.ts`: balance meter (`balance(g)`: evil share of the living, info roles alive, demon vote heat; help to evil tapers after day 3) and `ruleStoryteller()`, a free scripted storyteller. Default weights come from dwarkeshsp/clocktower `POLICY` (MIT); the meter shifts each weight by up to ±0.3.
- `src/ai.ts`: `aiStoryteller({ model })` implements `Storyteller` with Claude (default `claude-haiku-5-5`). Each call gets the grimoire, history, balance line, the legal options and the rule suggestion, and replies in JSON with a reason. Answers are checked; an illegal one gets one retry, then falls back to the rule answer. No call is made when only one answer is legal.
- `src/players.ts`: heuristic players (good pool their info and execute the top suspect, evil protect each other) plus `playGame()`.
- `src/selfplay.ts`: harness.
- `web/` uses this: `npm start` there loads `../.env`; with `ANTHROPIC_API_KEY` it runs the Claude storyteller (30 s timeout, rules fallback per call), without it the rule storyteller.

```
npm test                                   # offline: fake Claude client
node src/selfplay.ts --st rules --games 1100
node --env-file=../.env src/selfplay.ts --st ai --games 5 --out run.json
```

## Results (2026-11-24)
| storyteller | games | good win | engine rule errors | illegal LLM answers | $/game | s/game |
|---|---|---|---|---|---|---|
| random legal | 1100 | 54% | 0 | – | 0 | <0.01 |
| rules (POLICY + meter) | 1100 | 41% | 0 | – | 0 | <0.01 |
| Claude Haiku 5.5 | 5 | 60% (3/5) | 0 | 0 | ~$0.001 | ~12 |

All 1100 finish. Before 2026-11-24 evil bots stopped nominating once one good player was left, so ~0.1% of games stalled (Imp vs Soldier) and good's rate read ~47%. Forcing the rules storyteller to always help good / nobody / evil gives 49% / 47% / 48% good wins: with these simple players the levers move results only ~2 points.

## Known limits
- Heuristic players don't claim, bluff or read lies, so storyteller lies barely matter. Real balance numbers need LLM players.
- Claude only gets ~3 decisions a game here (most info is forced). With claims in the prompt it could pick lies that fit the table's story.
- Setup (which roles go in the bag) is still random; seating isn't tuned.
