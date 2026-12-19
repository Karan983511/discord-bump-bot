# Browser check for the bump scheduler

Run `node browser-check/render.mjs > Bump-Scheduler-Test.html` from the project root, then open the generated file in a browser. It runs without a server, sign-in, database, or connection to Discord.

The report embeds the current checkout's scheduler. Its local test client provides synthetic results and records the calls the scheduler would make. Random delays are set to zero so elapsed times repeat. **Advance** skips directly to the next scheduled event.

The initial case replays HTTP 401 responses on both command lookups. It checks that the DISBOARD failure pauses both schedules and that Discadia has no calls. Other cases cover confirmed replies, a cooldown, a 403 denial, a temporary empty result, an unrecognized reply, and a disconnected session.

This is an offline regression check. The status codes are inputs, so this cannot establish why Discord rejected a particular request or verify live access. Running the report has no effect on the deployed service.
