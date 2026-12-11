// MAIN commands (8) — prefix #
// ctx: { sock, msg, jid, sender, senderName, args, text, isGroup, isOwner, reply, quoted }
// Bot-specific state comes from ctx (ctx.settings / ctx.menuState /
// ctx.settingsPanel) — this bot's own instances, never a singleton.
import config from '../config.js';
import { downloadContentFromMessage } from '@whiskeysockets/baileys';
import { runtime, memory, platform, pairSiteUrl } from '../lib/utils.js';

// #loveyou — loading/progress animation, exactly as Malith pasted it
// (2026-12-11). The line is the fancy math-script "I love you" +
// emojis + percentage. The handler sends it with 01%, then edits the
// same message counting up to 100% (two-digit formatting throughout,
// 250 ms between edits, so the whole count takes ~25 s). Once the
// count reaches 100%, ONE MORE EDIT replaces the message with the
// whole list — all 100 lines, 01% to 100%. If an edit fails, the loop
// stops, the last good version stays, and NO list is shown. If the
// final list edit fails, the 100% version stays. Anyone can use it;
// it replies only in the chat where it was typed.
const LOVEYOU_LINE = '𝐼 𝓁𝑜𝓋𝑒 𝓎𝑜𝓊 🥺💐❤️‍🩹🖇️';

function loveyouFrame(n) {
  return LOVEYOU_LINE + String(n).padStart(2, '0') + '%';
}

function loveyouList() {
  const lines = [];
  for (let n = 1; n <= 100; n++) lines.push(loveyouFrame(n));
  return lines.join('\n');
}

// Short error reason for bot replies — the owner asked to be told
// the actual error when a command fails, so it can be fixed.
function shortError(e) {
  const m = String((e && e.message) || e || 'unknown error').replace(/\s+/g, ' ').trim();
  return m.slice(0, 120);
}

// #fullpp / #fulldp shared action — OWNER-ONLY. Set THIS bot's own
// profile picture to a photo. Two ways to give the photo:
// 1. reply to a photo with #fullpp (uses ctx.downloadQuoted), or
// 2. send a photo with caption #fullpp (the image is the message
// itself — downloaded from ctx.msg.message.imageMessage).
// NOTE on "full": WhatsApp rejected a 720x1280 upload live with 406
// "not-acceptable" (2026-12-11), while a 640x640 square works. The
// rule is unproven — it may be "must be square" or "no side over
// 640". Manu's bot sets a full DP as ONE single image (no composite
// — Malith rejected the letterbox idea), so this tries the single
// image fitted inside 640x640: the photo's own ratio is kept, the
// long side is at most 640, and that is passed as dimensions. If
// WhatsApp still answers not-acceptable, the server truly wants
// square and only the square crop (or a letterbox) can work.
// Only the owner may change the bot's DP — anyone else gets a refusal
// and nothing is changed.
// On failure the reply includes the actual error reason, so the
// owner can report it and it can be fixed.
async function setProfilePicture(ctx) {
  if (!ctx.isOwner) { await ctx.reply('❌ #fullpp is owner-only.'); return; }
  const hasPhoto = (ctx.quoted && ctx.quoted.type === 'image')
    || !!(ctx.msg && ctx.msg.message && ctx.msg.message.imageMessage);
  if (!hasPhoto) {
    await ctx.reply('❌ Reply to a photo with #fullpp, or send a photo with caption #fullpp.');
    return;
  }
  let buffer = null;
  try {
    if (ctx.quoted && ctx.quoted.type === 'image') {
      buffer = await ctx.downloadQuoted();
    } else {
      const stream = await downloadContentFromMessage(ctx.msg.message.imageMessage, 'image');
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      buffer = Buffer.concat(chunks);
    }
  } catch (e) {
    await ctx.reply('❌ Photo eka download karanna ba.\nError: ' + shortError(e));
    return;
  }
  if (!buffer || !buffer.length) {
    await ctx.reply('❌ Photo eka download karanna ba.');
    return;
  }
  // Single image, fitted inside 640x640: keep the photo's own ratio,
  // scale the long side down to 640 at most, never upscale. Same
  // ratio in, same ratio out, so the resize does not crop anything.
  // If the size cannot be read, fall back to Baileys' default square.
  let dimensions;
  try {
    const { default: sharp } = await import('sharp');
    const meta = await sharp(buffer).metadata();
    if (meta.width && meta.height) {
      const scale = Math.min(1, 640 / Math.max(meta.width, meta.height));
      dimensions = {
        width: Math.max(1, Math.round(meta.width * scale)),
        height: Math.max(1, Math.round(meta.height * scale))
      };
    }
  } catch {
    dimensions = undefined;
  }
  try {
    await ctx.sock.updateProfilePicture(ctx.sock.user.id, buffer, dimensions);
    await ctx.reply('✅ Your profile picture updated successfully!\n© Malith-MD');
  } catch (e) {
    await ctx.reply('❌ Profile picture update karanna ba.\nError: ' + shortError(e));
  }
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

  // #fullpp / #fulldp — OWNER-ONLY. Set the bot's own profile picture
  // to a photo: reply to a photo with #fullpp, or send a photo with
  // caption #fullpp. The full photo is uploaded as-is (the bot does
  // not crop it first). Both names run the same action.
  async fullpp(ctx) {
    await setProfilePicture(ctx);
  },

  async fulldp(ctx) {
    await setProfilePicture(ctx);
  },

  // #setprefix <symbol> — OWNER-ONLY. Change this bot's command
  // prefix, e.g. #setprefix . — takes effect at once, saved to this
  // bot's settings (file + MongoDB) and kept across restarts (see
  // prefixExplicit in lib/settings.js). One symbol only: . # ! / ; :
  // - _ + = * ~ ^ $ % & ? , — no letters, digits, spaces or @.
  // Unlisted (like #cat): the menu counts stay 42.
  async setprefix(ctx) {
    if (!ctx.isOwner) { await ctx.reply('❌ #setprefix is owner-only.'); return; }
    const current = ctx.settings.load().prefix;
    const arg = (ctx.args[0] || '');
    const ALLOWED = '.#!/:;_-+=*~^$%&?,';
    if (arg.length !== 1 || !ALLOWED.includes(arg)) {
      await ctx.reply(
        '❌ Usage: ' + current + 'setprefix <symbol>\n' +
        'Allowed: . # ! / ; : - _ + = * ~ ^ $ % & ? ,'
      );
      return;
    }
    const old = current;
    ctx.settings.set('prefix', arg);
    ctx.settings.set('prefixExplicit', true);
    await ctx.reply(
      '✅ Prefix changed to \'' + arg + '\'\n' +
      'Commands now start with \'' + arg + '\' — e.g. ' + arg + 'menu\n' +
      'The old prefix \'' + old + '\' no longer works.\n' +
      '© Malith-MD'
    );
  },

  // #jid — JIDs of this chat and the sender (for config/debugging)
  async jid(ctx) {
    await ctx.reply(
      '🆔 *JID*\n' +
      'Chat: ' + ctx.jid + '\n' +
      'Sender: ' + ctx.sender
    );
  },

  // #loveyou — loading animation: send "…01%", then edit the same
  // message counting up 02% … 100%. Once 100% is reached, one more
  // edit replaces the message with the whole 100-line list.
  async loveyou(ctx) {
    let sent;
    try {
      sent = await ctx.reply(loveyouFrame(1));
    } catch {
      return;
    }
    let completed = true;
    for (let n = 2; n <= 100; n++) {
      await new Promise(r => setTimeout(r, 250));
      try {
        await ctx.sock.sendMessage(ctx.jid, { text: loveyouFrame(n), edit: sent.key });
      } catch {
        completed = false;
        break;
      }
    }
    if (!completed) return;
    try {
      await ctx.sock.sendMessage(ctx.jid, { text: loveyouList(), edit: sent.key });
    } catch {
      // final list edit failed — the 100% version stays, no retry spam
    }
  }
};
