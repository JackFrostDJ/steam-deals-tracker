import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playability } from '../api/_lib/play.js';

const people = [{ id: 'joel', name: 'Joel' }, { id: 'rashmi', name: 'Rashmi' }];
const deal = { available: true };

test('default: each needs a copy; playable once both own it', () => {
  let p = playability({ entry: {}, deal, steam: null, people });
  assert.equal(p.requirement, 'each'); assert.equal(p.custom, false); assert.equal(p.playable, false);
  assert.equal(p.summary, 'You each need a copy');
  p = playability({ entry: { play: { owners: ['joel'] } }, deal, steam: null, people });
  assert.deepEqual(p.needs, ['rashmi']); assert.equal(p.summary, 'Rashmi still needs to buy it');
  p = playability({ entry: { play: { owners: ['joel', 'rashmi'] } }, deal, steam: null, people });
  assert.equal(p.playable, true);
});

test("Friend's Pass games suggest one copy; one owner is enough", () => {
  const steam = { appid: 1426210 };
  let p = playability({ entry: {}, deal, steam, people });
  assert.equal(p.requirement, 'friendspass'); assert.equal(p.playable, false);
  p = playability({ entry: { play: { owners: ['rashmi'] } }, deal, steam, people });
  assert.equal(p.playable, true); assert.match(p.summary, /Rashmi owns it/);
});

test('free games still need everyone to have them; manual choice overrides the suggestion', () => {
  let f = playability({ entry: {}, deal: { free: true }, steam: null, people });
  assert.equal(f.requirement, 'free'); assert.equal(f.playable, false);
  assert.equal(f.summary, 'Free — you each need to add it to your library');
  f = playability({ entry: { play: { owners: ['joel'] } }, deal: { free: true }, steam: null, people });
  assert.equal(f.playable, false); assert.deepEqual(f.needs, ['rashmi']); assert.match(f.summary, /Rashmi still needs to add it/);
  f = playability({ entry: { play: { owners: ['joel', 'rashmi'] } }, deal: { free: true }, steam: null, people });
  assert.equal(f.playable, true);
  const p = playability({ entry: { play: { requirement: 'each' } }, deal: { free: true }, steam: null, people });
  assert.equal(p.requirement, 'each'); assert.equal(p.custom, true); assert.equal(p.playable, false);
});

test('private games only involve their owner; unknown owners are ignored', () => {
  const p = playability({ entry: { private: true, addedBy: 'joel', play: { owners: ['joel', 'ghost'] } }, deal, steam: null, people });
  assert.deepEqual(p.players, ['joel']); assert.deepEqual(p.owners, ['joel']); assert.equal(p.playable, true);
});

test('Remote Play only counts when a controller is available', () => {
  const steam = { appid: 1225570, remotePlayTogether: true };
  const entry = { play: { requirement: 'remoteplay', owners: ['joel'] } };
  let p = playability({ entry, deal, steam, people, settings: { controllerAvailable: false } });
  assert.equal(p.playable, false); assert.equal(p.blocker, 'controller'); assert.match(p.summary, /controller/);
  p = playability({ entry, deal, steam, people, settings: { controllerAvailable: true } });
  assert.equal(p.playable, true); assert.equal(p.blocker, null);
  // nobody owns it yet: still needs buying either way
  p = playability({ entry: { play: { requirement: 'remoteplay' } }, deal, steam, people, settings: { controllerAvailable: true } });
  assert.equal(p.playable, false); assert.equal(p.summary, 'One of you needs to buy it');
  // Friend's Pass never needs a controller
  p = playability({ entry: { play: { requirement: 'friendspass', owners: ['rashmi'] } }, deal, steam, people, settings: {} });
  assert.equal(p.playable, true);
  // auto suggestion never picks Remote Play by itself
  assert.equal(playability({ entry: {}, deal, steam, people }).requirement, 'each');
});

test("old saved 'one' is read as Friend's Pass", () => {
  const p = playability({ entry: { play: { requirement: 'one', owners: ['joel'] } }, deal, steam: null, people });
  assert.equal(p.requirement, 'friendspass'); assert.equal(p.playable, true);
});

import { readCategories } from '../api/_lib/steam.js';
import { suggestRequirement, coopTags } from '../api/_lib/play.js';

test('reads Steam categories by id or by description', () => {
  assert.equal(readCategories([{ id: 38 }]).onlineCoop, true);
  assert.equal(readCategories([{ id: 999, description: 'Remote Play Together' }]).remotePlayTogether, true);
  assert.equal(readCategories([{ id: 999, description: 'Online PvP' }]).online, true);
  assert.equal(readCategories([{ id: 2, description: 'Single-player' }]).online, false);
});

test('suggestions follow what Steam says the game supports', () => {
  const S = (cats) => ({ appid: 1, hasCategories: true, ...readCategories(cats) });
  assert.equal(suggestRequirement({ steam: S([{ id: 38 }, { id: 44 }]) }).requirement, 'each');
  const local = suggestRequirement({ steam: S([{ id: 39 }, { id: 44 }]) });
  assert.equal(local.requirement, 'remoteplay'); assert.match(local.reason, /Local co-op only/);
  const none = suggestRequirement({ steam: S([{ id: 2 }]) });
  assert.equal(none.requirement, 'each'); assert.equal(none.warning, 'no-online');
  assert.equal(suggestRequirement({ steam: null }).requirement, 'each');
  assert.deepEqual(coopTags(S([{ id: 39 }, { id: 44 }])), ['Local co-op only', 'Remote Play Together']);
});

test('Steam-detected owners count, and a no-online warning goes away once you pick something', () => {
  const steam = { appid: 1, hasCategories: true, ...readCategories([{ id: 2 }]) };
  let p = playability({ entry: {}, deal, steam, people, autoOwners: ['joel', 'stranger'] });
  assert.deepEqual(p.owners, ['joel']); assert.deepEqual(p.autoOwners, ['joel']); assert.equal(p.warning, 'no-online');
  p = playability({ entry: { play: { requirement: 'remoteplay' } }, deal, steam, people });
  assert.equal(p.warning, null);
});
