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

function menuText(senderName) {
  const s = settings.load();
  const name = senderName || 'User';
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
    '👇 Tap Select Category below\n' +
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

// Single interactive menu message: banner image + panel text + buttons,
// exactly like the reference — Select Category (list) + Ping / Alive,
// all in the SAME message instead of a separate list message.
import { generateWAMessageFromContent, prepareWAMessageMedia } from '@whiskeysockets/baileys';

// Send the menu: image + panel text + buttons in one interactive message.
// If that fails, fall back to plain image + text and a separate list message.
async function sendMenu(sock, jid, senderName) {
  const s = settings.load();
  const prefix = s.prefix || config.prefix;
  const text = menuText(senderName);

  const sections = [
    {
      title: 'Menu Categories',
      rows: Object.keys(CATEGORIES).map(key => ({
        title: CATEGORIES[key].title,
        description: CATEGORIES[key].desc,
        rowId: prefix + 'cat ' + key
      }))
    }
  ];
  const buttons = [
    {
      name: 'single_select',
      buttonParamsJson: JSON.stringify({ title: '📋 Select Category', sections })
    },
    {
      name: 'quick_reply',
      buttonParamsJson: JSON.stringify({ display_text: '🏓 Ping', id: prefix + 'ping' })
    },
    {
      name: 'quick_reply',
      buttonParamsJson: JSON.stringify({ display_text: '💚 Alive', id: prefix + 'alive' })
    }
  ];

  try {
    let header;
    const imagePath = config.menuImage;
    if (fs.existsSync(imagePath)) {
      const media = await prepareWAMessageMedia(
        { image: fs.readFileSync(imagePath) },
        { upload: sock.waUploadToServer }
      );
      header = { hasMediaAttachment: true, imageMessage: media.imageMessage };
    }
    const msg = generateWAMessageFromContent(jid, {
      interactiveMessage: {
        header,
        body: { text },
        footer: { text: s.botName + ' • Powered by ' + s.ownerName },
        nativeFlowMessage: { buttons }
      }
    }, { userJid: sock.user.id });
    await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
    return;
  } catch (e) {
    // Interactive message not accepted here — use the fallback below.
  }

  // Fallback: image + text, then a separate list message.
  if (fs.existsSync(config.menuImage)) {
    await sock.sendMessage(jid, { image: fs.readFileSync(config.menuImage), caption: text });
  } else {
    await sock.sendMessage(jid, { text });
  }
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
  } catch (e2) {
    // List messages are not supported everywhere — plain fallback.
    await sock.sendMessage(jid, {
      text: '📂 *Select Category*\n\n' +
        Object.keys(CATEGORIES).map((k, i) => (i + 1) + '. ' + CATEGORIES[k].title + ' — ' + prefix + 'cat ' + k).join('\n') +
        '\n\n🏓 ' + prefix + 'ping   •   💚 ' + prefix + 'alive'
    });
  }
}

export { CATEGORIES, menuText, categoryText, allCommandsText, sendMenu };
export default { CATEGORIES, menuText, categoryText, allCommandsText, sendMenu };
