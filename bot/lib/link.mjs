/* What /link answers (ephemeral). The site does the work (/api/bot-link). */
export function linkReply(result) {
  if (result && result.linked) return `Linked to **${result.name}**. You can unlink it from your profile on the site.`;
  return 'That code has expired or was already used. Get a new one on your profile.';
}
