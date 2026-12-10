// MAIN commands (4) — prefix #
// ctx: { sock, msg, jid, sender, senderName, args, text, isGroup, isOwner, reply, quoted }
// Bot-specific state comes from ctx (ctx.settings / ctx.menuState /
// ctx.settingsPanel) — this bot's own instances, never a singleton.
import config from '../config.js';
import { runtime, memory, platform, pairSiteUrl } from '../lib/utils.js';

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
      '🌐 ' + pairSiteUrl() + '\n' +
      '© Malith-MD',
      edit: m.key });
  },

  // #alive — is the bot online?
  async alive(ctx) {
    const s = ctx.settings.load();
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
    await ctx.menuState.sendMenu(ctx.sock, ctx.jid, ctx.senderName);
  },

  // #cat <main|group|tools> — show one category
  async cat(ctx) {
    const key = (ctx.args[0] || '').toLowerCase();
    const text = ctx.menuState.categoryText(key);
    if (!text) {
      await ctx.reply('Usage: ' + ctx.settings.load().prefix + 'cat <main|group|tools>');
      return;
    }
    await ctx.reply(text);
  },

  // #settings — settings panel (reply 1-7 within 10 min to toggle)
  async settings(ctx) {
    const err = ctx.settingsPanel.canUseSettings(ctx);
    if (err) { await ctx.reply(err); return; }
    await ctx.settingsPanel.sendSettings(ctx);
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
  },

  // #jid — JIDs of this chat and the sender (for config/debugging)
  async jid(ctx) {
    await ctx.reply(
      '🆔 *JID*\n' +
      'Chat: ' + ctx.jid + '\n' +
      'Sender: ' + ctx.sender
    );
  }
};
