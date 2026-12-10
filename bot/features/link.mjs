/* /link code:XXXXXXXX — ties this Discord account to the member's site
   account (they get the code on their profile on the site). */
import { linkReply } from '../lib/link.mjs';

const EPHEMERAL = 64;

export function createLink(state) {
  async function route(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'link') return false;
    await interaction.deferReply({ flags: EPHEMERAL });
    const result = await state.site('/api/bot-link', {
      code: interaction.options.getString('code'),
      discordUserId: interaction.user.id,
      discordName: interaction.user.username
    }, { retries: 1 });
    await interaction.editReply(linkReply(result));
    if (result.linked) state.log(interaction.guild, { title: 'Account linked', lines: [`<@${interaction.user.id}> linked their site account`] });
    return true;
  }
  return { route };
}
