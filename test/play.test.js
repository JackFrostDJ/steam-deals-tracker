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
  assert.equal(p.requirement, 'one'); assert.equal(p.playable, false);
  p = playability({ entry: { play: { owners: ['rashmi'] } }, deal, steam, people });
  assert.equal(p.playable, true); assert.match(p.summary, /Rashmi owns it/);
});

test('free games are playable without owners; manual choice overrides the suggestion', () => {
  assert.equal(playability({ entry: {}, deal: { free: true }, steam: null, people }).playable, true);
  const p = playability({ entry: { play: { requirement: 'each' } }, deal: { free: true }, steam: null, people });
  assert.equal(p.requirement, 'each'); assert.equal(p.custom, true); assert.equal(p.playable, false);
});

test('private games only involve their owner; unknown owners are ignored', () => {
  const p = playability({ entry: { private: true, addedBy: 'joel', play: { owners: ['joel', 'ghost'] } }, deal, steam: null, people });
  assert.deepEqual(p.players, ['joel']); assert.deepEqual(p.owners, ['joel']); assert.equal(p.playable, true);
});
