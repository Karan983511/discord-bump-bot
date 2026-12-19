// Some versions of the selfbot library silently turn command-index API errors
// into empty results. Try a targeted guild command search when that happens.
export async function sendBumpCommand(channel, bot) {
  try {
    return await channel.sendSlash(bot.id, bot.command);
  } catch (error) {
    if (!error.message?.includes("Bot/Application doesn't exist")) throw error;

    const guildId = channel.guild?.id;
    if (!guildId) throw error;

    let data;
    try {
      data = await channel.client.api.guilds[guildId]['application-commands'].search.get({
        query: { query: bot.command, limit: 100, include_applications: true },
      });
    } catch (searchError) {
      throw new Error(`Command index did not contain the application; targeted command search failed: ${searchError.message}`);
    }

    if (!Array.isArray(data?.applications) || !Array.isArray(data?.application_commands)) {
      throw new Error('Command index did not contain the application; targeted command search returned an unexpected response');
    }
    if (!data.applications.some(app => app.id === bot.id || app.bot_id === bot.id)) {
      throw new Error(`Application ${bot.id} was not found in the command index or targeted command search`);
    }

    // sendSlash uses searchInteraction to resolve the application and command.
    // Override it only for this invocation, so concurrent bumps do not interfere.
    const searchChannel = new Proxy(channel, {
      get(target, property, receiver) {
        if (property === 'searchInteraction') return async () => data;
        return Reflect.get(target, property, receiver);
      },
    });
    return channel.sendSlash.call(searchChannel, bot.id, bot.command);
  }
}
