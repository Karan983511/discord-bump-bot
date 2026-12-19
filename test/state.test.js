import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoStateManager } from '../mongoStateManager.js';

// Keep Mongoose's casting and hydration. Only stub the final database calls.
const collection = mongoose.model('State').collection;
function storage() {
  const db = new MongoStateManager();
  db.connected = true;
  return db;
}

test('restores both timestamps and the VC preference through a real Mongoose document', async t => {
  const expected = { '100': 42, '101': 71 };
  t.mock.method(collection, 'findOneAndUpdate', async (filter, update, options) => {
    assert.equal(filter._id, 'singleton');
    assert.equal(options.upsert, true);
    assert.equal(update.$setOnInsert.userWantsVC, false);
    return { _id: 'singleton', userWantsVC: true, bumpTimestamps: expected };
  });
  const state = await storage().loadState();
  assert.equal(state.userWantsVC, true);
  assert.deepEqual(state.bumpTimestamps, expected);
});

test('a failed read does not silently turn into an empty history', async t => {
  t.mock.method(collection, 'findOneAndUpdate', async () => { throw new Error('offline'); });
  await assert.rejects(storage().loadState(), /offline/);
});

test('only updates one timestamp per confirmed bump and never goes backwards', async t => {
  const updates = [];
  t.mock.method(collection, 'updateOne', async (filter, update) => {
    updates.push({ filter, update });
    return { matchedCount: 1 };
  });
  const db = storage();
  assert.equal(await db.recordBump('100', 1000), true);
  assert.equal(await db.recordBump('101', 2000), true);
  assert.equal(await db.recordBump('bad.key', 1000), false);
  assert.equal(await db.recordBump('100', NaN), false);
  assert.deepEqual(updates.map(x => x.update.$max), [
    { 'bumpTimestamps.100': 1000 }, { 'bumpTimestamps.101': 2000 },
  ]);
  assert.ok(updates.every(x => x.filter._id === 'singleton'));
});
