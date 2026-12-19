import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { TextChannel } from 'discord.js-selfbot-v13';
import { attemptBump, classifyReply, startBumps } from '../bump.js';

const bots = ['DISBOARD', 'Discadia'].map((name, i) => ({
  name, id: String(100 + i), command: 'bump', jitterMs: 0, cooldownMs: 7200, retryMs: 1500,
}));
const [board, cadia] = bots;
const reply = (bot, content) => ({ author: { id: bot.id }, channelId: 'channel', content });

function environment(send) {
  const client = new EventEmitter();
  client.isReady = () => true;
  client.sessionId = 'offline-test';
  const channel = { id: 'channel', guild: { id: 'guild' }, sendSlash: send };
  const channels = { cache: new Map([['channel', channel]]) };
  client.guilds = { cache: new Map([['guild', { channels }]]) };
  return { client, channel };
}

test('recognizes explicit replies, including embed fields and earned boosts', () => {
  const message = reply(board, '');
  message.embeds = [{ fields: [{ name: 'Status', value: '**Bump done!**' }] }];
  assert.equal(classifyReply(message, board, 'channel'), 'confirmed');
  assert.equal(classifyReply(reply(cadia, '**Example** bumped. +1 Boost earned.'), cadia, 'channel'), 'confirmed');
  assert.equal(classifyReply(reply(cadia, 'Your server has been bumped.'), cadia, 'channel'), 'confirmed');
});

test('ambiguous, negative, unrelated and cooldown replies do not confirm a bump', () => {
  for (const bot of bots) {
    const valid = bot === board ? 'Bump done!' : 'Successfully bumped!';
    const classify = message => classifyReply(message, bot, 'channel');
    assert.equal(classify(undefined), 'unknown');
    assert.equal(classify(reply(bot, 'Looking up your server')), 'unknown');
    assert.equal(classify(reply(bot, 'Already bumped. Please wait 2 hours.')), 'cooldown');
    assert.equal(classify(reply(bot, 'Not ' + valid)), 'rejected');
    assert.equal(classify({ ...reply(bot, valid), channelId: 'other' }), 'unknown');
    assert.equal(classify({ ...reply(bot, valid), author: { id: 'other' } }), 'unknown');
    assert.equal(classify({ ...reply(bot, valid), applicationId: 'other' }), 'unknown');
  }
});

test('an absent session prevents sending even if the ready flag is stale', async () => {
  const { client, channel } = environment(() => assert.fail('must not send'));
  client.sessionId = null;
  assert.equal((await attemptBump(client, channel, board)).kind, 'disconnected');
});

// Use the real installed lookup methods with rejected promises and no network.
test('preserves the status hidden by the library when its lookups fail', async () => {
  const { client, channel } = environment();
  const localFailure = path => ({
    async get() {
      client.emit('apiResponse', { path, options: { private: 'must-not-log' } }, { status: 401 });
      throw new Error('must-not-log');
    },
  });
  client.api = {
    guilds: { guild: { 'application-command-index': localFailure('/guilds/guild/application-command-index') } },
    users: { '@me': { 'application-command-index': localFailure('/users/@me/application-command-index') } },
  };
  client.users = { resolveId: id => id };
  channel.client = client;
  for (const key of ['sendSlash', 'searchInteraction', 'searchInteractionFromGuildAndPrivateChannel', 'searchInteractionUserApps']) {
    channel[key] = TextChannel.prototype[key];
  }
  const result = await attemptBump(client, channel, board);
  assert.equal(result.kind, 'unauthorized');
  assert.match(result.detail, /server lookup HTTP 401/);
  assert.match(result.detail, /account lookup HTTP 401/);
  assert.doesNotMatch(JSON.stringify(result), /must-not-log/);
  assert.equal(client.listenerCount('apiResponse'), 0);
});

test('an empty command list does not imply authorization failed', async () => {
  const { client, channel } = environment(async () => {
    client.emit('apiResponse', { path: '/other' }, { status: 401 });
    client.emit('apiResponse', { path: '/guilds/guild/application-command-index' }, { status: 200 });
    throw new Error("Bot/Application doesn't exist");
  });
  assert.deepEqual(await attemptBump(client, channel, board), { kind: 'lookup', detail: 'server lookup HTTP 200' });
  assert.equal(client.listenerCount('apiResponse'), 0);
});

function schedule(send, { saved = {}, writeOk = true } = {}) {
  const { client } = environment(send);
  const state = { bumpTimestamps: { ...saved } };
  const writes = [], timers = new Set(), messages = [];
  const log = (...args) => messages.push(args.join(' '));
  const stop = startBumps({
    bots, client, state, guildId: 'guild', channelId: 'channel', now: () => 10000,
    storage: { async recordBump(...args) { writes.push(args); return writeOk; } },
    setTimer(fn, delay) { const timer = { fn, delay }; timers.add(timer); return timer; },
    clearTimer(timer) { timers.delete(timer); },
    log: { info: log, warn: log, error: log },
  });
  function tick() {
    const timer = timers.values().next().value;
    timers.delete(timer);
    return timer.fn();
  }
  return { stop, tick, client, state, writes, timers, messages, delays: () => [...timers].map(t => t.delay) };
}

test('restores independent timers and persists only confirmed results', async () => {
  const run = schedule(async id => id === board.id ? reply(board, 'Bump done!') : reply(cadia, 'Please wait 10 minutes'),
    { saved: { [board.id]: 9000, [cadia.id]: 8000 } });
  assert.deepEqual(run.delays(), [6200, 5200]);
  await Promise.all([run.tick(), run.tick()]);
  assert.deepEqual(run.writes, [[board.id, 10000]]);
  assert.deepEqual(run.state.bumpTimestamps, { [board.id]: 10000, [cadia.id]: 8000 });
  assert.deepEqual(run.delays(), [7200, 7200]);
  assert.equal(run.client.listenerCount('apiResponse'), 0);
  run.stop();
  assert.equal(run.timers.size, 0);
});

test('authorization failure cancels even a simultaneous second attempt', async () => {
  let calls = 0;
  const run = schedule(async () => { calls++; throw Object.assign(new Error('sensitive'), { httpStatus: 401 }); });
  await Promise.all([run.tick(), run.tick()]);
  assert.equal(calls, 1);
  assert.equal(run.timers.size, 0);
  assert.deepEqual(run.writes, []);
  assert.match(run.messages.join(' '), /HTTP 401/);
  assert.doesNotMatch(run.messages.join(' '), /sensitive/);
});

test('denied access pauses the affected service, no accidental successes', async () => {
  const run = schedule(async id => {
    if (id === board.id) throw Object.assign(new Error('Access denied'), { httpStatus: 403 });
    return reply(cadia, 'Request rejected');
  });
  await Promise.all([run.tick(), run.tick()]);
  assert.deepEqual(run.delays(), [7200]);
  assert.deepEqual(run.writes, []);
});

test('a lookup error can recover, a timed-out command is never marked confirmed', async () => {
  let attempt = 0;
  const run = schedule(async () => {
    if (++attempt === 1) throw new Error("Bot/Application doesn't exist");
    if (attempt === 2) throw new Error('No response');
    return reply(board, 'Bump done!');
  });
  await run.tick();
  await run.tick();
  assert.deepEqual(run.delays(), [1500, 7200]);
  assert.deepEqual(run.writes, []);
  await run.tick();
  assert.deepEqual(run.writes, [[board.id, 10000]]);
});

test('database write failures are visible and do not cause an immediate duplicate', async () => {
  const run = schedule(async () => reply(board, 'Bump done!'), { writeOk: false });
  await run.tick();
  assert.match(run.messages.join(' '), /memory only/);
  assert.equal(run.state.bumpTimestamps[board.id], 10000);
  assert.deepEqual(run.delays(), [0, 7200]);
});
