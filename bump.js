// Only a reply tied to this invocation can confirm a bump. The library resolves
// sendSlash on a matching nonce even for a refusal or a cooldown response.
export function classifyReply(message, bot, channelId) {
  if (message?.channelId !== channelId || message.author?.id !== bot.id ||
      (message.applicationId && message.applicationId !== bot.id)) return 'unknown';

  const parts = [message.content];
  for (const embed of message.embeds ?? []) {
    parts.push(embed.title, embed.description, embed.footer?.text);
    for (const field of embed.fields ?? []) parts.push(field.name, field.value);
  }
  const text = parts.filter(Boolean).join(' ').replace(/[*_`~]/g, '').toLowerCase();
  if (/\b(?:please wait|wait another|on cooldown|already bumped|too soon|try again in|hours? remaining)\b/.test(text)) {
    return 'cooldown';
  }
  if (/\b(?:not|never|cannot|can't|couldn't|denied|rejected|failed|unsuccessful|error|unable|forbidden|missing permissions?)\b/.test(text)) {
    return 'rejected';
  }
  if (bot.name === 'DISBOARD' && /\bbump done\b/.test(text)) return 'confirmed';
  if (bot.name === 'Discadia' &&
      /\b(?:successfully bumped|has been bumped|bump successful|bumped[.!]?\s+\+\d+ boosts? earned)\b/.test(text)) {
    return 'confirmed';
  }
  return 'unknown';
}

// The dependency swallows failed directory reads, then reports a missing app.
// Observe only response status codes while this one attempt is active.
export async function attemptBump(client, channel, bot) {
  if (!client.isReady() || !client.sessionId) return { kind: 'disconnected' };
  if (typeof channel.sendSlash !== 'function') return { kind: 'unsupported' };

  const statuses = new Map();
  const watch = (request, response) => {
    const path = request.path?.split('?')[0];
    let phase;
    if (path === '/guilds/' + channel.guild.id + '/application-command-index') phase = 'server lookup';
    if (path === '/users/@me/application-command-index') phase = 'account lookup';
    if (path === '/interactions') phase = 'submission';
    if (phase && Number.isInteger(response?.status)) statuses.set(phase, response.status);
  };
  client.on('apiResponse', watch);
  try {
    const reply = await channel.sendSlash(bot.id, bot.command);
    return { kind: classifyReply(reply, bot, channel.id) };
  } catch (error) {
    const status = error?.httpStatus ?? error?.status;
    if (Number.isInteger(status)) statuses.set('request', status);
    const codes = [...statuses.values()];
    const detail = Array.from(statuses, ([phase, code]) => phase + ' HTTP ' + code).join(', ');
    if (codes.includes(401) || error?.code === 'TOKEN_INVALID') return { kind: 'unauthorized', detail };
    if (codes.includes(403)) return { kind: 'forbidden', detail };
    if (error?.code === 'INVALID_APPLICATION_COMMAND' || /Bot\/Application doesn't exist/.test(error?.message)) {
      return { kind: 'lookup', detail };
    }
    // A timeout or an unrecognized reply gives no proof that a send failed.
    return { kind: 'unknown', detail };
  } finally {
    client.off('apiResponse', watch);
  }
}

const explanations = {
  disconnected: 'No active Discord session. Skipped the command.',
  unsupported: 'The configured channel does not support slash commands.',
  lookup: 'Command lookup failed. No matching application or command was returned.',
  unauthorized: 'Discord rejected authorization. Both schedules paused until restart.',
  forbidden: 'Discord denied access. This schedule is paused until restart.',
  cooldown: 'The service reported a cooldown. No success recorded.',
  rejected: 'The service rejected the bump. No success recorded.',
  unknown: 'No verifiable confirmation. No success recorded.',
};

// Serialize the two attempts so their HTTP diagnostics cannot cross over.
// Each service still has its own timer and confirmed timestamp.
export function startBumps({ client, guildId, channelId, bots, state, storage, log = console,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let stopped = false;
  let queue = Promise.resolve();
  const timers = new Map();
  const timestamps = state.bumpTimestamps ??= {};
  const interval = bot => bot.cooldownMs + Math.floor(Math.random() * bot.jitterMs);

  function stop() {
    stopped = true;
    for (const timer of timers.values()) clearTimer(timer);
    timers.clear();
  }

  function schedule(bot, delay) {
    if (stopped) return;
    const wait = Math.max(0, delay);
    log.info(`[${bot.name}] Next check in ${Math.ceil(wait / 1000)}s`);
    timers.set(bot.id, setTimer(() => {
      timers.delete(bot.id);
      queue = queue.then(() => run(bot)).catch(() => {
        log.error(`[${bot.name}] Unexpected error. Waiting a full interval to avoid a duplicate.`);
        schedule(bot, interval(bot));
      });
      return queue;
    }, wait));
  }

  async function run(bot) {
    if (stopped) return;
    const channel = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    if (!channel) {
      log.warn(`[${bot.name}] Configured server or channel unavailable.`);
      schedule(bot, bot.retryMs);
      return;
    }
    const { kind, detail } = await attemptBump(client, channel, bot);
    if (kind === 'confirmed') {
      const at = now();
      timestamps[bot.id] = at;
      const saved = await storage.recordBump(bot.id, at);
      log.info(`[${bot.name}] Bump confirmed by the service.`);
      if (!saved) log.error(`[${bot.name}] Timestamp is in memory only. Database write failed.`);
    } else {
      log.warn(`[${bot.name}] ${explanations[kind]}${detail ? ' (' + detail + ')' : ''}`);
      if (kind === 'unauthorized') return stop();
      if (kind === 'forbidden' || kind === 'unsupported') return;
    }
    schedule(bot, kind === 'lookup' || kind === 'disconnected' ? bot.retryMs : interval(bot));
  }

  for (const bot of bots) {
    const last = timestamps[bot.id];
    const elapsed = Number.isFinite(last) ? Math.max(0, now() - last) : Infinity;
    schedule(bot, interval(bot) - elapsed);
  }
  return stop;
}
