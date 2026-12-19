// This file only supplies deterministic test fixtures. The actual decisions
// and their timing come from the repository's startBumps function.
const services = [
  { name: 'DISBOARD', id: 'board', hours: 2 },
  { name: 'Discadia', id: 'cadia', hours: 12 },
].map(bot => ({ ...bot, command: 'bump', cooldownMs: bot.hours * 3600000, jitterMs: 0, retryMs: 1800000 }));

const scenarios = [
  ['auth', 'Both lookups return 401', 'The server and account lookups both return HTTP 401. The first failure should stop both timers before the second service runs.'],
  ['ok', 'Both services confirm', 'Two matching success replies should save two timestamps. Advance time to see when the schedules diverge.'],
  ['cooldown', 'Cooldown reply', 'DISBOARD asks the client to wait. Only the confirmed Discadia reply should count.'],
  ['denied', 'One service returns 403', 'A denial for DISBOARD should pause its schedule while Discadia continues.'],
  ['empty', 'Empty result, then recovery', 'A successful lookup returns an empty list. Advance 30 minutes to test a later response with a match.'],
  ['unknown', 'Unrecognized reply', 'No reply proves that a bump succeeded. The scheduler should wait a full interval.'],
  ['session', 'Disconnected session', 'The session is absent. Neither service should reach the simulated command handler.'],
];

function elapsed(ms) {
  const minutes = Math.round(ms / 60000);
  return String(Math.floor(minutes / 60)).padStart(2,'0') + 'h ' + String(minutes % 60).padStart(2,'0') + 'm';
}

function simulation(mode) {
  const base = 1800000000000;
  let now = base;
  const tasks = new Set(), events = [], watches = new Set(), writes = [], calls = [];
  const state = { bumpTimestamps: {} };
  const record = (level, message) => events.push({ at: now - base, level, message });
  const channel = {
    id: 'room', guild: { id: 'test' },
    async sendSlash(id) {
      calls.push(id);
      const board = id === 'board';
      if (mode === 'auth' || (mode === 'empty' && board && now === base)) {
        for (const path of ['/guilds/test/application-command-index','/users/@me/application-command-index']) {
          for (const fn of watches) fn({path}, {status: mode === 'auth' ? 401 : 200});
        }
        throw Object.assign(new Error('Fixture lookup failed'), { code: 'INVALID_APPLICATION_COMMAND' });
      }
      if (mode === 'denied' && board) throw Object.assign(new Error('Access denied'), {httpStatus: 403});
      let content = board ? 'Bump done!' : 'Example server bumped. +1 Boost earned.';
      if (mode === 'cooldown' && board) content = 'Please wait 45 minutes.';
      if (mode === 'unknown') content = 'Processing…';
      return { author: {id}, channelId: 'room', content };
    },
  };

  const client = {
    sessionId: mode === 'session' ? null : 'synthetic',
    isReady: () => true,
    on: (_, cb) => watches.add(cb), off: (_, cb) => watches.delete(cb),
    guilds: {cache: new Map([['test',{channels: {cache: new Map([['room',channel]])}}]])},
  };
  const log = Object.fromEntries(['info','warn','error'].map(level => [level, msg => {
    if (!msg.includes('Next check')) record(level, msg);
  }]));
  const stop = startBumps({
    client, bots: services, guildId: 'test', channelId: 'room', state, log, now: () => now,
    storage: { async recordBump(id, at) { writes.push({id,at}); return true; } },
    setTimer(fn, delay) {
      const timer = {fn, at: now + delay};
      tasks.add(timer);
      return timer;
    },
    clearTimer: timer => tasks.delete(timer),
  });

  const next = () => Math.min(...[...tasks].map(t => t.at));
  async function advance() {
    if (!tasks.size) return;
    now = next();
    const due = [...tasks].filter(t => t.at === now);
    await Promise.all(due.map(t => { tasks.delete(t); return t.fn(); }));
    if (watches.size) throw new Error('Listener leaked');
  }
  return { calls, events, writes, advance, stop, time: () => now - base, next: () => next() - now };
}

const el = id => document.getElementById(id);
let run;
async function render(reset) {
  el('next').disabled = true;
  if (reset) {
    run?.stop();
    run = simulation(el('case').value);
  }
  await run.advance();
  const hasNext = Number.isFinite(run.next());
  el('clock').textContent = elapsed(run.time());
  el('next').disabled = !hasNext;
  el('next').textContent = hasNext ? 'Advance ' + elapsed(run.next()) : 'No timers left';
  el('state').textContent = hasNext ? 'Scheduled' : 'Both paused';
  el('state').classList.toggle('paused', !hasNext);
  el('explanation').textContent = scenarios.find(v => v[0] === el('case').value)[2];
  for (const {id, name} of services) {
    const n = run.calls.filter(x => x === id).length;
    const w = run.writes.filter(x => x.id === id).length;
    el(id + '-counts').textContent = n + (n === 1 ? ' call' : ' calls') + '  ·  ' + w + ' confirmed';
    const event = [...run.events].reverse().find(e => e.message.startsWith('[' + name + ']'));
    const label = !event ? 'Skipped' : event.level === 'info' ? 'Confirmed' :
      event.message.includes('401') ? 'HTTP 401' : event.message.includes('403') ? 'HTTP 403' :
      event.message.includes('cooldown') ? 'Cooldown' : event.message.includes('session') ? 'Disconnected' :
      event.message.includes('lookup') ? 'No match' : 'Unconfirmed';
    el(id+'-status').textContent = label;
    el(id+'-status').className = event ? event.level : '';
  }
  el('events').replaceChildren();
  for (const entry of run.events.slice(-8).reverse()) {
    const li = document.createElement('li');
    const time = document.createElement('time');
    time.textContent = elapsed(entry.at);
    const message = document.createElement('span');
    message.textContent = entry.message;
    li.append(time, message);
    el('events').append(li);
  }
}
for (const [key,name] of scenarios) el('case').add(new Option(name,key));
el('case').addEventListener('change',()=>render(true));
el('reset').addEventListener('click',()=>render(true));
el('next').addEventListener('click',()=>render(false));
render(true);
