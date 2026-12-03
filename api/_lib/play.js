// Playability: can the people on this game play it together right now?
//
// requirement (stored per game, or suggested automatically):
//   'each' → every player needs their own copy (most online co-op)
//   'one'  → one copy is enough (Friend's Pass, or Remote Play Together streaming)
//   'free' → free to play, nobody needs to buy
// owners: user ids marked as owning it.
// A private game only involves the person who added it.

import config from '../../tracker.config.js';

export const REQUIREMENTS = ['each', 'one', 'free'];

export function suggestRequirement({ deal, steam }) {
  if (deal?.free || steam?.isFree) return { requirement: 'free', reason: 'Free to play on Steam' };
  if (steam?.appid && config.friendsPassAppIds.includes(steam.appid)) {
    return { requirement: 'one', reason: "Has a Friend's Pass: the other person plays free" };
  }
  return { requirement: 'each', reason: 'Online co-op usually needs a copy each' };
}

/**
 * @param {object} args
 * @param {object} args.entry   stored list entry ({private, addedBy, play: {requirement, owners}})
 * @param {object} args.deal    summarize() result
 * @param {object} args.steam   steam.js details or null
 * @param {Array}  args.people  all users [{id, name}]
 */
export function playability({ entry, deal, steam, people }) {
  const players = entry.private ? people.filter((p) => p.id === entry.addedBy) : people;
  const ids = players.map((p) => p.id);
  const owners = (entry.play?.owners || []).filter((id) => ids.includes(id));
  const suggested = suggestRequirement({ deal, steam });
  const chosen = REQUIREMENTS.includes(entry.play?.requirement) ? entry.play.requirement : null;
  const requirement = chosen || suggested.requirement;

  let playable;
  let needs = []; // ids who still need to buy
  let summary;
  if (requirement === 'free') {
    playable = true;
    summary = 'Free to play — just download it';
  } else if (requirement === 'one') {
    playable = owners.length >= 1;
    summary = playable ? `${nameOf(players, owners[0])} owns it — enough for everyone` : 'One of you needs to buy it';
    if (!playable && players.length === 1) needs = ids;
  } else {
    needs = ids.filter((id) => !owners.includes(id));
    playable = needs.length === 0;
    summary = playable ? 'Everyone owns it'
      : needs.length === ids.length && ids.length > 1 ? 'You each need a copy'
      : `${needs.map((id) => nameOf(players, id)).join(' and ')} still ${needs.length === 1 ? 'needs' : 'need'} to buy it`;
  }

  return {
    requirement,
    custom: Boolean(chosen),
    suggested: suggested.requirement,
    suggestedReason: suggested.reason,
    players: ids,
    owners,
    needs,
    playable,
    summary,
    remotePlayTogether: Boolean(steam?.remotePlayTogether),
  };
}

const nameOf = (people, id) => people.find((p) => p.id === id)?.name || id;
