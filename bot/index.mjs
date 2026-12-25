export async function onMessage({ text, jid, reply }) {
  if (jid.endsWith('@g.us') || !['faq', '/faq'].includes(text?.trim().toLowerCase())) return;
  await reply('Halo! Ini bot FAQ uji zCloud.');
}
