// Playability: can the people on this game play it together right now?
//
// requirement (stored per game, or suggested automatically):
//   'each'        → every player needs their own copy (most online co-op)
//   'friendspass' → one copy; the other person joins free with the Friend's Pass
//   'remoteplay'  → one copy, streamed with Steam Remote Play Together.
//                   The guest needs a controller, so this only counts when the shared
//                   "Controller available" setting is on.
//   'free'        → free to play: nobody buys, but each player must add it to their library
// owners: user ids marked as owning it. A private game only involves its owner.

import config from '../../tracker.config.js';

export const REQUIREMENTS = ['each', 'friendspass', 'remoteplay', 'free'];
const LEGACY = { one: 'friendspass' }; // older saved value

// Suggestion order: free → Friend's Pass → online play → local-only with Remote Play → nothing online.
export function suggestRequirement({ deal, steam }) {
  if (deal?.free || steam?.isFree) return { requirement: 'free', reason: 'Free to play on Steam' };
  if (steam?.appid && config.friendsPassAppIds.includes(steam.appid)) {
    return { requirement: 'friendspass', reason: "Has a Friend's Pass: the other person plays free" };
  }
  if (steam?.hasCategories) {
    if (steam.online) return { requirement: 'each', reason: 'Has online multiplayer: you each need a copy' };
    if (steam.remotePlayTogether) return { requirement: 'remoteplay', reason: 'Local co-op only: Remote Play Together is how you play it online' };
    return { requirement: 'each', reason: 'Steam lists no online play or Remote Play Together', warning: 'no-online' };
  }
  return { requirement: 'each', reason: 'Most online co-op needs a copy each' };
}

// Small facts shown as tags on the card.
export function coopTags(steam) {
  if (!steam?.hasCategories) return [];
  const tags = [];
  if (steam.onlineCoop) tags.push('Online co-op');
  else if (steam.onlinePvp) tags.push('Online PvP');
  if (steam.localCoop) tags.push(steam.online ? 'Local co-op' : 'Local co-op only');
  if (steam.remotePlayTogether) tags.push('Remote Play Together');
  if (steam.crossPlatform) tags.push('Cross-platform');
  return tags;
}

/**
 * @param {object} args
 * @param {object} args.entry     stored list entry ({private, addedBy, play: {requirement, owners}})
 * @param {object} args.deal      summarize() result
 * @param {object} args.steam     steam.js details or null
 * @param {Array}  args.people    all users [{id, name}]
 * @param {object} [args.settings] shared settings ({controllerAvailable})
 * @param {Array}  [args.autoOwners] user ids whose Steam library contains the game
 */
export function playability({ entry, deal, steam, people, settings = {}, autoOwners = [] }) {
  const players = entry.private ? people.filter((p) => p.id === entry.addedBy) : people;
  const ids = players.map((p) => p.id);
  const detected = autoOwners.filter((id) => ids.includes(id));
  const owners = [...new Set([...(entry.play?.owners || []), ...detected])].filter((id) => ids.includes(id));
  const suggested = suggestRequirement({ deal, steam });
  const saved = LEGACY[entry.play?.requirement] || entry.play?.requirement;
  const chosen = REQUIREMENTS.includes(saved) ? saved : null;
  const requirement = chosen || suggested.requirement;
  const controller = Boolean(settings.controllerAvailable);
  const name = (id) => players.find((p) => p.id === id)?.name || id;

  let playable;
  let needs = []; // ids who still need to buy
  let blocker = null; // something other than buying that stops you playing
  let summary;

  if (requirement === 'free') {
    // Nothing to buy, but each player still has to add it to their library.
    needs = ids.filter((id) => !owners.includes(id));
    playable = needs.length === 0;
    summary = playable ? 'Everyone has it'
      : needs.length === ids.length ? (ids.length > 1 ? 'Free — you each need to add it to your library' : 'Free — add it to your library')
      : `Free — ${needs.map(name).join(' and ')} still ${needs.length === 1 ? 'needs' : 'need'} to add it`;
  } else if (requirement === 'friendspass' || requirement === 'remoteplay') {
    const owned = owners.length >= 1;
    if (requirement === 'remoteplay' && !controller && players.length > 1) blocker = 'controller';
    playable = owned && !blocker;
    if (!owned && players.length === 1) needs = ids;
    if (playable) summary = `${name(owners[0])} owns it — enough for everyone`;
    else if (!owned) summary = blocker ? 'One of you needs to buy it, and you need a controller' : 'One of you needs to buy it';
    else summary = 'Waiting on a controller';
  } else {
    needs = ids.filter((id) => !owners.includes(id));
    playable = needs.length === 0;
    summary = playable ? 'Everyone owns it'
      : needs.length === ids.length && ids.length > 1 ? 'You each need a copy'
      : `${needs.map(name).join(' and ')} still ${needs.length === 1 ? 'needs' : 'need'} to buy it`;
  }

  return {
    requirement,
    custom: Boolean(chosen),
    suggested: suggested.requirement,
    suggestedReason: suggested.reason,
    warning: !chosen || chosen === suggested.requirement ? suggested.warning || null : null,
    tags: coopTags(steam),
    autoOwners: detected,
    players: ids,
    owners,
    needs,
    blocker,
    playable,
    summary,
    remotePlayTogether: Boolean(steam?.remotePlayTogether),
  };
}
