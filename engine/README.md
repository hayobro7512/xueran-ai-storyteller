# botc-engine

Headless Trouble Brewing (暗流涌动) rules engine, 5–15 players. TypeScript, zero runtime deps.
Runs on Node 22.6+ directly (type stripping); bundle for web / mini-program.

```
npm test          # 27 tests: every role + 440 random full games
npm run typecheck
```

## Shape
- `src/roles.ts` – roles as data (en + 中文 names, ability text, night order, setup counts) from botc-release.
- `src/game.ts` – `Game`: `create()` → `night()` → day (`nominate`, `vote`, `slay`) → `endDay()` → `night()`… until `s.winner`.
  State is plain JSON in `g.s`; every event is in `g.s.log`; `g.view(seat)` filters to what one player may see.
- `src/random.ts` – random-but-legal storyteller and players + `playRandom()` (self-play baseline).

## Hooks (where the AI plugs in)
`Storyteller` (all may be async): `setup` (pick roles), `drunkRole`, `redHerring`, `bluffs`, `info`,
`registers` (Recluse/Spy, Virgin/Slayer checks), `mayorBounce`, `starpass`.
`Agents.choose` covers every night pick (poisoner, monk, imp, fortune teller, butler, ravenkeeper).

`info(req)` gets `truthful` (every legal answer, Recluse/Spy registrations already folded in) and `impaired`.
Healthy player: answer must be one of `truthful`, else `RuleError`. Drunk/poisoned: any answer.
Illegal hook answers throw `RuleError`, so a self-play harness can count rule violations.

## Not done
Travellers, other editions, jinxes, timed day / exile, Mayor-bounce storyteller nuance beyond "pick a seat".
