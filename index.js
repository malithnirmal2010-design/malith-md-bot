// Malith-MD — main entry (MULTI-SESSION).
// One process runs the main bot + up to 4 guest bots (maxBots in
// config.js). Every socket and the per-bot connect/reconnect lifecycle
// live in lib/sessionManager.js — this file owns the message router
// (parameterized by bot), the pairing-website boot, and crash logging.
// Each bot routes through its OWN settings / antiguard / menu /
// settings-panel instances (ctx.settings etc.), so a guest bot's
// #settings toggle never touches the main bot's settings, and #vv on
// a guest sends to THAT guest owner's private chat only.
import fs from 'node:fs';
import {
  downloadContentFromMessage,
  getContentType,
  jidNormalizedUser
} from '@whiskeysockets/baileys';

import config from './config.js';
import { createSessionManager } from './lib/sessionManager.js';
import { jidToNumber, isOwner, isGroup } from './lib/utils.js';
import { createPairingServer } from './server/pairing.js';

import mainCmds from './commands/main.js';
import groupCmds from './commands/group.js';
import toolsCmds from './commands/tools.js';
import { reactToCommand } from './lib/reacts.js';

const ALL_COMMANDS = { ...mainCmds, ...groupCmds, ...toolsCmds };

// ---------- diagnostics ----------
// Connection history + a log file, so a closed socket can be checked
// from the host shell (the panel's live console stream does not work).
// Per-bot connection lines are written by lib/sessionManager.js with
// the bot number in brackets; this file writes process-level lines.
function logLine(msg) {
  const line = new Date().toISOString() + ' ' + msg + '\n';
  try { fs.appendFileSync('./bot.log', line); } catch {}
  console.log(msg);
}

// Record crashes / host stops in bot.log — the process has stopped
// silently before, and without this there is no trace of why.
// Guarded against re-entry: if logging itself throws (e.g. EPIPE on a
// closed console pipe), the handler must NOT recurse — that loop once
// grew bot.log to 9.3 GB in minutes.
let crashLogging = false;
function logCrash(kind, e) {
  if (crashLogging) return;
  crashLogging = true;
  try { fs.appendFileSync('./bot.log', new Date().toISOString() + ' ' + kind + ' ' + (e && e.stack ? e.stack : e) + '\n'); } catch {}
  try { console.error(kind + ':', e); } catch {}
  crashLogging = false;
}
process.on('uncaughtException', (e) => logCrash('UNCAUGHT', e));
process.on('unhandledRejection', (e) => logCrash('UNHANDLED REJECTION', e));
process.on('SIGTERM', () => { try { logLine('SIGTERM received — host is stopping the process.'); } catch {} });
process.on('SIGINT', () => { try { logLine('SIGINT received — stopping.'); } catch {} });

// ---------- message helpers ----------
function getText(msg) {
  const m = msg.message;
  if (!m) return '';
  return m.conversation
    || (m.extendedTextMessage && m.extendedTextMessage.text)
    || (m.imageMessage && m.imageMessage.caption)
    || (m.videoMessage && m.videoMessage.caption)
    || '';
}

function getQuoted(msg) {
  const ctxInfo = msg.message
    && msg.message.extendedTextMessage
    && msg.message.extendedTextMessage.contextInfo;
  if (!ctxInfo || !ctxInfo.quotedMessage) return null;
  const qm = ctxInfo.quotedMessage;
  const type = getContentType(qm);
  return {
    message: qm,
    type: type.replace('Message', ''),
    jid: ctxInfo.participant || null,
    stanzaId: ctxInfo.stanzaId || null,
    rawType: type
  };
}

async function downloadQuoted(msg) {
  const q = getQuoted(msg);
  if (!q) throw new Error('No quoted message');
  const kindMap = { image: 'image', video: 'video', audio: 'audio', document: 'document', sticker: 'sticker' };
  const kind = kindMap[q.type];
  if (!kind) throw new Error('This type cannot be downloaded');
  const stream = await downloadContentFromMessage(q.message[q.rawType], kind);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// Command context. Everything bot-specific comes from the Bot object
// that received the message — commands never touch a singleton:
// ctx.settings is that bot's settings store, ctx.antiguard its
// view-once/anti-edit state, ctx.menuState / ctx.settingsPanel its
// numbered-reply state. ctx.sessions (the numbers with a bot) is kept
// for compat.
function makeCtx(bot, msg, jid, sender, senderName, args, body, flags) {
  const sock = bot.sock;
  const quoted = getQuoted(msg);
  const ctxInfo = msg.message
    && msg.message.extendedTextMessage
    && msg.message.extendedTextMessage.contextInfo;
  return {
    sock, msg, jid, sender, senderName, args,
    text: body,
    quoted,
    quotedJid: quoted ? quoted.jid : null,
    mentioned: (ctxInfo && ctxInfo.mentionedJid) || [],
    sessions: new Set(manager.bots.keys()),
    settings: bot.settings,
    ownerNumber: bot.ownerNumber,
    botName: config.botName,
    ownerName: bot.ownerName,
    antiguard: bot.antiguard,
    menuState: bot.menuState,
    settingsPanel: bot.settingsPanel,
    isGroup: !!flags.isGroup,
    isOwner: !!flags.isOwner,
    isBotAdmin: !!flags.isBotAdmin,
    senderIsAdmin: !!flags.senderIsAdmin,
    reply: async (text) => sock.sendMessage(jid, { text }, { quoted: msg }),
    downloadQuoted: () => downloadQuoted(msg)
  };
}

// ---------- main message router ----------
async function handleMessage(bot, msg, flags) {
  try {
    const sock = bot.sock;
    if (!sock) return;
    const jid = msg.key.remoteJid;
    if (!jid) return;
    const sender = msg.key.participant || jid;
    // fromMe = sent from the linked account itself, so it is always the owner.
    // (In groups WhatsApp identifies senders by a hidden LID, not the phone
    // number, so checking the number here wrongly dropped the owner's messages.)
    const senderName = msg.pushName || sender.split('@')[0];
    const s = bot.settings.load();
    const prefix = s.prefix || config.prefix;

    // List / button replies from #menu: rowId looks like "#ping" or "#cat group".
    const listResp = msg.message && msg.message.listResponseMessage;
    const btnResp = msg.message && msg.message.buttonsResponseMessage;
    let text = getText(msg);
    if (listResp && listResp.singleSelectReply) text = listResp.singleSelectReply.selectedRowId || '';
    else if (btnResp && btnResp.selectedButtonId) text = btnResp.selectedButtonId;
    if (!text) return;

    const isGrp = isGroup(jid);
    // Owner = the linked account itself (fromMe), THIS bot's owner
    // number, or the owner's hidden group ID (LID) matching the bot's
    // own LID. A guest bot's owner is its own number, never Malith's.
    const ownerLid = sock.user && sock.user.lid;
    const owner = msg.key.fromMe || isOwner(sender, bot.ownerNumber)
      || (!!ownerLid && jidNormalizedUser(sender) === jidNormalizedUser(ownerLid));
    // (Incoming-message logging was removed 2026-12-09: it wrote every
    // message's text to bot.log. Connection open/close lines are still
    // logged — they are rare and small.)

    // Private mode: only the owner can use the bot.
    if (s.mode === 'private' && !owner) return;

    // ----- group guards: antilink / antispam -----
    if (isGrp) {
      const g = bot.settings.groupSettings(jid);
      const lower = text.toLowerCase();
      const hasLink = /https?:\/\/|chat\.whatsapp\.com|wa\.me\//.test(lower);
      if (g.antilink !== 'off' && hasLink) {
        const isWaOnly = g.antilink === 'wa';
        const isWaLink = /chat\.whatsapp\.com|wa\.me\//.test(lower);
        if (!isWaOnly || isWaLink) {
          try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
          if (g.antilinkAction === 'warn') {
            const ctx = makeCtx(bot, msg, jid, sender, senderName, ['@' + sender.split('@')[0]], '', {
              isGroup: true, isOwner: owner,
              isBotAdmin: flags.isBotAdmin, senderIsAdmin: flags.senderIsAdmin
            });
            ctx.mentioned = [sender];
            await groupCmds.warn(ctx);
          } else {
            await sock.sendMessage(jid, { text: '🚫 Link delete kala — antilink on.' });
          }
          return;
        }
      }
      if (g.antispam && text.length > 1500) {
        try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
        return;
      }
    }

    // Numbered replies: the panel sent last in this chat wins.
    // "1".."7" within 10 min of #settings toggles that setting;
    // "1".."3" within 10 min of #menu shows that category.
    // Each bot tracks its own panels, so two bots in the same chat
    // never collide.
    const setAt = bot.settingsPanel.settingsPendingAt(jid);
    const menuAt = bot.menuState.menuPendingAt(jid);
    if (setAt && (!menuAt || setAt >= menuAt)) {
      const ctx0 = makeCtx(bot, msg, jid, sender, senderName, [], text, {
        isGroup: isGrp, isOwner: owner,
        isBotAdmin: flags.isBotAdmin, senderIsAdmin: flags.senderIsAdmin
      });
      if (await bot.settingsPanel.handleSettingsNumber(ctx0, text)) return;
    }
    const menuKey = bot.menuState.categoryForNumber(jid, text);
    if (menuKey) {
      const catText = bot.menuState.categoryText(menuKey);
      if (catText) { await sock.sendMessage(jid, { text: catText }, { quoted: msg }); }
      return;
    }

    // ----- command routing -----
    if (!text.startsWith(prefix)) return;
    const body = text.slice(prefix.length).trim();
    if (!body) return;
    const parts = body.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);
    const handler = ALL_COMMANDS[cmd];
    if (!handler) return;

    const ctx = makeCtx(bot, msg, jid, sender, senderName, args, body, {
      isGroup: isGrp, isOwner: owner,
      isBotAdmin: flags.isBotAdmin, senderIsAdmin: flags.senderIsAdmin
    });
    // React to the command message (emoji that fits the command, ✅
    // otherwise) — like other bots do. Fire and forget: reactToCommand
    // catches its own errors, so a failed reaction never delays or
    // breaks the command itself.
    reactToCommand(sock, jid, msg, cmd);
    await handler(ctx);
  } catch (e) {
    console.error('Message handler error:', e.message);
  }
}

// ---------- group join / leave ----------
async function handleParticipants(bot, update) {
  try {
    const sock = bot.sock;
    if (!sock) return;
    const { id, participants, action } = update;
    const g = bot.settings.groupSettings(id);
    for (const p of participants) {
      const name = p.split('@')[0];
      if (action === 'add' && g.welcome) {
        const text = g.welcomeText || ('👋 Welcome @' + name + ' — Malith-MD group ekata!');
        await sock.sendMessage(id, { text, mentions: [p] });
      }
      if (action === 'remove' && g.goodbye) {
        const text = g.goodbyeText || ('👋 @' + name + ' group eken giya.');
        await sock.sendMessage(id, { text, mentions: [p] });
      }
    }
  } catch (e) {
    console.error('Participants handler error:', e.message);
  }
}

// Router callbacks injected into the session manager: the manager
// owns the sockets and calls these when a message / participant
// update arrives on any bot. (The manager already ran storeMessage +
// group-admin flags + protocol/view-once branching before onMessage.)
async function onMessage(bot, msg, flags) {
  await handleMessage(bot, msg, flags);
}

async function onParticipants(bot, update) {
  await handleParticipants(bot, update);
}

// ---------- boot ----------
// Create the manager (main bot + any guest bots from ./sessions/),
// start connecting all of them, then serve the pairing website.
const manager = createSessionManager({
  maxBots: config.maxBots,
  onMessage,
  onParticipants
});

await manager.loadExistingBots();

const app = createPairingServer(manager);
app.listen(config.port, () => {
  console.log('🌐 Pairing site running on port ' + config.port + ' — open / in your browser');
});
