// MAIN commands (23) — prefix @
// ctx: { sock, msg, jid, sender, senderName, args, text, isGroup, isOwner, reply, quoted }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';
import settings from '../lib/settings.js';
import { runtime, memory, platform } from '../lib/utils.js';
import menu from '../lib/menu.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SETTINGS_FILE = path.join(__dirname, '..', 'settings.json');

function needOwner(ctx) {
  if (!ctx.isOwner) { ctx.reply('⛔ Owner only command.'); return true; }
  return false;
}

export default {
  // @ping — speed test (real send round-trip to WhatsApp)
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

  // @alive — is the bot online?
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

  // @system — device / process info
  async system(ctx) {
    await ctx.reply(
      '🖥️ *System Info*\n\n' +
      '◆ Runtime: ' + runtime() + '\n' +
      '◆ Memory: ' + memory() + '\n' +
      '◆ Platform: ' + platform() + '\n' +
      '◆ Node: ' + process.version + '\n' +
      '◆ Bot: ' + settings.load().botName + ' v' + config.version
    );
  },

  // @menu — image + COMMANDS PANEL + category list
  async menu(ctx) {
    await menu.sendMenu(ctx.sock, ctx.jid, ctx.senderName);
  },

  // @help — full command list as text
  async help(ctx) {
    await ctx.reply(menu.allCommandsText());
  },

  // @cat <main|download|group|tools|owner> — show one category
  async cat(ctx) {
    const key = (ctx.args[0] || '').toLowerCase();
    const text = menu.categoryText(key);
    if (!text) {
      await ctx.reply('Usage: ' + settings.load().prefix + 'cat <main|download|group|tools|owner>');
      return;
    }
    await ctx.reply(text);
  },

  // @settings — show current settings
  async settings(ctx) {
    const s = settings.load();
    await ctx.reply(
      '⚙️ *Bot Settings*\n\n' +
      '◆ Bot: ' + s.botName + '\n' +
      '◆ Owner: ' + s.ownerName + '\n' +
      '◆ Prefix: ' + s.prefix + '\n' +
      '◆ Mode: ' + s.mode + '\n' +
      '◆ Welcome: ' + (s.welcome ? 'on' : 'off') + '\n' +
      '◆ Antilink: ' + s.antilink + ' (' + s.antilinkAction + ')\n' +
      '◆ Antispam: ' + (s.antispam ? 'on' : 'off') + '\n' +
      '◆ Groups saved: ' + Object.keys(s.groups).length
    );
  },

  // @setprefix <new> — owner only
  async setprefix(ctx) {
    if (needOwner(ctx)) return;
    const p = ctx.args[0];
    if (!p) { await ctx.reply('Usage: @setprefix <new prefix>'); return; }
    settings.set('prefix', p);
    await ctx.reply('✅ Prefix changed to: ' + p);
  },

  // @setmode <public|private> — owner only
  async setmode(ctx) {
    if (needOwner(ctx)) return;
    const m = (ctx.args[0] || '').toLowerCase();
    if (m !== 'public' && m !== 'private') {
      await ctx.reply('Usage: @setmode <public|private>');
      return;
    }
    settings.set('mode', m);
    await ctx.reply('✅ Mode set to: ' + m);
  },

  // @type — show "typing..." for a few seconds
  async type(ctx) {
    await ctx.sock.sendPresenceUpdate('composing', ctx.jid);
    setTimeout(() => ctx.sock.sendPresenceUpdate('paused', ctx.jid), 4000);
  },

  // @apply — save current settings to disk and confirm
  async apply(ctx) {
    settings.save();
    await ctx.reply('✅ Settings applied & saved.');
  },

  // @autotoggle — owner only, toggle auto features
  async autotoggle(ctx) {
    if (needOwner(ctx)) return;
    const v = !settings.get('autoToggle');
    settings.set('autoToggle', v);
    await ctx.reply('✅ AutoToggle: ' + (v ? 'on' : 'off'));
  },

  // @getdp — profile picture of the replied user (or yourself)
  async getdp(ctx) {
    const target = ctx.quotedJid || ctx.sender;
    try {
      const url = await ctx.sock.profilePictureUrl(target, 'image');
      await ctx.sock.sendMessage(ctx.jid, { image: { url }, caption: '🖼️ DP of ' + target.split('@')[0] });
    } catch {
      await ctx.reply('❌ No profile picture found for this user.');
    }
  },

  // @setppfull — set the bot profile picture from a quoted image (owner only)
  async setppfull(ctx) {
    if (needOwner(ctx)) return;
    if (!ctx.quoted || ctx.quoted.type !== 'image') {
      await ctx.reply('Reply to an image with @setppfull to set it as the bot DP.');
      return;
    }
    try {
      const buf = await ctx.downloadQuoted();
      await ctx.sock.updateProfilePicture(ctx.sock.user.id, buf);
      await ctx.reply('✅ Bot profile picture updated.');
    } catch (e) {
      await ctx.reply('❌ Could not set DP: ' + e.message);
    }
  },

  // @forward <number> — forward the quoted message to a number
  async forward(ctx) {
    const num = (ctx.args[0] || '').replace(/[^0-9]/g, '');
    if (!ctx.quoted || !num) {
      await ctx.reply('Usage: reply to a message with @forward <number with country code>');
      return;
    }
    try {
      const jid = num + '@s.whatsapp.net';
      await ctx.sock.sendMessage(jid, { forward: ctx.quoted.message });
      await ctx.reply('✅ Forwarded to ' + num);
    } catch (e) {
      await ctx.reply('❌ Forward failed: ' + e.message);
    }
  },

  // @setcjid <channel jid/link> — owner only
  async setcjid(ctx) {
    if (needOwner(ctx)) return;
    const v = ctx.args[0];
    if (!v) { await ctx.reply('Usage: @setcjid <channel id or link>'); return; }
    settings.set('channelJid', v);
    await ctx.reply('✅ Channel ID saved.');
  },

  // @setcsong <text> — owner only, text shown with channel posts
  async setcsong(ctx) {
    if (needOwner(ctx)) return;
    const v = ctx.args.join(' ');
    if (!v) { await ctx.reply('Usage: @setcsong <text>'); return; }
    settings.set('channelSong', v);
    await ctx.reply('✅ Channel song/text saved.');
  },

  // @showcset — show channel settings
  async showcset(ctx) {
    const s = settings.load();
    await ctx.reply(
      '📢 *Channel Settings*\n\n' +
      '◆ Channel ID: ' + (s.channelJid || 'not set') + '\n' +
      '◆ Channel text: ' + (s.channelSong || 'not set')
    );
  },

  // @resetcset — owner only, clear channel settings
  async resetcset(ctx) {
    if (needOwner(ctx)) return;
    settings.set('channelJid', '');
    settings.set('channelSong', '');
    await ctx.reply('✅ Channel settings reset.');
  },

  // @dbstatus — settings file status
  async dbstatus(ctx) {
    const s = settings.load();
    let size = 0;
    try { size = fs.statSync(SETTINGS_FILE).size; } catch {}
    await ctx.reply(
      '🗄️ *Database Status*\n\n' +
      '◆ Store: settings.json (' + size + ' bytes)\n' +
      '◆ Groups saved: ' + Object.keys(s.groups).length + '\n' +
      '◆ Reminders: ' + ((s.reminders || []).length) + '\n' +
      '◆ Status: OK ✅'
    );
  },

  // @fsdb — re-read settings from disk
  async fsdb(ctx) {
    settings.load();
    await ctx.reply('✅ Settings reloaded from disk.');
  },

  // @syncdb — write settings to disk
  async syncdb(ctx) {
    settings.save();
    await ctx.reply('✅ Settings synced to disk.');
  },

  // @backupsettings — owner only, send settings.json to the owner
  async backupsettings(ctx) {
    if (needOwner(ctx)) return;
    settings.save();
    await ctx.sock.sendMessage(ctx.jid, {
      document: fs.readFileSync(SETTINGS_FILE),
      fileName: 'malith-md-settings.json',
      mimetype: 'application/json',
      caption: '💾 Malith-MD settings backup'
    });
  },

  // @restoresettings — owner only, restore from a quoted settings.json file
  async restoresettings(ctx) {
    if (needOwner(ctx)) return;
    if (!ctx.quoted || ctx.quoted.type !== 'document') {
      await ctx.reply('Reply to a settings backup file with @restoresettings.');
      return;
    }
    try {
      const buf = await ctx.downloadQuoted();
      const data = JSON.parse(buf.toString('utf8'));
      if (!data || typeof data !== 'object' || !data.botName) throw new Error('not a Malith-MD settings file');
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2));
      settings.load();
      await ctx.reply('✅ Settings restored from backup.');
    } catch (e) {
      await ctx.reply('❌ Restore failed: ' + e.message);
    }
  }
};
