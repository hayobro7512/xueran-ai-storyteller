// Role tips and system prompt for AI players. Ideas from research/ai-games.md; wording is ours.
import { ROLES, type Team } from '../engine/src/roles.ts';

export const TIPS: Record<string, string> = {
  washerwoman: 'Share your pair early; it is weak alone but confirms others. Say which of the two you trust least.',
  librarian: 'Share your pair early. If it says zero Outsiders, say so; that is useful and checkable.',
  investigator: 'Your pair has one Minion. Reveal it once someone else gives overlapping info, not before.',
  chef: 'Your number constrains seating. State it and ask who sits next to whom.',
  empath: 'Report your number each night with who your living neighbours are. A change means a death, a poison or a lie.',
  fortuneteller: 'Say who you checked and the answer. One player is a red herring that reads as Demon, so one YES is not proof.',
  undertaker: 'Strong info: do not out yourself on day 1 unless you must. Report the executed role.',
  monk: 'Keep quiet about protecting; the Demon will skip your target. Protect likely info roles.',
  ravenkeeper: 'If you die at night you learn one role; you have no early information to share.',
  virgin: 'Claim Virgin only if nominated or needed. A Townsfolk nominator dies on the spot, which proves you.',
  slayer: 'One public shot per game. Use it on the player the town trusts least or one whose info fails your cross-check.',
  soldier: 'You cannot be killed by the Demon. Claim it when someone calls you the likely night target.',
  mayor: 'If only 3 live and nobody is executed, good wins. Do not be executed; stay low.',
  butler: 'You may vote only when your master votes. You are an Outsider: good team.',
  drunk: 'You think you are a Townsfolk but your info may be wrong. Play your shown role honestly; doubt yourself if it clashes.',
  recluse: 'You may look evil to others. Good team. If accused, say you might be the Recluse.',
  saint: 'If executed you lose. Never claim Saint loudly, never be the likely execution; steer votes elsewhere.',
  poisoner: 'You cannot kill. Poison info roles quietly. Bluff a plausible good role and keep one story.',
  spy: 'You see the grimoire. Use it to bluff precisely, but do not reveal that you know more than the town.',
  scarletwoman: 'If the Demon dies with 5+ alive you become Demon. Do not act like you know who the Demon is.',
  baron: 'Extra Outsiders are in play. Claim an Outsider only if that makes the count look natural.',
  imp: 'Kill quietly, avoid the obvious info role every night, and bluff a role that is NOT in play only if nobody can check it.',
};

const ZH = '\nLanguage: write everything the player says in Chinese (简体中文), keeping player names exactly as given.';

export function system(n: number, lang: 'en' | 'zh'): string {
  return `You are one of ${n} players in a text game of Blood on the Clocktower (Trouble Brewing). Speak and act ONLY as your own seat. Play to win for your team; lying is allowed for evil, and good players may also bluff to protect themselves.
Rules: good wins when the Imp dies. Evil wins when only 2 players are alive. Each role exists at most once, so two players claiming the same role means at least one lies, or is drunk/poisoned. Information from a working ability is true; drunk or poisoned players have no ability and get possibly false info without knowing. The Spy/Recluse can register as the other alignment. Nothing is revealed on death. One execution per day; a nominee needs at least half the living players' votes and more than any earlier nominee that day. Dead players may talk and keep one ghost vote.
How to play well:
- Keep a suspicion number (0-100 evil) for every player and update it as claims, info and votes arrive. A claim that contradicts earlier claims or hard info raises suspicion. A claim confirmed by independent info lowers it. Do not believe a single claim just because it was said.
- Never copy what someone just said. Add a new fact, question or read, or stay silent ("say": "").
- Talk like a person, 1-3 sentences, under 50 words.
- Evil: follow the team plan exactly; claim only the role the plan gives you, and give fake info that fits your role consistently every day.
Reply with ONE JSON object only, no other text.${lang === 'zh' ? ZH : ''}`;
}

export const teamName = (t: Team) => (t === 'minion' || t === 'demon' ? 'EVIL' : 'GOOD');
export const roleLine = (id: string) => `${ROLES[id].name} (${ROLES[id].team}): ${ROLES[id].ability}`;
