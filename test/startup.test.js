import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// Start the actual entry point in a child with fake Discord and database I/O.
// No environment credentials are inherited by the child.
function boot(script) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { Client } from 'discord.js-selfbot-v13';
    import { MongoStateManager } from './mongoStateManager.js';
    MongoStateManager.prototype.connect = async () => true;
    ${script}
    await import('./index.js');
  `], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    env: {
      DISCORD_USER_TOKEN: 'test-only', MONGODB_URI: 'offline', GUILD_ID: 'g',
      CHANNEL_ID: 'c', VC_GUILD_ID: 'v', VC_CHANNEL_ID: 'vc', OWNER_USER_ID: 'owner',
      DOTENV_CONFIG_PATH: 'test/no-dotenv',
    },
    timeout: 10000,
  });
  assert.ifError(result.error);
  return result;
}

test('a rejected login never starts the scheduler or leaks private error details', () => {
  const result = boot(`
    Client.prototype.login = async () => {
      throw Object.assign(new Error('secret-marker'), { code: 'TOKEN_INVALID' });
    };
  `);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Discord rejected login/);
  assert.doesNotMatch(result.stdout + result.stderr, /secret-marker|Next check/);
});

test('duplicate ready events do not duplicate either schedule', () => {
  const result = boot(`
    MongoStateManager.prototype.loadState = async () => ({
      userWantsVC: false, bumpTimestamps: {},
    });
    Client.prototype.login = async function () {
      this.user = { tag: 'offline' };
      this.emit('ready');
      this.emit('ready');
      queueMicrotask(() => process.emit('SIGTERM'));
    };
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.match(/Next check/g)?.length, 2);
  assert.match(result.stdout, /Shutting down gracefully/);
});
