# AI fill-in players (task 1851)

Code: `players/` (TypeScript, implements engine `Agents`; engine untouched). Run: `cd players && node --env-file=../.env run.ts MODEL SEED [N=7] [MAXDAYS=5] [en|zh]`. Transcripts go to `players/runs/` (gitignored).

## Design
- Stateless per call: prompt is rebuilt from the seat's private events, public history, a claims table (code flags CONFLICT when two players claim the same role), the seat's own notes, its suspicion table and today's chat.
- Role tips per role (`tips.ts`). Daily private summary per living seat returns `{notes, suspicion}` and feeds the next day.
- Anti-echo: a line is dropped if >70% word overlap with the last 6 chat lines.
- Evil: the Demon plans once (`planEvil`), giving each evil seat a distinct bluff role plus fake info, shared with Minions.
- Day: 2 talk rounds, nominations (cap 2/day), defence, sequential votes, then summaries.

## Results (7 players, random-legal storyteller, small sample)
| Model | Seed | Result | Cost | Notes |
|---|---|---|---|---|
| Haiku 4.5 | 1 | evil won, day 3 | $0.17 | bluffs consistent |
| Sonnet 5.5 | 1 | evil won, day 5 | $0.72 | only 2 nominations |
| Sonnet 5.5 | 2 (before fix) | stalled, 0 nominations in 6 days | $0.72 | bug below |
| Sonnet 5.5 | 2 (after fix) | good won (Mayor, day 3) | $0.60 | 11 nomination lines |
| Haiku 5.5 | 2 | evil won, day 4 | $0.45* | 10 unparsable replies |

*Haiku 5.5 price assumed $1/$5 per M tokens (same as 4.5); check real price. Evil won 3 of 4 finished games. Too few games to call it a rate.

## The "never nominates" bug
Not model passivity. The nomination call had `max_tokens` 300 and Sonnet's reply was cut off before the closing `}`, so JSON parsing failed and the seat passed. Log showed `nomination think: NO JSON` for most seats. Fix: all day-call caps raised to 700. Lesson: log parse failures, and size token caps for the chattiest model.

## Findings
- Sonnet plays more carefully and costs about 4x Haiku 4.5 per game. Haiku evil plays well enough once the plan is handed to it.
- Prompting good to nominate "almost every day" is needed, or the Demon wins by attrition.
- Haiku 5.5 still has parse failures (10 in one game); needs bigger caps or a retry on bad JSON (not built).
- Not done: Chinese-prompt game, human-in-the-loop test, retry on bad JSON.

## Task 1868: AI seats in the phone app
- Table screen (lobby) has "+ AI 玩家" / "− AI". Needs `ANTHROPIC_API_KEY`; model via `AI_MODEL` (default `claude-haiku-5-5`). Names are Chinese, seats marked 🤖.
- Night: an AI seat picks inside its normal fixed slot (`brain.choose`, raced against 85% of `SLOT_MS`, random fallback), so slot length never reveals roles. Nothing is shown on any phone for it.
- Day: AI seats speak Chinese on the table screen (5s apart, `AI_GAP_MS`), then nominate (max 2/day), defend, and raise hands in the normal vote. Humans talk aloud; AI cannot hear them, only sees public events and AI chat. Humans press "end day" as before.
- Bad JSON now retries once with double the token cap.
- Tests: `web/test/ai.ts` (stub brain, no API calls) plus the old smoke test; both pass (`npm test`).
- Chinese headless game (Haiku 5.5, seed 3, 7 players): evil won day 3, $0.54, 122 calls, 0 unparsable replies. Chinese read naturally; evil kept its bluffs (Imp "Soldier", Spy "Fortune Teller").
- Not tested live: a real phone game with AI seats and a real key.
