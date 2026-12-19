import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendBumpCommand } from '../bumpCommand.js';

const bot = { id: '123', command: 'bump' };
const missing = () => new Error("Could not find a valid command for this bot: Bot/Application doesn't exist");

function makeChannel(result) {
  let searches = 0;
  const channel = {
    guild: { id: 'guild' },
    client: { api: { guilds: { guild: { 'application-commands': { search: {
      async get(options) {
        searches++;
        assert.deepEqual(options.query, { query: 'bump', limit: 100, include_applications: true });
        if (result instanceof Error) throw result;
        return result;
      },
    } } } } } },
    async sendSlash(id, command) {
      assert.equal(id, bot.id);
      assert.equal(command, bot.command);
      if (!this.searchInteraction) throw missing();
      return this.searchInteraction();
    },
  };
  return { channel, searches: () => searches };
}

test('uses ordinary sendSlash when it succeeds', async () => {
  const { channel, searches } = makeChannel(null);
  channel.sendSlash = async () => 'sent';
  assert.equal(await sendBumpCommand(channel, bot), 'sent');
  assert.equal(searches(), 0);
});

test('retries using targeted command search without mutating the channel', async () => {
  const data = { applications: [{ id: bot.id }], application_commands: [{ name: 'bump' }] };
  const { channel, searches } = makeChannel(data);
  assert.equal(await sendBumpCommand(channel, bot), data);
  assert.equal(channel.searchInteraction, undefined);
  assert.equal(searches(), 1);
});

test('reports targeted search errors and missing applications', async () => {
  const failed = makeChannel(new Error('HTTP 403'));
  await assert.rejects(sendBumpCommand(failed.channel, bot), /targeted command search failed: HTTP 403/);
  const absent = makeChannel({ applications: [], application_commands: [] });
  await assert.rejects(sendBumpCommand(absent.channel, bot), /Application 123 was not found/);
});

test('does not retry unrelated errors that may have occurred while sending', async () => {
  const { channel, searches } = makeChannel(null);
  channel.sendSlash = async () => { throw new Error('network error'); };
  await assert.rejects(sendBumpCommand(channel, bot), /network error/);
  assert.equal(searches(), 0);
});
