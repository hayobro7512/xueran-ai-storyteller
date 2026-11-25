# Storyteller craft (Trouble Brewing / 暗流涌动) — task 1834

Sources: BotC wiki Storyteller_Advice; Bakery by the Clocktower "Game Running" + "Tone/Leadership" conventional wisdom (Ben Burns/TPI quotes); Zatu ST guide; biligame wiki 重要细节 + 酒鬼 pages; role rules from my own knowledge of TB (not re-verified online). Not reached: BASE "Yes, But Don't" / misregistration guide docs (Google Docs, not fetched), Reddit threads (search surfaced none), bilibili posts (titles only). Two official TPI blog URLs 404'd.

## Core philosophy (consistent across sources)
- Game is **unbalanced by design**; ST balances *during* play, mostly after day 1 (about half the bag is dead by day 3).
- **Good needs to get lucky once; evil must get lucky every day.** If unsure which side needs help, help neither or evil.
- Help via "invisible luck": legal choices only. Never break rules, never coach, never end the game by exploiting a rule to pick the winner.
- Best final day: 3–4 alive, still tense. Call the game early only when the losing side has no way left (e.g. 4 alive, good executes a non-Demon, no Monk/Soldier/Slayer chance).
- Taper extra help to evil as the game goes on; help given to good is hard to take back and can snowball.
- Mistakes: admit "I made a mistake" without saying what; don't "compensate" the other team; just fix missed wake-ups.
- Rulings: state ambiguous rulings once, then stay consistent (说书人的言语即是规则). "Can" ≠ "should": pick what's fun and fair.
- Never change the setup rules mid-game (add/remove Demons, Minions, Drunk).

## Decision points and heuristics

### A. Setup
1. **Player count → distribution** (5–15: townsfolk/outsiders/minions/demon, fixed table). Baron adds +2 outsiders (−2 townsfolk).
2. **Which roles go in the bag.** Heuristic: first games/new players = simpler mix, include info roles; avoid piling on Outsiders that hurt good. Scarlet Woman is a good safety net for new/learning Demons (one Imp mistake isn't instant loss). Drop in info diversity so day 1 isn't silent (Washerwoman/Librarian/Investigator/Chef give day-1 info).
3. **Who is the Drunk** (Drunk token replaced by a Townsfolk token in the bag). Pick which Townsfolk the Drunk "thinks" it is: avoid a role that already has a clash; prefer an info role (can feed plausible lies) over Monk/Soldier/Mayor (which just fail silently).
4. **Seating.** Matters for Empath (neighbours), Chef (evil pairs), Undertaker nothing. Heuristic: don't hard-code evil adjacent or fully separated; mild randomness, tune for balance (adjacent evil = Chef 1/Empath 1+ easy for good; separated = harder).
5. **Red herring** for Fortune Teller (which good player registers as Demon). Choose a plausible, interesting suspect (often a confident/loud-ish player or an Outsider like Saint) to keep good busy but not strangling the game.
6. **Demon bluffs** (3 good roles not in play shown to Demon). Choose roles that are *claimable* and not trivially disprovable; 3 bluffs should give evil real options (an info role + a protective/ability role).
7. **Evil knowledge on night 1:** wake Minions together, show them Demon; show Demon his Minions + bluffs. In person timing: fixed-length slots.

### B. Night info roles (give true / false / varied info)
8. **Washerwoman / Librarian / Investigator** (night 1 only): choose which two players to show and which is the correct one; Librarian can say "no outsiders". Heuristic: pick a decoy that is mid-plausible, not a strong suspect; use these to seed useful but not game-solving info. If Drunk/poisoned: show a plausible wrong pair (the "right" role may not be among them).
9. **Chef:** number of evil pairs (true, or wrong if drunk/poisoned).
10. **Empath:** 0/1/2 evil neighbours. If drunk/poisoned: pick a wrong number; occasionally give the right one so the lie isn't obvious. Account for neighbours changing as players die.
11. **Fortune Teller:** yes/no for two players. Registers yes for the Demon *and* the red herring (and misregistering Recluse). Heuristic: fixed red herring consistency.
12. **Undertaker:** role of last executed player. Spy/Recluse may register as another role (see C). Drunk/poisoned: show a plausible wrong token.
13. **Ravenkeeper** (when killed at night): shown a chosen player's role. If drunk/poisoned: wrong role, ideally one that cuts against that player's team (e.g. the role a Baron has claimed).
14. **Monk:** protection (no info). **Soldier:** safe from Demon. **Mayor:** attack redirects possible; end-of-day win if 3 alive and no execution. **Virgin:** executes a non-Townsfolk nominator. **Slayer:** one shot day ability.
15. **Butler:** master selection each night (Storyteller just records; ensure vote rule).
16. **Poisoner:** which player to poison tonight (player's choice; ST only applies it).

### C. Drunk/Poisoned false info (the core "balancing lever")
17. **Drunk/poisoned players are never told**; act exactly as sober (a drunk Monk still wakes and chooses, protection does nothing). Same effect either state; they don't cancel; abilities used while affected are wasted (once-per-game ability gone).
18. **Rule of thumb for lies:** false info should be *plausible and within what that role could receive*, and by default as harmful to the affected player's team as possible. Cover for evil's claimed bluffs.
19. **Use true info sometimes** from a drunk/poisoned player when a lie would be too obviously wrong or would break balance (good is losing → true info; good is crushing → plausible wrong info at the decisive moment).
20. **Vary** lies night to night so patterns don't give it away (wrong numbers shouldn't be monotonic).
21. **Don't give a Savant-style useless info;** give unique info (not in TB but principle).
22. **Poison timing:** the player Poisoner chooses; the ST can't redirect, but ST decides how to *use* poison (lie vs. true info).

### D. Misregistration (Spy and Recluse)
23. **Spy:** registers as good/any Townsfolk or Outsider (or Minion) per ability use. Checks: Washerwoman/Librarian/Investigator/Chef/Empath/FT/Undertaker/Ravenkeeper, plus alignment checks. Heuristic: help the weaker side; make Spy register consistently with its bluff; wiki example: if evil is behind, an executed Spy can show as Spy to the Undertaker; if the Spy claims Fortune Teller and the Ravenkeeper picks them, show a good Fortune Teller.
24. **Recluse:** may register as evil/Minion/Demon on checks (Empath, FT, Chef, Investigator, Undertaker, Ravenkeeper pick etc.) or as good. Heuristic: "might" ability, so ST uses it when the game would otherwise go flat or one side is winning; know when to register truthfully (best storytellers keep it for surprise); don't use it so often it feels like a rigged game; don't kill the Recluse via Imp kill trick as your only use.
25. **Imp attacking Recluse/Mayor/Soldier/Monk-protected:** outcomes fixed by rules; Recluse can be killed by Imp as normal.
26. **Scarlet Woman:** if Demon dies with 5+ alive, she becomes Imp; don't announce it (privately wake).

### E. Day and voting
27. **When to end the day** (call time on discussion) as a balance tool; also keep pacing: soft timer for discussion rounds.
28. **Nominations/votes:** ST enforces rules (one nomination per player per day, one nomination of each player; majority threshold ≥ half of living players; ties = no execution; Butler vote limits; dead players have one ghost vote). Simplest to keep deterministic.
29. **Slayer shot:** ST decides outcome by rule only (Demon dies if target is Demon; Recluse/Spy don't change this except rare rulings; Spy/Recluse "registers as Demon" rule is a judgement call listed in "Yes, but don't").
30. **Mayor / Virgin triggers:** deterministic by rule.
31. **Ending the game:** declare win only when conditions truly met; don't exploit.

### F. Night kill and balance
32. **Imp's kill:** player's choice, ST just resolves (Soldier safe, Monk protect, Mayor redirect, Scarlet Woman).
33. **Mayor redirect:** if Demon attacks Mayor, ST *may* choose that someone else dies. Good lever to help the weaker side (kill a Minion instead of a Townsfolk if evil is far ahead).
34. **Monk/Imp interaction when Imp suicides to pass the Demon** to a Minion: ST needs to choose which Minion (if multiple) — choose the one that maximises game fun/balance, not a random pick.

### G. Pacing and dead players
35. **Slow down** ("most mistakes come from rushing"). Fixed night length per role in our AI version (no leaks).
36. **Keep dead players involved:** they still vote once (ghost vote), talk, and can help new players. Give dead veterans coaching prompts; avoid "you're out, watch" boredom — dead players still influence by deciding where to use their last vote.
37. **New players:** teach rules in stages; don't over-help; offer a few options not "you should"; let them find interactions; answer questions privately and by name not character ("If that world is true, then…").
38. **Tone:** relaxed, not controlling. Don't silence one talkative player alone; don't force shy ones to speak; keep death narration light.
39. **Private conversations/whispers:** encourage; keep players in the circle.
40. **When tension spikes:** timeout, handle privately first. (Rule: "Kill with grace, die with dignity".)

## What an AI ST needs as data, not prose
Each decision point above becomes a function `decide(point, state, balanceScore)` returning one of the **legal** options with a stated reason (logged for post-game reveal). The balance signal inputs: alive counts per team, evil's known suspects exposure, info roles alive, days elapsed, and optional "player experience" (new vs veteran).

## Proposed balance heuristic (for engine slot design)
- `lead = goodAliveEffectiveScore − evilAliveEffectiveScore` (e.g., #good alive, #info roles alive, Demon exposure estimate).
- If good is clearly ahead (e.g. Demon exposed, many info roles alive): lies from poisoned/drunk info roles = plausible and harmful; Spy/Recluse register evil-favourably; Mayor redirect kills a Minion only if evil far behind (do not).
- If evil is clearly ahead: truthful info to drunk/poisoned info roles; Recluse register truthfully/as evil to draw suspicion; Spy register as Spy for Undertaker; Mayor redirect kills Minion in place of key Townsfolk if appropriate.
- Default (even): plain truth where role is sober; plausible wrong info only for drunk/poisoned.
- Taper evil help over time; never apply help to resolve a mistake.
- Ceiling: no source gave numbers for "how far ahead". Thresholds would need self-play tuning.

## Gaps
- No quantitative guides found; Reddit/bilibili specific advice not read in depth (only titles). If needed, next step: fetch bilibili opus 1097534602823598083 / 1179076936365768709 and BASE "Yes, But Don't" doc.
