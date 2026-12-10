// MAIN commands (7) — prefix #
// ctx: { sock, msg, jid, sender, senderName, args, text, isGroup, isOwner, reply, quoted }
// Bot-specific state comes from ctx (ctx.settings / ctx.menuState /
// ctx.settingsPanel) — this bot's own instances, never a singleton.
import config from '../config.js';
import { runtime, memory, platform, pairSiteUrl } from '../lib/utils.js';

// "I ❤️ U" block art, stacked vertically like the reference video
// (I on top, heart in the middle, U below). Each letter is 6 rows;
// every row is a fixed width so the shapes stay aligned in WhatsApp.
const LOVEYOU_I = ['███████', '   █   ', '   █   ', '   █   ', '   █   ', '███████'];
const LOVEYOU_HEART = [' ██   ██', '████████', '████████', ' ██████ ', '  ████  ', '   ██   '];
const LOVEYOU_U = ['█     █', '█     █', '█     █', '█     █', '█     █', ' █████ '];

// Frames for the #loveyou animation: the art builds up bit by bit,
// like the reference video, then the text lines appear. Frame 0 is
// sent as a new message; the rest are edits of that same message.
function loveyouFrames(loveLine) {
  const art = [...LOVEYOU_I, ...LOVEYOU_HEART, ...LOVEYOU_U];
  const full = art.join('\n');
  return [
    LOVEYOU_I.join('\n'),
    [...LOVEYOU_I, ...LOVEYOU_HEART.slice(0, 3)].join('\n'),
    [...LOVEYOU_I, ...LOVEYOU_HEART].join('\n'),
    [...LOVEYOU_I, ...LOVEYOU_HEART, ...LOVEYOU_U.slice(0, 3)].join('\n'),
    full,
    full + '\n' + loveLine + '\n🎀 TRUE LOVE 💖'
  ];
}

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
  },

  // #loveyou [name] — animated "I ❤️ U" block art. Sends the first
  // frame, then edits that same message step by step until the full
  // art + "I ❤️ YOU [NAME]" + "TRUE LOVE" lines are showing. If an
  // edit fails, the last good version stays — no extra messages.
  // Anyone can use it; it replies only in the chat where it was typed.
  async loveyou(ctx) {
    const name = ctx.args.join(' ').trim().toUpperCase();
    const loveLine = name ? '✨ I ❤️ YOU ' + name + ' ✨' : '✨ I ❤️ YOU ✨';
    const frames = loveyouFrames(loveLine);
    let sent;
    try {
      sent = await ctx.reply(frames[0]);
    } catch {
      return;
    }
    for (let i = 1; i < frames.length; i++) {
      await new Promise(r => setTimeout(r, 600));
      try {
        await ctx.sock.sendMessage(ctx.jid, { text: frames[i], edit: sent.key });
      } catch {
        break;
      }
    }
  }
};
