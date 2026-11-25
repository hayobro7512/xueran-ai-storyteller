// Trouble Brewing (暗流涌动) role data. Ids, ability text and night order follow
// ThePandemoniumInstitute/botc-release resources/data (roles.json, nightsheet.json).
// Private prototype data only: public builds swap in original roles (see page ai-storyteller-plan).

export type Team = 'townsfolk' | 'outsider' | 'minion' | 'demon';
export type RoleId = string;

export interface Role {
  id: RoleId;
  name: string;
  zh: string;
  team: Team;
  ability: string;
}

const r = (id: RoleId, team: Team, name: string, zh: string, ability: string): Role => ({ id, team, name, zh, ability });

export const ROLES: Record<RoleId, Role> = Object.fromEntries([
  r('washerwoman', 'townsfolk', 'Washerwoman', '洗衣妇', 'You start knowing that 1 of 2 players is a particular Townsfolk.'),
  r('librarian', 'townsfolk', 'Librarian', '图书管理员', 'You start knowing that 1 of 2 players is a particular Outsider. (Or that zero are in play.)'),
  r('investigator', 'townsfolk', 'Investigator', '调查员', 'You start knowing that 1 of 2 players is a particular Minion.'),
  r('chef', 'townsfolk', 'Chef', '厨师', 'You start knowing how many pairs of evil players there are.'),
  r('empath', 'townsfolk', 'Empath', '共情者', 'Each night, you learn how many of your 2 alive neighbors are evil.'),
  r('fortuneteller', 'townsfolk', 'Fortune Teller', '占卜师', 'Each night, choose 2 players: you learn if either is a Demon. There is a good player that registers as a Demon to you.'),
  r('undertaker', 'townsfolk', 'Undertaker', '送葬者', 'Each night*, you learn which character died by execution today.'),
  r('monk', 'townsfolk', 'Monk', '僧侣', 'Each night*, choose a player (not yourself): they are safe from the Demon tonight.'),
  r('ravenkeeper', 'townsfolk', 'Ravenkeeper', '守鸦人', 'If you die at night, you are woken to choose a player: you learn their character.'),
  r('virgin', 'townsfolk', 'Virgin', '贞洁者', 'The 1st time you are nominated, if the nominator is a Townsfolk, they are executed immediately.'),
  r('slayer', 'townsfolk', 'Slayer', '猎手', 'Once per game, during the day, publicly choose a player: if they are the Demon, they die.'),
  r('soldier', 'townsfolk', 'Soldier', '士兵', 'You are safe from the Demon.'),
  r('mayor', 'townsfolk', 'Mayor', '镇长', 'If only 3 players live & no execution occurs, your team wins. If you die at night, another player might die instead.'),
  r('butler', 'outsider', 'Butler', '管家', 'Each night, choose a player (not yourself): tomorrow, you may only vote if they are voting too.'),
  r('drunk', 'outsider', 'Drunk', '酒鬼', 'You do not know you are the Drunk. You think you are a Townsfolk character, but you are not.'),
  r('recluse', 'outsider', 'Recluse', '陌客', 'You might register as evil & as a Minion or Demon, even if dead.'),
  r('saint', 'outsider', 'Saint', '圣徒', 'If you die by execution, your team loses.'),
  r('poisoner', 'minion', 'Poisoner', '投毒者', 'Each night, choose a player: they are poisoned tonight and tomorrow day.'),
  r('spy', 'minion', 'Spy', '间谍', 'Each night, you see the Grimoire. You might register as good & as a Townsfolk or Outsider, even if dead.'),
  r('scarletwoman', 'minion', 'Scarlet Woman', '红唇女郎', 'If there are 5 or more players alive & the Demon dies, you become the Demon.'),
  r('baron', 'minion', 'Baron', '男爵', 'There are extra Outsiders in play. [+2 Outsiders]'),
  r('imp', 'demon', 'Imp', '小恶魔', 'Each night*, choose a player: they die. If you kill yourself this way, a Minion becomes the Imp.'),
].map((x) => [x.id, x]));

import NIGHT from './nightsheet.json' with { type: 'json' };

/** A script (板子): which roles can appear and the order they wake. */
export interface Script { name: string; roles: RoleId[]; firstNight: string[]; otherNight: string[] }

const NIGHT_INFO = ['minioninfo', 'demoninfo'];
/** Night order for a role list, from the official nightsheet. Only roles the engine runs at night are kept. */
export function makeScript(name: string, roles: RoleId[]): Script {
  const missing = roles.filter((x) => !ROLES[x]);
  if (missing.length) throw new Error(`roles not implemented: ${missing.join(', ')}`);
  const has = (x: string) => NIGHT_INFO.includes(x) || (roles.includes(x) && NIGHT_STEPS.has(x));
  return { name, roles: [...roles], firstNight: NIGHT.firstNight.filter(has), otherNight: NIGHT.otherNight.filter(has) };
}

/** Load a botc script JSON (array of ids or {id} objects, optional _meta). */
export function loadScript(json: unknown): Script {
  if (!Array.isArray(json)) throw new Error('script must be a JSON array');
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, '');
  const meta = json.find((x) => typeof x === 'object' && x?.id === '_meta');
  const ids = json.map((x) => (typeof x === 'string' ? x : x?.id)).filter((x) => x && x !== '_meta').map(norm);
  return makeScript(meta?.name ?? 'custom', ids);
}

// Roles that have a night step in engine/src/game.ts. Scarlet Woman's slot is only "she is now the Imp",
// which the engine logs the moment it happens, but she is still called so the call order hides nothing.
const NIGHT_STEPS = new Set(['poisoner', 'washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'butler', 'spy', 'monk', 'scarletwoman', 'imp', 'ravenkeeper', 'undertaker']);

export const TROUBLE_BREWING = makeScript('暗流涌动', ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'monk', 'ravenkeeper',
  'virgin', 'slayer', 'soldier', 'mayor', 'butler', 'drunk', 'recluse', 'saint', 'poisoner', 'spy', 'scarletwoman', 'baron', 'imp']);
export const roleIds = (team: Team, script: Script = TROUBLE_BREWING): RoleId[] => script.roles.filter((x) => ROLES[x].team === team);
export const FIRST_NIGHT = TROUBLE_BREWING.firstNight;
export const OTHER_NIGHT = TROUBLE_BREWING.otherNight;

// players -> [townsfolk, outsiders, minions, demons], before the Baron's +2 outsiders.
export const DISTRIBUTION: Record<number, [number, number, number, number]> = {
  5: [3, 0, 1, 1], 6: [3, 1, 1, 1], 7: [5, 0, 1, 1], 8: [5, 1, 1, 1], 9: [5, 2, 1, 1], 10: [7, 0, 2, 1],
  11: [7, 1, 2, 1], 12: [7, 2, 2, 1], 13: [9, 0, 3, 1], 14: [9, 1, 3, 1], 15: [9, 2, 3, 1],
};
