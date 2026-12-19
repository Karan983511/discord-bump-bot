# discord-bump-bot

One process handles bump status and voice controls.

> Discord [prohibits automated user accounts](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots). [DISBOARD requires manual bumps](https://disboard.org/site/guidelines). This branch does not bypass those restrictions.

## Offline checks

Use Node.js 20.18.1 or newer. Run `npm ci`, then `npm test`. The tests use simulated Discord responses and database calls. They require no account or MongoDB credentials.

## Reading the logs

- A confirmed bump requires an explicit success message from the expected service in the configured channel. A cooldown, denial or unknown reply leaves the saved timestamp alone.
- A lookup failure can mean the library received an empty list or swallowed an API error. Logs include the HTTP status when the library exposes it. A missing application message alone does not prove an ID is wrong.
- A missing Discord session blocks sending. HTTP 401 during a failed attempt pauses both schedules. HTTP 403 pauses the affected schedule. Pauses last until the process exits.
- A failed database read stops startup to avoid losing track of earlier bumps. A failed write leaves the confirmation in memory until restart.

## What it does

- Tracks separate schedules for DISBOARD and Discadia
- `%golive` → joins your voice channel (mic on, speaker on)
- `%gooffline` → leaves the voice channel
- Only your user ID can trigger VC commands

## Setup

```bash
npm install
cp .env.example .env
# Set DISCORD_USER_TOKEN in .env
node index.js
```

## Deploy on Railway

1. **New Project** → **Deploy from GitHub** → pick this repo
2. **Variables** → add everything from `.env.example` (fill in `DISCORD_USER_TOKEN`)
3. Done — Railway runs `node index.js` automatically

## Environment variables

| Variable | Description |
|---|---|
| `DISCORD_USER_TOKEN` | Your Discord account token (**required**) |
| `MONGODB_URI` | MongoDB connection string (required) |
| `GUILD_ID` | Bump bot server ID (default hardcoded) |
| `CHANNEL_ID` | Bump bot channel ID (default hardcoded) |
| `VC_GUILD_ID` | VC server ID (default hardcoded) |
| `VC_CHANNEL_ID` | Voice channel ID (default hardcoded) |
| `OWNER_USER_ID` | Your Discord user ID — only you control the VC (default hardcoded) |

## VC commands

Send from any server your account is in:

| Command | Action |
|---|---|
| `%golive` | Joins the voice channel |
| `%gooffline` | Leaves the voice channel |

## Bump schedule

| Bot | Cooldown | Jitter |
|---|---|---|
| DISBOARD | 2 hours | +0–15 min |
| Discadia | 12 hours | +0–20 min |
