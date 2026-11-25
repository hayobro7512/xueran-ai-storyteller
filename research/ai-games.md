# AI games research (task 1835)

Cost of my runs: **$1.52** total (2 games, Claude Haiku 4.5, 257 calls). Logs: `repos/clocktower/games/ours/h8-s{1,2}/transcript.md` (gitignored).
BloodArena: ideas only, no code copied (no license).

## The two repos are opposites

| | dwarkeshsp/clocktower | BloodArena |
|---|---|---|
| Storyteller | **Scripted code**, no LLM. Random "style" over all *legal* answers, weights in `state.POLICY`. | **LLM**, but only for 3 things: info for drunk/poisoned players, Spy/Recluse registration, 2-3 sentence dramatic narration. Rules/night order/votes are code. |
| Players | LLMs, one conversation per seat, JSON replies | LLMs, per-seat model, daily self-summary to fit context |
| ST goal | Neutral. Nobody steers. | **"Help evil unless evil is already far ahead"** (hard-coded in every ST prompt). |
| Use for us | Engine design, legality guarantees, player prompt | Prompt shape for ST judgment calls, Chinese terms |

**Biggest finding for our goal:** neither repo does "make it fun for everyone". Dwarkesh's ST is deliberately neutral; BloodArena's is pro-evil. Our balancing idea is new. BloodArena already feeds the ST a balance line (`存活善良 5 / 存活邪恶 2（善良小优势）`) which is exactly the hook we need; we flip the instruction.

## What to steal (ideas)

1. **Engine decides what is legal; AI only picks among legal options.** Dwarkesh: every ST decision is a `Choice` = list of all legal values + a style. "Never an impossible one (tests check)". BloodArena rejects LLM output that is not in the right format or equals the truth when it claims "false" (`isTrue` flag checked against `trueInfo`, fake Washerwoman info must name a real player). Our AI ST should return JSON from an engine-provided menu, engine validates, falls back to a scripted pick on failure.
2. **Setup-consistent misinformation.** Dwarkesh: poisoned info is false 80% of nights; the Drunk keeps one consistent false world all game; Demon bluffs never include roles ruled out by counts; "Baron" only shown if Baron in play. Players catch inconsistency fast, so false info must be a *possible world*.
3. **Give the ST the grimoire + claims.** BloodArena's ST prompt includes seating, full grimoire, who publicly claimed what, and the evil team's daily summaries. That is what lets it pick info that fits the table's story.
4. **Balance meter** (above). Make it a number we compute in code (alive good vs evil, who suspects whom), pass in, and let the AI choose the nudge. Nudges must stay legal (drunk/poisoned info, Recluse/Spy registration, which player the red herring is).
5. **Whisper / beat structure.** Dwarkesh: 6 private beats then public beats, simultaneous groups, nominations in rounds (if several nominate, one is picked at random). Fine for AI-only tables; for our friends in person only the AI-seat logic matters.
6. **Context control.** Per-day summaries (BloodArena) or dropping oldest turns but keeping setup (Dwarkesh). Needed for AI players in long games.
7. **Dwarkesh's POLICY table is a ready-made first draft of storyteller weights** (Recluse registers evil 50%, Spy evil 10%, Mayor bounce 50%, etc.). Weights are "weighted toward evil as a balancing ST would"; ours should shift with the balance meter instead.
8. BloodArena player prompt idea: short per-role strategy tips ("strong info role: don't out yourself day 1", "evil: bluff an out-of-play role"). Cheap and helps weak models.

## What I saw in 2 live games (Haiku 4.5 everywhere, 8 players, 2 private + 2 public beats, no probes)

Both: **good won, Demon executed on day 2.** 9-10 minutes and $0.71 / $0.81 each. A full 12-player Dwarkesh game with frontier models is ~$2-5 per its README; with Haiku an 8-player short game is under $1.

### Worked
- **Rules were never broken** by the scripted ST (info legal, Virgin/Saint/Soldier behaved). It never needed an LLM.
- Players track one-per-character: "Frankie nominates Gray: *You just claimed Soldier, but I'm the Soldier - and there's only one of each character in play.*" (game 1). Good deduction.
- Cross-checking whispers vs public claims catches liars. Game 1, the Imp told Alex "I'm Washerwoman, one of Casey/Drew is the Librarian" in a whisper, then repeated it in public while Drew was the real Washerwoman. Gray: "*two direct contradictions in Harper's story*". Imp executed with 7 votes.
- Dead players keep playing usefully ("Blair (dead): *The fact that I died means my read was real enough to be dangerous*").

### Failed
- **Evil AI is weak and tells on itself.** Imp whispered contradictory fake claims to different people (above). In game 2 the Imp (Casey) whispered "*Hey, it's the Imp. Let's coordinate*" to the Minion in plain words; harmless there, but shows no deception planning. Haiku evil lost both games in 2 days. For fun in our room: AI-filled evil seats will be pushovers on a small model.
- **Herd voting / echoing.** Game 2: after Casey was executed, five players voted "no, Ellis is Soldier, provably safe" with nearly identical sentences (all copied Ellis's argument). Models mostly restate what the last speaker said.
- **Panic blurting.** Gray (real Saint, game 1) claimed Soldier, got caught, then said "*I panicked and blurted Saint*" in public. Town hesitated to kill the Saint (correct), but it showed a real Saint leak. Fun, humanlike.
- **Taking info at face value.** Game 2: Fortune Teller said "Casey or Ellis is the Demon", town executed Casey immediately. Consistent with Dwarkesh's finding that Claude towns "take reported results at face value, treat early results as settled".
- Wasted engine churn: "Your nomination of X was not taken: several players nominated at once" repeated 4-6 times per round per player. Needed only for simultaneous AI turns; in person, one nominator at a time.
- Day-1 nothing happens: both games had zero deaths nights 1-2 with Haiku Imp (no kill, or Monk/Soldier protection). Slow start; a human-run table also tends to be slow, so a ST AI should be allowed to pace.

## Dwarkesh's headline numbers (read, not rerun)
560 games, 13 models, 2026: evil wins **34%**. Good has an edge, so a naive neutral ST is already slightly good-biased. Rating gaps come from **detection**, not deception. Newer models gain ~734 Elo/year. A Spy or Baron game helps good (+106/+72) vs Poisoner. This is the argument for a balance nudge: unnudged, evil loses two thirds of games even with strong AI.

## Recommendations for our build
1. **ST = code + AI judgment slots**, exactly like Dwarkesh's `Choice` but with the AI (not a random style) picking among legal values, given grimoire + claims + balance meter. Fall back to the scripted weights if the AI errors.
2. Start from his `POLICY` weights; make the balance meter shift them (e.g. evil losing: Spy registers good more, poisoned info false more; evil winning: truer info to good).
3. Keep the ST prompt short, JSON with a `reason` field (BloodArena style) and log the reason for debugging.
4. For AI players filling seats: use a mid-size model with the role tip table and daily summaries; Haiku is cheap but plays evil badly and echoes. Test Sonnet before deciding.
5. Not done: no game with Sonnet, no game where the ST is an LLM (needs our engine first), no Chinese-prompt game. BloodArena's own results were not rerun (needs several provider keys).
