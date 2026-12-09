// @menu UI — image + COMMANDS PANEL, with an interactive category list.
// Falls back to plain text if interactive messages are not supported.
import fs from 'node:fs';
import config from '../config.js';
import settings from './settings.js';
import { runtime, memory, platform } from './utils.js';

// Full command lists, exactly as the user gave them (prefix .).
const CATEGORIES = {
  main: {
    title: 'Main Menu',
    desc: 'Bot & settings commands',
    commands: [
      'ping', 'alive', 'system', 'menu', 'help', 'settings', 'setprefix',
      'setmode', 'type', 'apply', 'autotoggle', 'getdp', 'setppfull',
      'forward', 'setcjid', 'setcsong', 'showcset', 'resetcset',
      'dbstatus', 'fsdb', 'syncdb', 'backupsettings', 'restoresettings'
    ]
  },
  download: {
    title: 'Download Menu',
    desc: 'Movies, songs, video, TikTok, FB, IG',
    commands: [
      'cinesub <name>', 'cinesub2 <name>', 'cinetv <name>', 'cinetv2 <name>',
      'sinhalasub <name>', 'subz <name>', 'cineverse <name>',
      'song <name|link>', 'video <name|link>', 'tt <link>', 'fb <link>', 'ig <link>'
    ]
  },
  group: {
    title: 'Group Menu',
    desc: 'Kick, tagall, antilink, welcome...',
    commands: [
      'kick <@user>', 'add <number>', 'promote <@user>', 'demote <@user>',
      'mute', 'unmute', 'lock', 'unlock', 'setname <text>', 'setdesc <text>',
      'link', 'revoke', 'tagall', 'hidetag <text>', 'admins', 'groupinfo',
      'requests', 'approve all', 'reject all', 'antilink wa|all|off',
      'antilinkact delete|warn', 'antispam on|off', 'warn <@user>',
      'resetwarn <@user>', 'warns', 'welcome on|off|set',
      'goodbye on|off|set', 'gsettings', 'leave'
    ]
  },
  tools: {
    title: 'Tools Menu',
    desc: 'Sticker, poll, AI, translate, remind...',
    commands: [
      'sticker', 'toimg', 'tourl', 'take <pack|author>', 'poll <q | a | b>',
      'pollmenu', 'pollresult', 'ai <question>', 'tr <lang> <text>',
      'tts <lang> <text>', 'weather <city>', 'qr <text>', 'short <url>',
      'lyrics <artist - title>', 'currency <n> <from> <to>',
      'remind <time> <text>', 'daily <HH:MM> <text>', 'reminders',
      'delremind <n>', 'disappear <off|24h|7d>'
    ]
  },
  owner: {
    title: 'Owner Menu',
    desc: 'Privacy, block, stats, channel',
    commands: [
      'privacy', 'block <number>', 'unblock <number>', 'blocklist',
      'stats', 'chinfo <link>', 'chpost <text>', 'sessions',
      'delsession <number|all>', 'broadcast <text>'
    ]
  }
};

// Numbered menu replies: after .menu, replying "1".."5" in the same chat
// within 10 minutes shows that category. (Interactive lists do not
// display on every phone, so numbers are the reliable path.)
const menuShownAt = new Map();
function noteMenuSent(jid) { menuShownAt.set(jid, Date.now()); }
// When was the menu last shown in this chat (null if none / expired)?
// Used by index.js so a pending .song/.video choice and a pending menu
// can be compared — the most recently created one wins the "1"/"2" reply.
function menuPendingAt(jid) {
  const at = menuShownAt.get(jid);
  if (!at || Date.now() - at > 10 * 60 * 1000) { menuShownAt.delete(jid); return null; }
  return at;
}
function categoryForNumber(jid, text) {
  const n = /^\s*([1-5])\s*$/.exec(text || '');
  if (!n) return null;
  const at = menuShownAt.get(jid);
  if (!at || Date.now() - at > 10 * 60 * 1000) return null;
  return Object.keys(CATEGORIES)[Number(n[1]) - 1] || null;
}

function menuText(senderName) {
  const s = settings.load();
  const name = senderName || 'User';
  const nums = Object.keys(CATEGORIES).map((k, i) =>
    (i + 1) + '️⃣ ' + CATEGORIES[k].title + ' · ' + CATEGORIES[k].commands.length).join('\n');
  return (
    '┏ [ 🌟 ' + s.botName + ' 🌟 ] ┓\n' +
    '👋 Hello, ' + name + ' !\n' +
    '┗━━━━━━━━━━━━━━━━━━┛\n' +
    '┏  「 COMMANDS PANEL 」  ┓\n' +
    '┃ ◆ Runtime: ' + runtime() + '\n' +
    '┃ ◆ Owner: ' + s.ownerName + '\n' +
    '┃ ◆ Version: ' + config.version + ' (Node.js)\n' +
    '┃ ◆ Memory: ' + memory() + '\n' +
    '┃ ◆ Platform: ' + platform() + '\n' +
    '┗━━━━━━━━━●●●\n' +
    '👇 Reply with a number:\n' + nums + '\n' +
    '⏳ Reply within 10 min\n' +
    '┃ 🌐 Pair: https://8v2e4u2dmi.apps.bot-hosting.cloud\n' +
    '┃ ⚖️ Powered By - ' + s.ownerName
  );
}

function categoryText(key) {
  const cat = CATEGORIES[key];
  if (!cat) return null;
  const s = settings.load();
  const prefix = s.prefix || config.prefix;
  const lines = cat.commands.map(c => '• ' + prefix + c);
  return '📂 *' + cat.title + '*\n' + cat.desc + '\n\n' + lines.join('\n');
}

function allCommandsText() {
  const s = settings.load();
  const prefix = s.prefix || config.prefix;
  let out = '📋 *' + s.botName + ' — All Commands*\nPrefix: ' + prefix + '\n';
  for (const key of Object.keys(CATEGORIES)) {
    out += '\n*' + CATEGORIES[key].title + '*\n';
    out += CATEGORIES[key].commands.map(c => prefix + c).join(', ') + '\n';
  }
  return out;
}

// Send the menu: image + panel text, then an interactive category list.
// (The single interactive message did not display on the owner's phone,
// so this proven two-message format is used instead.)
async function sendMenu(sock, jid, senderName) {
  const s = settings.load();
  const prefix = s.prefix || config.prefix;
  const text = menuText(senderName);
  noteMenuSent(jid);

  const imagePath = config.menuImage;
  if (fs.existsSync(imagePath)) {
    await sock.sendMessage(jid, { image: fs.readFileSync(imagePath), caption: text });
  } else {
    await sock.sendMessage(jid, { text });
  }

  // Interactive list: pick a category, or tap Ping / Alive.
  try {
    await sock.sendMessage(jid, {
      text: '📂 Select Category',
      footer: s.botName + ' • Powered by ' + s.ownerName,
      title: 'Menu Categories',
      buttonText: 'Select Category',
      sections: [
        {
          title: 'Menu Categories',
          rows: Object.keys(CATEGORIES).map(key => ({
            title: CATEGORIES[key].title,
            description: CATEGORIES[key].desc,
            rowId: prefix + 'cat ' + key
          }))
        },
        {
          title: 'Quick',
          rows: [
            { title: '🏓 Ping', description: 'Check bot speed', rowId: prefix + 'ping' },
            { title: '💚 Alive', description: 'Is the bot online?', rowId: prefix + 'alive' }
          ]
        }
      ]
    });
  } catch (e) {
    // List messages are not supported everywhere — plain fallback.
    await sock.sendMessage(jid, {
      text: '📂 *Select Category*\n\n' +
        Object.keys(CATEGORIES).map((k, i) => (i + 1) + '. ' + CATEGORIES[k].title + ' — ' + prefix + 'cat ' + k).join('\n') +
        '\n\n🏓 ' + prefix + 'ping   •   💚 ' + prefix + 'alive'
    });
  }
}

export { CATEGORIES, menuText, categoryText, allCommandsText, sendMenu, noteMenuSent, categoryForNumber, menuPendingAt };
export default { CATEGORIES, menuText, categoryText, allCommandsText, sendMenu, noteMenuSent, categoryForNumber, menuPendingAt };
