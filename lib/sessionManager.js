// Session manager — MULTI-SESSION Malith-MD.
//
// One process runs up to config.maxBots bots (the main bot + guest
// bots): each bot is a Bot object with its OWN Baileys socket, session
// folder, settings store, anti-edit/delete + view-once state, menu
// state and settings-panel state, so bots never see each other's
// messages or settings. The main bot keeps the exact setup it always
// had (./session, settings.json, Mongo doc 'global'); a guest bot
// gets ./sessions/<number>/, a settings-<number>.json file and Mongo
// doc 'bot:<number>'. The main bot's owner is the number actually
// paired in its session — derived from the live socket's user id when
// it opens, with config.ownerNumber only as the fallback before
// pairing — so a second deployment whose main session pairs a
// different number still has the right owner (see
// syncOwnerFromSocket). Guest bots already use their paired number.
//
// This module owns every socket and the per-bot connect/reconnect
// lifecycle (moved here from the old single-bot index.js). It does
// NOT own the message router: index.js injects onMessage(bot, msg,
// flags) and onParticipants(bot, update) callbacks (dependency
// injection — this module never imports index.js). Crash logging
// (logCrash + process handlers) stays once, in index.js.
//
// The pairing site calls manager.requestPairingCode() AFTER its own
// abuse-guard check (server/pairing.js) — the manager NEVER re-runs
// pairingGuard.tryPairingRequest, so each /pair attempt is counted
// exactly once.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  DisconnectReason,
  jidNormalizedUser,
  Browsers
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';

import config from '../config.js';
import mainSettings, { createSettingsStore } from './settings.js';
import mainAntiguard, { createAntiguard } from './antiguard.js';
import mainMenu, { createMenuState } from './menu.js';
import mainPanel, { createSettingsPanel } from './settingsPanel.js';
import { isGroup, jidToNumber } from './utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

// Fresh unpaired sockets time out after ~3 min (code 408); a pairing
// code is only issued on a socket younger than this.
const FRESH_MS = 120000;

function normalize(number) {
  return String(number || '').replace(/[^0-9]/g, '');
}

// Mask a number for anything that leaves the server (logs, /status,
// /bots): 94727845798 -> 947•••7898.
function mask(number) {
  const n = String(number || '');
  return n.slice(0, 3) + '•••' + n.slice(-4);
}

// Connection history + a log file, so a closed socket can be checked
// from the host shell. Log lines carry the bot number in brackets so
// the bots' logs stay readable.
function logLine(msg) {
  const line = new Date().toISOString() + ' ' + msg + '\n';
  try { fs.appendFileSync('./bot.log', line); } catch {}
  console.log(msg);
}

export function createSessionManager({ maxBots = 5, onMessage, onParticipants }) {
  const processStartedAt = Date.now();
  const bots = new Map(); // owner number (digits) -> Bot

  // The number actually paired in a bot's session, from the live
  // socket's user id (e.g. "9477...:23@s.whatsapp.net" -> "9477...").
  // The main bot starts life keyed by config.ownerNumber, which is
  // only the fallback before pairing: on a second deployment the main
  // session pairs a DIFFERENT number, and everything owner-related
  // (#vv destination, owner-only checks, the "Successfully Connected!"
  // message) must follow the paired number, not the config value.
  // Called when a socket opens; re-keys the bot in the map and tells
  // its antiguard the new owner. Never re-keys onto a number another
  // bot already holds (that would merge two bots).
  function syncOwnerFromSocket(bot) {
    const sock = bot.sock;
    if (!sock || !sock.user || !sock.user.id) return;
    const paired = jidToNumber(sock.user.id);
    if (!paired || paired === bot.number) return;
    if (bots.has(paired)) {
      console.log('[' + bot.number + '] paired number ' + paired + ' is already a bot — owner not changed');
      return;
    }
    const old = bot.number;
    bots.delete(old);
    bot.number = paired;
    bot.ownerNumber = paired;
    bots.set(paired, bot);
    if (bot.antiguard && typeof bot.antiguard.setOwnerNumber === 'function') {
      bot.antiguard.setOwnerNumber(paired);
    }
    logLine('[' + old + '] paired as ' + mask(paired) + ' — owner updated to the paired number');
  }

  // ---------- per-bot connection lifecycle ----------
  // A failed link attempt can close the WhatsApp socket (and a logout
  // invalidates the session). Keep each bot able to recover on its
  // own: always reconnect, clear a logged-out session, and let the
  // pairing site trigger a reconnect + retry instead of failing with
  // "Connection Closed".
  function scheduleReconnect(bot, ms) {
    if (bot.reconnectTimer) return;
    bot.reconnectTimer = setTimeout(() => {
      bot.reconnectTimer = null;
      bot.connect().catch((e) => {
        console.error('[' + bot.number + '] Reconnect failed:', e.message);
        scheduleReconnect(bot, 5000);
      });
    }, ms);
  }

  // ---------- hide-online presence ----------
  // The owner's number shows "always online" while a bot socket is
  // linked, even when the owner is not on WhatsApp at all — and the
  // owner wants last seen to still show, so the WhatsApp privacy
  // setting is not the fix (it hides online only together with last
  // seen). Every bot therefore reports itself 'unavailable' while
  // connected, so the owner's number shows last seen instead of
  // online. NEVER 'available' — the owner declined always-online
  // presence, and this is the opposite of it. Presence is
  // best-effort: a failure must never break the connection or the
  // router. Whether WhatsApp actually hides the online status when
  // the companion sends 'unavailable' can only be proven live, by
  // the owner checking the number from another WhatsApp.
  // Re-send every 1 minute, not 5: after a reconnect WhatsApp can
  // show the number online until the next re-send, and the owner
  // reported the number sometimes still shows online even when he
  // is not on WhatsApp. A shorter interval shrinks that window.
  const PRESENCE_MS = 60 * 1000; // re-send every 1 minute
  const PRESENCE_DELAY_MS = 10 * 1000; // one extra re-send 10s after open
  function sendHideOnline(bot, gen) {
    if (gen !== bot.socketGen) return; // stale socket (replaced)
    if (bot.connectionState !== 'open' || !bot.sock) return;
    try {
      const p = bot.sock.sendPresenceUpdate('unavailable');
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  }
  function startHideOnline(bot, gen) {
    stopHideOnline(bot);
    sendHideOnline(bot, gen);
    // One extra re-send shortly after open: Baileys may send its own
    // 'available' on connect, which would leave the number showing
    // online until the next interval re-send. Overriding it after
    // ~10s closes that window. Guarded by gen/state in
    // sendHideOnline, so a stale socket never sends.
    const delay = setTimeout(() => sendHideOnline(bot, gen), PRESENCE_DELAY_MS);
    if (delay && typeof delay.unref === 'function') delay.unref();
    bot.presenceDelayTimer = delay;
    const timer = setInterval(() => sendHideOnline(bot, gen), PRESENCE_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
    bot.presenceTimer = timer;
  }
  function stopHideOnline(bot) {
    if (bot.presenceDelayTimer) {
      clearTimeout(bot.presenceDelayTimer);
      bot.presenceDelayTimer = null;
    }
    if (bot.presenceTimer) {
      clearInterval(bot.presenceTimer);
      bot.presenceTimer = null;
    }
  }

  // Make sure the bot's WhatsApp socket is usable. If it is closed,
  // start a fresh connection and wait a little for it to come up.
  async function ensureConnected(bot) {
    if (bot.connectionState !== 'close' && bot.sock) return true;
    if (bot.reconnectTimer) { clearTimeout(bot.reconnectTimer); bot.reconnectTimer = null; }
    await bot.connect().catch((e) => console.error('[' + bot.number + '] Reconnect failed:', e.message));
    for (let i = 0; i < 20; i++) {
      if (bot.connectionState !== 'close' && bot.sock) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return bot.connectionState !== 'close' && !!bot.sock;
  }

  // Pick a socket to issue the pairing code on. An unpaired socket
  // times out after ~3 min (code 408) and any code it issued dies
  // with it — so a code requested on a socket close to its timeout is
  // often dead before it is typed. But NEVER close a live socket to
  // refresh it: the 20:49 log showed the server kills a socket
  // created right after an explicit close with 401 within ~1.4s. So:
  // use a live socket younger than 2 min as-is; if it is older (or
  // closed), wait for the natural reconnect cycle to bring a fresh
  // socket instead.
  async function ensureFreshSocket(bot) {
    const ageMs = Date.now() - bot.socketStartedAt;
    if (bot.connectionState !== 'close' && bot.sock && ageMs < FRESH_MS) return true;
    if (bot.connectionState === 'close' || !bot.sock) {
      await bot.connect().catch((e) => console.error('[' + bot.number + '] Reconnect failed:', e.message));
    } else {
      // Old but live: wait for the natural 408 timeout + reconnect.
      const startedAt = bot.socketStartedAt;
      for (let i = 0; i < 85; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        if (bot.socketStartedAt !== startedAt && bot.connectionState !== 'close' && bot.sock) return true;
        if (bot.connectionState === 'close' || !bot.sock) break;
      }
      await bot.connect().catch((e) => console.error('[' + bot.number + '] Reconnect failed:', e.message));
    }
    for (let i = 0; i < 20; i++) {
      if (bot.connectionState !== 'close' && bot.sock) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return bot.connectionState !== 'close' && !!bot.sock;
  }

  // Issue a pairing code on this bot's socket. If the WhatsApp socket
  // closed (e.g. after a failed link attempt), reconnect and retry
  // instead of failing at once — up to 3 attempts, same as the old
  // single-bot pairing route.
  async function requestPairingCodeOnBot(bot) {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const s = bot.sock;
        if (!s) throw new Error('bot-starting');
        const code = await s.requestPairingCode(bot.number);
        return { code };
      } catch (e) {
        lastErr = e;
        if (/connection closed/i.test(e.message || '')) {
          await ensureConnected(bot);
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        break;
      }
    }
    throw lastErr || new Error('pairing-failed');
  }

  async function connectBot(bot) {
    if (bot.connectInProgress) return;
    bot.connectInProgress = true;
    bot.connectionState = 'connecting';
    bot.socketStartedAt = Date.now();
    const gen = ++bot.socketGen;
    const tag = '[' + bot.number + ']';
    // A new socket replaces the old one — stop the old socket's
    // hide-online timer (the new socket starts its own on 'open').
    stopHideOnline(bot);
    try {
      const { state, saveCreds } = await useMultiFileAuthState(bot.sessionDir);
      // Was this session already paired when the process started? If
      // yes, a later "open" is just a restart/reconnect — no connected
      // message. If no, this run is a fresh pairing, so "open" means
      // newly linked.
      const wasRegistered = !!state.creds.registered;
      const { version } = await fetchLatestWaWebVersion();
      console.log(tag + ' 🔌 Malith-MD v' + config.version + ' starting... (Baileys ' + version.join('.') + ')');
      logLine(tag + ' 🔌 Malith-MD starting (Baileys ' + version.join('.') + ')');

      const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        auth: state,
        browser: Browsers.android('13')
      });
      bot.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;
        if (connection) bot.connectionState = connection;
        if (qr) {
          bot.lastQR = qr;
          bot.statusInfo.lastQrAt = Date.now();
          console.log(tag + ' 📱 QR code — WhatsApp > Linked Devices > Link a device > scan:');
          qrcode.generate(qr, { small: true });
          console.log(tag + ' ...or use the pairing site: http://localhost:' + config.port + ' (number eka dala 8-digit code eka ganna)');
        }
        if (connection === 'open') {
          bot.statusInfo.lastOpenAt = Date.now();
          // Owner = the number actually paired in this session.
          // Must run before the connect message below, which is
          // addressed to bot.ownerNumber.
          syncOwnerFromSocket(bot);
          logLine(tag + ' ✅ connected as ' + (sock.user && sock.user.id));
          console.log(tag + ' 🌐 Pairing site: http://localhost:' + config.port);
          // Hide online: report this bot 'unavailable' now, once more
          // 10 seconds after open, and every 1 minute while
          // connected, so the owner's number shows last seen instead
          // of always online.
          startHideOnline(bot, gen);
          // Tell the owner the bot is online — only when freshly
          // linked/paired in this run (wasRegistered was false at
          // start). Restarts and reconnects with an existing session
          // stay silent.
          if (!bot.connectMsgSent && !wasRegistered && bot.ownerNumber) {
            bot.connectMsgSent = true;
            const msg =
              '🤖 *Malith-MD Successfully Connected!* 🫶✨\n\n' +
              '📌 *Prefix:* [ # ]\n\n' +
              '➤ Use *#menu* to view commands\n\n' +
              '> ⚡ *Powered By:* Malith Nirmal';
            try { await sock.sendMessage(bot.ownerNumber + '@s.whatsapp.net', { text: msg }); } catch {}
          }
        }
        if (connection === 'close') {
          const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
            ? lastDisconnect.error.output.statusCode
            : 0;
          bot.statusInfo.lastClose = { code, at: Date.now() };
          bot.statusInfo.reconnects++;
          logLine(tag + ' ❌ Connection closed (code ' + code + '). Reconnecting in 5s... (reconnect #' + bot.statusInfo.reconnects + ')');
          if (gen !== bot.socketGen) return; // stale socket (replaced) — do not reconnect
          // This socket is dead — stop its hide-online timer. The
          // reconnect starts a fresh timer when it opens. (Placed
          // after the stale-gen return so a newer socket's timer is
          // never cleared by an old socket's close event.)
          stopHideOnline(bot);
          if (code === DisconnectReason.loggedOut) {
            // Logged out = session is dead. Clear THAT bot's session
            // dir so the next connect starts fresh and can be paired
            // again, instead of staying stuck on "Connection Closed"
            // forever. Recreate the folder in the same step: Baileys'
            // saveCreds writes into it, and deleting the folder
            // crashed the process with ENOENT.
            console.log(tag + ' ⚠️ Logged out — session eka clear karala ayeth pair karanna puluwan widiyata hadanawa.');
            try {
              fs.rmSync(bot.sessionDir, { recursive: true, force: true });
              fs.mkdirSync(bot.sessionDir, { recursive: true });
            } catch (e) {
              console.log(tag + ' Session clear karanna ba: ' + e.message);
            }
          }
          scheduleReconnect(bot, 5000);
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
          // Anti-edit / anti-delete: protocol messages (edit/revoke)
          // are handled by antiguard and never reach the router.
          if (msg.message && msg.message.protocolMessage) {
            await bot.antiguard.handleProtocol(sock, msg);
            continue;
          }
          // View-once messages: only recorded (incoming only) so a
          // later #vv can find them. There is NO auto-resend — #vv is
          // the only trigger, and the media goes to the owner's
          // private chat.
          if (msg.message && bot.antiguard.isViewOnceMessage(msg.message)) {
            await bot.antiguard.handleViewOnce(sock, msg);
            continue;
          }
          // Store group messages so a later edit/delete can be recovered.
          bot.antiguard.storeMessage(msg);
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
          if (onMessage) await onMessage(bot, msg, flags);
        }
      });

      // Message edits also arrive as update events.
      sock.ev.on('messages.update', (updates) => {
        bot.antiguard.handleUpdate(sock, updates).catch(() => {});
      });

      sock.ev.on('group-participants.update', (update) => {
        if (onParticipants) onParticipants(bot, update);
      });
    } finally {
      bot.connectInProgress = false;
    }
  }

  // ---------- Bot construction ----------
  function buildBot({ number, isMain, ownerName, sessionDir, settings, antiguard, menuState, settingsPanel }) {
    const bot = {
      number,
      isMain,
      ownerNumber: number,
      ownerName,
      sessionDir,
      settings,
      antiguard,
      menuState,
      settingsPanel,
      sock: null,
      connectionState: 'connecting',
      socketGen: 0,
      socketStartedAt: Date.now(),
      reconnectTimer: null,
      presenceTimer: null, // re-sends 'unavailable' while connected (hide online)
      presenceDelayTimer: null, // one extra 'unavailable' 10s after open
      connectInProgress: false,
      connectMsgSent: false,
      lastQR: null,
      statusInfo: {
        startedAt: Date.now(),
        reconnects: 0,
        lastClose: null, // { code, at }
        lastOpenAt: null,
        lastQrAt: null
      }
    };
    bot.connect = () => connectBot(bot);
    bot.ensureConnected = () => ensureConnected(bot);
    bot.ensureFreshSocket = () => ensureFreshSocket(bot);
    bot.requestPairingCode = () => requestPairingCodeOnBot(bot);
    bot.syncOwnerFromSocket = () => syncOwnerFromSocket(bot);
    bot.getStatus = () => ({
      number: mask(bot.number),
      isMain: bot.isMain,
      connectionState: bot.connectionState,
      socketAgeSec: Math.floor((Date.now() - bot.socketStartedAt) / 1000),
      hasSocket: !!bot.sock,
      reconnects: bot.statusInfo.reconnects,
      lastClose: bot.statusInfo.lastClose,
      lastOpenAt: bot.statusInfo.lastOpenAt
    });
    return bot;
  }

  // The MAIN bot: the exact setup it always had — ./session,
  // settings.json, Mongo doc 'global'. It starts keyed by
  // config.ownerNumber, which is only the fallback before pairing:
  // when its socket opens, syncOwnerFromSocket re-keys it to the
  // number actually paired in its session (second deployment: a
  // different number), so look the main bot up by isMain, never by
  // config.ownerNumber. The module singleton instances are used.
  async function createMainBot() {
    const bot = buildBot({
      number: config.ownerNumber,
      isMain: true,
      ownerName: config.ownerName,
      sessionDir: config.sessionDir,
      settings: mainSettings,
      antiguard: mainAntiguard,
      menuState: mainMenu,
      settingsPanel: mainPanel
    });
    bots.set(bot.number, bot);
    await bot.settings.init();
    return bot;
  }

  // Build a guest bot's dirs + per-bot instances and sync its
  // settings. Does NOT connect — the caller starts the socket.
  async function buildGuestBot(number) {
    const sessionDir = path.join(config.sessionsDir, number);
    fs.mkdirSync(sessionDir, { recursive: true });
    const settingsFile = path.join(ROOT, 'settings-' + number + '.json');
    const settings = createSettingsStore({ file: settingsFile, mongoId: 'bot:' + number });
    const antiguard = createAntiguard({ ownerNumber: number, settings });
    const menuState = createMenuState(settings);
    const settingsPanel = createSettingsPanel(settings);
    const bot = buildBot({
      number,
      isMain: false,
      ownerName: 'Guest',
      sessionDir,
      settings,
      antiguard,
      menuState,
      settingsPanel
    });
    bots.set(number, bot);
    await bot.settings.init();
    return bot;
  }

  // ---------- manager API ----------
  // The main bot, by its isMain flag — NOT by config.ownerNumber.
  // The main bot is re-keyed to its actually-paired number when its
  // socket opens (second deployment: a different number), so a lookup
  // by the config number would miss it after pairing.
  function getMainBot() {
    for (const bot of bots.values()) {
      if (bot.isMain) return bot;
    }
    return undefined;
  }

  function getBot(number) {
    return bots.get(normalize(number));
  }

  // A bot counts as LINKED once its socket has ever opened a
  // WhatsApp connection (lastOpenAt set) or is open right now. A bot
  // created by a pairing attempt that never linked (still
  // 'connecting', lastOpenAt null) must NOT appear on the pairing
  // site — the owner asked that an unlinked number never be shown
  // there. It still keeps its slot and its session, so the number
  // can still be paired later. Only the site's list is filtered:
  // freeSlots() still counts every bot, so the slot cap is enforced
  // unchanged, and /status still lists every bot for diagnostics.
  function isLinked(bot) {
    return bot.connectionState === 'open'
      || (bot.statusInfo && bot.statusInfo.lastOpenAt != null);
  }

  function toBotRow(bot) {
    return {
      number: mask(bot.number),
      masked: mask(bot.number),
      isMain: bot.isMain,
      state: bot.connectionState,
      uptimeSec: Math.floor((Date.now() - bot.socketStartedAt) / 1000)
    };
  }

  // Bots carry masked numbers only (e.g. 947•••7898) — a full number
  // never leaves the server (GET /bots returns this list directly).
  function listBots() {
    return [...bots.values()].map(toBotRow);
  }

  // The pairing site's list: LINKED bots only (see isLinked above).
  // Unlinked bots are hidden here but keep their slot (freeSlots
  // counts them) and their session (they can still be paired).
  function listLinkedBots() {
    return [...bots.values()].filter(isLinked).map(toBotRow);
  }

  function freeSlots() {
    return maxBots - bots.size;
  }

  function isFull() {
    return bots.size >= maxBots;
  }

  // Create the main bot + one bot per existing guest session dir
  // (./sessions/<number>/), then start connecting all of them.
  // A guest dir whose session was cleared/logged out still gets a bot
  // — it can re-pair. Returns the Bot objects.
  async function loadExistingBots() {
    await createMainBot();
    try {
      if (fs.existsSync(config.sessionsDir)) {
        for (const entry of fs.readdirSync(config.sessionsDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const number = normalize(entry.name);
          if (!number || bots.has(number)) continue;
          if (bots.size >= maxBots) break;
          try {
            await buildGuestBot(number);
          } catch (e) {
            console.error('[' + number + '] guest bot load failed:', e.message);
          }
        }
      }
    } catch (e) {
      console.error('Guest session scan failed:', e.message);
    }
    for (const bot of bots.values()) {
      bot.connect().catch((e) => console.error('[' + bot.number + '] connect failed:', e.message));
    }
    return [...bots.values()];
  }

  // Create a guest bot for a new number: its own dirs + instances,
  // settings synced, then connect. Throws 'already-exists' /
  // 'slots-full'.
  async function createGuestBot(number) {
    number = normalize(number);
    if (bots.has(number)) throw new Error('already-exists');
    if (bots.size >= maxBots) throw new Error('slots-full');
    const bot = await buildGuestBot(number);
    bot.connect().catch((e) => console.error('[' + number + '] connect failed:', e.message));
    return bot;
  }

  // Get a pairing code for a number. NEVER calls the pairing guard —
  // the /pair route already counted the attempt exactly once.
  // Throws 'already-paired' (bot open), 'slots-full', 'bot-starting'.
  async function requestPairingCode(number) {
    number = normalize(number);
    let bot = bots.get(number);
    if (bot) {
      if (bot.connectionState === 'open') throw new Error('already-paired');
      const fresh = await bot.ensureFreshSocket();
      if (!fresh) throw new Error('bot-starting');
      return bot.requestPairingCode();
    }
    if (bots.size >= maxBots) throw new Error('slots-full');
    bot = await createGuestBot(number);
    // A brand-new bot's socket is fresh by definition — wait for the
    // socket to exist, up to ~10 s.
    for (let i = 0; i < 20; i++) {
      if (bot.sock && bot.connectionState !== 'close') break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!bot.sock) throw new Error('bot-starting');
    return bot.requestPairingCode();
  }

  // That bot's last QR; with no number, the most recent QR among
  // unpaired bots, else null.
  function getQR(number) {
    if (number) {
      const bot = bots.get(normalize(number));
      return bot ? bot.lastQR : null;
    }
    let best = null;
    for (const bot of bots.values()) {
      if (bot.connectionState === 'open' || !bot.lastQR) continue;
      if (!best || (bot.statusInfo.lastQrAt || 0) > (best.statusInfo.lastQrAt || 0)) best = bot;
    }
    return best ? best.lastQR : null;
  }

  // Aggregate diagnostics for ALL sessions (main + guests).
  // Numbers are masked.
  function getStatus() {
    return {
      bot: 'Malith-MD',
      uptimeSec: Math.floor((Date.now() - processStartedAt) / 1000),
      mongo: mainSettings.mongoStatus(),
      freeSlots: freeSlots(),
      maxBots,
      bots: [...bots.values()].map((bot) => bot.getStatus())
    };
  }

  return {
    maxBots,
    bots,
    getMainBot,
    getBot,
    listBots,
    listLinkedBots,
    freeSlots,
    isFull,
    loadExistingBots,
    createGuestBot,
    requestPairingCode,
    getQR,
    getStatus
  };
}
