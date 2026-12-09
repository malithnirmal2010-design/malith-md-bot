// Malith-MD — main entry.
// Connects to WhatsApp with Baileys (multi-device), serves the pairing
// website, routes @commands, welcome/goodbye, antilink/antispam.
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  DisconnectReason,
  downloadContentFromMessage,
  getContentType,
  jidNormalizedUser,
  Browsers
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';

import config from './config.js';
import settings from './lib/settings.js';
import { categoryForNumber, categoryText, menuPendingAt } from './lib/menu.js';
import { peekPending, handleDownloadChoice } from './lib/youtube.js';
import { jidToNumber, isOwner, isGroup } from './lib/utils.js';
import { createPairingServer } from './server/pairing.js';

import mainCmds from './commands/main.js';
import downloadCmds from './commands/download.js';
import groupCmds from './commands/group.js';
import toolsCmds from './commands/tools.js';
import ownerCmds from './commands/owner.js';

const ALL_COMMANDS = { ...mainCmds, ...downloadCmds, ...groupCmds, ...toolsCmds, ...ownerCmds };

let sock = null;
const sessions = new Set(); // numbers paired through the website
let lastQR = null; // latest QR string from WhatsApp (for the site's QR option)

// ---------- connection state / reconnect ----------
// A failed link attempt can close the WhatsApp socket (and a logout
// invalidates the session). Keep the bot able to recover on its own:
// always reconnect, clear a logged-out session, and let the pairing
// site trigger a reconnect + retry instead of failing with
// "Connection Closed".
import fs from 'node:fs';
let connectionState = 'connecting'; // 'connecting' | 'open' | 'close'
let reconnectTimer = null;
let connectInProgress = false;
let socketGen = 0; // bumped on every connect; stale sockets must not reconnect
let socketStartedAt = Date.now();
let connectMsgSent = false; // "Successfully Connected" goes to the owner only on a fresh pairing, never on restarts/reconnects

// ---------- diagnostics ----------
// Connection history + a log file, so a closed socket can be checked
// from the host shell (the panel's live console stream does not work).
const statusInfo = {
  startedAt: Date.now(),
  reconnects: 0,
  lastClose: null, // { code, at }
  lastOpenAt: null,
  lastQrAt: null
};
function logLine(msg) {
  const line = new Date().toISOString() + ' ' + msg + '\n';
  try { fs.appendFileSync('./bot.log', line); } catch {}
  console.log(msg);
}
function getStatus() {
  return {
    bot: 'Malith-MD',
    uptimeSec: Math.floor((Date.now() - statusInfo.startedAt) / 1000),
    connectionState,
    socketAgeSec: Math.floor((Date.now() - socketStartedAt) / 1000),
    hasSocket: !!sock,
    mongo: settings.mongoStatus(),
    reconnects: statusInfo.reconnects,
    lastClose: statusInfo.lastClose,
    lastOpenAt: statusInfo.lastOpenAt,
    lastQrAt: statusInfo.lastQrAt
  };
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

// Pick a socket to issue the pairing code on. An unpaired socket
// times out after ~3 min (code 408) and any code it issued dies with
// it — so a code requested on a socket close to its timeout is often
// dead before it is typed. But NEVER close a live socket to refresh
// it: the 20:49 log showed the server kills a socket created right
// after an explicit close with 401 within ~1.4s. So: use a live
// socket younger than 2 min as-is; if it is older (or closed), wait
// for the natural reconnect cycle to bring a fresh socket instead.
async function ensureFreshSocket() {
  const FRESH_MS = 120000;
  const ageMs = Date.now() - socketStartedAt;
  if (connectionState !== 'close' && sock && ageMs < FRESH_MS) return true;
  if (connectionState === 'close' || !sock) {
    await connect().catch((e) => console.error('Reconnect failed:', e.message));
  } else {
    // Old but live: wait for the natural 408 timeout + reconnect.
    const startedAt = socketStartedAt;
    for (let i = 0; i < 85; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if (socketStartedAt !== startedAt && connectionState !== 'close' && sock) return true;
      if (connectionState === 'close' || !sock) break;
    }
    await connect().catch((e) => console.error('Reconnect failed:', e.message));
  }
  for (let i = 0; i < 20; i++) {
    if (connectionState !== 'close' && sock) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return connectionState !== 'close' && !!sock;
}

function scheduleReconnect(ms) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect().catch((e) => {
      console.error('Reconnect failed:', e.message);
      scheduleReconnect(5000);
    });
  }, ms);
}

// Make sure the WhatsApp socket is usable. If it is closed, start a
// fresh connection and wait a little for it to come up.
async function ensureConnected() {
  if (connectionState !== 'close' && sock) return true;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  await connect().catch((e) => console.error('Reconnect failed:', e.message));
  for (let i = 0; i < 20; i++) {
    if (connectionState !== 'close' && sock) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return connectionState !== 'close' && !!sock;
}

// ---------- pairing website ----------
const app = createPairingServer(() => sock, sessions, ensureConnected, () => lastQR, getStatus, ensureFreshSocket);
app.listen(config.port, () => {
  console.log('🌐 Pairing site running on port ' + config.port + ' — open / in your browser');
});

// ---------- reminders ----------
function scheduleReminders() {
  const list = settings.load().reminders || [];
  for (const r of list) {
    if (r.daily) continue; // handled by the minute checker below
    const delay = r.at - Date.now();
    if (delay <= 0) continue;
    setTimeout(() => {
      if (sock) sock.sendMessage(r.jid, { text: '⏰ *Reminder*\n' + r.text }).catch(() => {});
      const cur = settings.load();
      cur.reminders = (cur.reminders || []).filter(x => x.id !== r.id);
      settings.save();
    }, delay);
  }
}
// Daily reminders: check every minute.
setInterval(() => {
  if (!sock) return;
  const now = new Date();
  const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  for (const r of (settings.load().reminders || [])) {
    if (r.daily === hhmm) {
      sock.sendMessage(r.jid, { text: '⏰ *Daily Reminder*\n' + r.text }).catch(() => {});
    }
  }
}, 60000);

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

function makeCtx(sock, msg, jid, sender, senderName, args, body, flags) {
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
    sessions,
    isGroup: !!flags.isGroup,
    isOwner: !!flags.isOwner,
    isBotAdmin: !!flags.isBotAdmin,
    senderIsAdmin: !!flags.senderIsAdmin,
    reply: async (text) => sock.sendMessage(jid, { text }, { quoted: msg }),
    downloadQuoted: () => downloadQuoted(msg)
  };
}

// ---------- main message router ----------
async function handleMessage(sock, msg, flags) {
  try {
    const jid = msg.key.remoteJid;
    if (!jid) return;
    const sender = msg.key.participant || jid;
    // fromMe = sent from the linked account itself, so it is always the owner.
    // (In groups WhatsApp identifies senders by a hidden LID, not the phone
    // number, so checking the number here wrongly dropped the owner's messages.)
    const senderName = msg.pushName || sender.split('@')[0];
    const s = settings.load();
    const prefix = s.prefix || config.prefix;

    // List / button replies from @menu: rowId looks like "@ping" or "@cat group".
    const listResp = msg.message && msg.message.listResponseMessage;
    const btnResp = msg.message && msg.message.buttonsResponseMessage;
    let text = getText(msg);
    if (listResp && listResp.singleSelectReply) text = listResp.singleSelectReply.selectedRowId || '';
    else if (btnResp && btnResp.selectedButtonId) text = btnResp.selectedButtonId;
    if (!text) return;

    const isGrp = isGroup(jid);
    // Owner = the linked account itself (fromMe), the owner number, or the
    // owner's hidden group ID (LID) matching the bot's own LID.
    const ownerLid = sock.user && sock.user.lid;
    const owner = msg.key.fromMe || isOwner(sender, config.ownerNumber)
      || (!!ownerLid && jidNormalizedUser(sender) === jidNormalizedUser(ownerLid));
    // (Incoming-message logging was removed 2026-12-09: it wrote every
    // message's text to bot.log. Connection open/close lines are still
    // logged — they are rare and small.)

    // Private mode: only the owner can use the bot.
    if (s.mode === 'private' && !owner) return;

    // ----- group guards: antilink / antispam -----
    if (isGrp) {
      const g = settings.groupSettings(jid);
      const lower = text.toLowerCase();
      const hasLink = /https?:\/\/|chat\.whatsapp\.com|wa\.me\//.test(lower);
      if (g.antilink !== 'off' && hasLink) {
        const isWaOnly = g.antilink === 'wa';
        const isWaLink = /chat\.whatsapp\.com|wa\.me\//.test(lower);
        if (!isWaOnly || isWaLink) {
          try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
          if (g.antilinkAction === 'warn') {
            const ctx = makeCtx(sock, msg, jid, sender, senderName, ['@' + sender.split('@')[0]], '', {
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

    // Numbered replies: "1".."5" within 10 min of .menu shows that category;
    // "1"/"2" within 15 min of .song/.video downloads that choice.
    // If both are pending, the most recently created one wins "1"/"2"
    // ("3".."5" can only be a menu reply, so it falls through to the menu).
    const dlPending = peekPending(jid);
    const menuKey = categoryForNumber(jid, text);
    const menuAt = menuPendingAt(jid);
    const isDlNum = /^\s*[12]\s*$/.test(text);
    if (dlPending && menuKey && menuAt !== null) {
      if (dlPending.createdAt >= menuAt) {
        if (isDlNum) { await handleDownloadChoice(sock, jid, msg, dlPending, text.trim()); return; }
      } else {
        const catText = categoryText(menuKey);
        if (catText) { await sock.sendMessage(jid, { text: catText }, { quoted: msg }); }
        return;
      }
    } else if (dlPending && isDlNum) {
      await handleDownloadChoice(sock, jid, msg, dlPending, text.trim());
      return;
    }
    if (menuKey) {
      const catText = categoryText(menuKey);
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

    const ctx = makeCtx(sock, msg, jid, sender, senderName, args, body, {
      isGroup: isGrp, isOwner: owner,
      isBotAdmin: flags.isBotAdmin, senderIsAdmin: flags.senderIsAdmin
    });
    await handler(ctx);
  } catch (e) {
    console.error('Message handler error:', e.message);
  }
}

// ---------- group join / leave ----------
async function handleParticipants(sock, update) {
  try {
    const { id, participants, action } = update;
    const g = settings.groupSettings(id);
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

// ---------- poll votes ----------
function handlePollUpdate(msg) {
  try {
    const upd = msg.message && msg.message.pollUpdateMessage;
    if (!upd) return;
    const jid = msg.key.remoteJid;
    const poll = toolsCmds._polls[jid];
    if (!poll) return;
    const voter = msg.key.participant || msg.key.remoteJid;
    const opts = (upd.vote && upd.vote.selectedOptions) || [];
    poll.votes[voter] = opts.map(o => {
      if (typeof o === 'number') return o;
      const idx = poll.options.indexOf(o);
      return idx >= 0 ? idx : 0;
    });
  } catch {}
}

// ---------- connect ----------
async function connect() {
  if (connectInProgress) return;
  connectInProgress = true;
  connectionState = 'connecting';
  socketStartedAt = Date.now();
  const gen = ++socketGen;
  try {
  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir);
  // Was this session already paired when the process started? If yes,
  // a later "open" is just a restart/reconnect — no connected message.
  // If no, this run is a fresh pairing, so "open" means newly linked.
  const wasRegistered = !!state.creds.registered;
  const { version } = await fetchLatestWaWebVersion();
  console.log('🔌 Malith-MD v' + config.version + ' starting... (Baileys ' + version.join('.') + ')');
  logLine('🔌 Malith-MD starting (Baileys ' + version.join('.') + ')');

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    auth: state,
    browser: Browsers.ubuntu('Chrome')
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (connection) connectionState = connection;
    if (qr) {
      lastQR = qr;
      statusInfo.lastQrAt = Date.now();
      console.log('📱 QR code — WhatsApp > Linked Devices > Link a device > scan:');
      qrcode.generate(qr, { small: true });
      console.log('...or use the pairing site: http://localhost:' + config.port + ' (number eka dala 8-digit code eka ganna)');
    }
    if (connection === 'open') {
      statusInfo.lastOpenAt = Date.now();
      logLine('✅ Malith-MD connected as ' + (sock.user && sock.user.id));
      console.log('🌐 Pairing site: http://localhost:' + config.port);
      scheduleReminders();
      // Tell the owner the bot is online — only when freshly linked/paired
      // in this run (wasRegistered was false at start). Restarts and
      // reconnects with an existing session stay silent.
      if (!connectMsgSent && !wasRegistered && config.ownerNumber) {
        connectMsgSent = true;
        const msg =
          '🤖 *Malith-MD Successfully Connected!* 🫶✨\n\n' +
          '📌 *Prefix:* [ . ]\n' +
          '⚙️ *Settings:* .settings\n\n' +
          '➤ Use *.menu* to view commands\n' +
          '➤ Use *.cinesub <name>* for Movies\n' +
          '➤ Use *.cinetv <name>* for TV Shows\n\n' +
          '> ⚡ *Powered By:* Malith Nirmal';
        try { await sock.sendMessage(config.ownerNumber + '@s.whatsapp.net', { text: msg }); } catch {}
      }
    }
    if (connection === 'close') {
      const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
        ? lastDisconnect.error.output.statusCode
        : 0;
      statusInfo.lastClose = { code, at: Date.now() };
      statusInfo.reconnects++;
      logLine('❌ Connection closed (code ' + code + '). Reconnecting in 5s... (reconnect #' + statusInfo.reconnects + ')');
      if (gen !== socketGen) return; // stale socket (replaced) — do not reconnect
      if (code === DisconnectReason.loggedOut) {
        // Logged out = session is dead. Clear it so the next connect
        // starts fresh and can be paired again, instead of staying
        // stuck on "Connection Closed" forever. Recreate the folder
        // in the same step: Baileys' saveCreds writes into it, and
        // deleting the folder crashed the process with ENOENT.
        console.log('⚠️ Logged out — session eka clear karala ayeth pair karanna puluwan widiyata hadanawa.');
        try {
          fs.rmSync(config.sessionDir, { recursive: true, force: true });
          fs.mkdirSync(config.sessionDir, { recursive: true });
        } catch (e) {
          console.log('Session clear karanna ba: ' + e.message);
        }
      }
      scheduleReconnect(5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      if (msg.message && msg.message.pollUpdateMessage) { handlePollUpdate(msg); continue; }
      // Group admin flags (bot admin? sender admin?) for group commands.
      const flags = { isBotAdmin: false, senderIsAdmin: false };
      const jid = msg.key && msg.key.remoteJid;
      if (jid && isGroup(jid)) {
        try {
          const meta = await sock.groupMetadata(jid);
          const me = jidNormalizedUser(sock.user.id);
          const sender = msg.key.participant || jid;
          const meEntry = meta.participants.find(p => jidNormalizedUser(p.id) === me);
          const senderEntry = meta.participants.find(p => jidNormalizedUser(p.id) === jidNormalizedUser(sender));
          flags.isBotAdmin = !!(meEntry && meEntry.admin);
          flags.senderIsAdmin = !!(senderEntry && senderEntry.admin);
        } catch {}
      }
      await handleMessage(sock, msg, flags);
    }
  });

  sock.ev.on('group-participants.update', (update) => handleParticipants(sock, update));
  } finally {
    connectInProgress = false;
  }
}

// Sync settings with MongoDB first (if MONGODB_URI is set), then connect.
settings.init().catch(() => {}).finally(() => {
  connect().catch(e => {
    console.error('Failed to start Malith-MD:', e);
    process.exit(1);
  });
});
