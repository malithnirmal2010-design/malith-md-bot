// MAIN commands (4) — prefix #
// ctx: { sock, msg, jid, sender, senderName, args, text, isGroup, isOwner, reply, quoted }
import config from '../config.js';
import settings from '../lib/settings.js';
import settingsPanel from '../lib/settingsPanel.js';
import { runtime, memory, platform } from '../lib/utils.js';
import menu from '../lib/menu.js';

export default {
  // #ping — speed test (real send round-trip to WhatsApp)
  async ping(ctx) {
    const t = Date.now();
    const m = await ctx.reply('🏓 Pinging...');
    const ms = Date.now() - t;
    await ctx.sock.sendMessage(ctx.jid, { text:
      '🏓 *PING*\n' +
      '┏━ ⌬ STATUS ━━━━\n' +
      '┃  Speed  ›  ' + ms + ' ms\n' +
      '┃  Uptime  ›  ' + runtime() + '\n' +
      '┗━━━━━━━━━━━━━\n' +
      '🌐 https://8v2e4u2dmi.apps.bot-hosting.cloud\n' +
      '© Malith-MD',
      edit: m.key });
  },

  // #alive — is the bot online?
  async alive(ctx) {
    const s = settings.load();
    await ctx.reply(
      '💚 *' + s.botName + ' is Alive!*\n\n' +
      '◆ Runtime: ' + runtime() + '\n' +
      '◆ Version: ' + config.version + '\n' +
      '◆ Owner: ' + s.ownerName + '\n' +
      '◆ Mode: ' + s.mode + '\n' +
      '◆ Prefix: ' + s.prefix
    );
  },

  // #menu — image + COMMANDS PANEL (numbered replies 1/2/3 pick a category)
  async menu(ctx) {
    await menu.sendMenu(ctx.sock, ctx.jid, ctx.senderName);
  },

  // #cat <main|group|tools> — show one category
  async cat(ctx) {
    const key = (ctx.args[0] || '').toLowerCase();
    const text = menu.categoryText(key);
    if (!text) {
      await ctx.reply('Usage: ' + settings.load().prefix + 'cat <main|group|tools>');
      return;
    }
    await ctx.reply(text);
  },

  // #settings — settings panel (reply 1-7 within 10 min to toggle)
  async settings(ctx) {
    const err = settingsPanel.canUseSettings(ctx);
    if (err) { await ctx.reply(err); return; }
    await settingsPanel.sendSettings(ctx);
  },

  // #getdp — profile picture of the replied user (or yourself)
  async getdp(ctx) {
    const target = ctx.quotedJid || ctx.sender;
    try {
      const url = await ctx.sock.profilePictureUrl(target, 'image');
      await ctx.sock.sendMessage(ctx.jid, { image: { url }, caption: '🖼️ DP of ' + target.split('@')[0] + '\n© Malith-MD' });
    } catch {
      await ctx.reply('❌ No profile picture found for this user.');
    }
  }
};
