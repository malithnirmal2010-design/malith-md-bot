// Anti-edit / anti-delete / view-once recovery ("vv").
// Antiedit and antidelete work in groups AND private 1:1 chats: ON by
// default in private chats, OFF in groups unless a group admin
// explicitly turns them on with #antiedit on / #antidelete on.
// vv: NO auto-resend. Reply to a view-once message with #vv and the
// media goes to the owner's private ("You") chat — never to the chat
// where #vv was typed. Resends use a DILA-style details panel with
// Malith-MD branding.
// Storage is in-memory only (text fully; media under 10 MB cached
// briefly on disk). Nothing is logged — no message text is written to
// any file.
//
// Multi-session: createAntiguard({ ownerNumber, settings }) builds one
// instance per bot. Each instance has its OWN message store, view-once
// store, owner JID (#vv destination) and cache dir, so bots never see
// each other's messages. The module-level exports below are the MAIN
// bot instance (config.ownerNumber + the default settings singleton)
// and behave exactly as before.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadContentFromMessage, getContentType } from '@whiskeysockets/baileys';
import config from '../config.js';
import defaultSettings from './settings.js';
import { pairSiteUrl, jidToNumber } from './utils.js';

const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
const MAX_PER_CHAT = 200;
const MAX_TOTAL = 3000;
const KEEP_MS = 2 * 60 * 60 * 1000; // 2 hours
// Bot-name line under every photo/media message the bot sends.
const BRAND = '\n© Malith-MD';

// ---------- anti-delete / anti-edit panel ----------
// DILA-style details panel, Malith-MD branding. The content shown is
// the ORIGINAL text (before edit / before delete). The pairing-site
// link comes from the shared pairSiteUrl() helper (PAIR_SITE_URL env
// var, bot-hosting URL by default) — never hardcoded here.
const TYPE_LABEL = { image: 'Image', video: 'Video', audio: 'Audio', document: 'Document', sticker: 'Sticker' };
// Mathematical bold sans-serif capitals (U+1D5D4..), written as
// escapes so the exact glyphs survive any editor.
const TITLE_DELETE = '𝗔𝗡𝗧𝗜 𝗗𝗘𝗟𝗘𝗧𝗘';
const TITLE_EDIT = '𝗔𝗡𝗧𝗜 𝗘𝗗𝗜𝗧';
const TITLE_DETAILS = '𝗗𝗘𝗧𝗔𝗜𝗟𝗦';
const PANEL_HEAD = '*♻️⃝⃘̉̉̉━⋆─⋆──❂*';
const PANEL_BAR = '*┗' + '━'.repeat(13) + '❂*';
const PANEL_BAR_END = '*┗' + '━'.repeat(13) + '❥❥❥*';

// "2026-12-10 · 03:57 PM" in Asia/Colombo.
function fmtColombo(ts) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Colombo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: true
  }).formatToParts(new Date(ts));
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return get('year') + '-' + get('month') + '-' + get('day') + ' · ' + get('hour') + ':' + get('minute') + ' ' + get('dayPeriod');
}

function keyOf(jid, id) { return jid + '|' + id; }

function extractText(message) {
  if (!message) return '';
  return message.conversation
    || (message.extendedTextMessage && message.extendedTextMessage.text)
    || (message.imageMessage && message.imageMessage.caption)
    || (message.videoMessage && message.videoMessage.caption)
    || '';
}

function mediaKind(message) {
  const type = getContentType(message);
  const map = {
    imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio',
    documentMessage: 'document', stickerMessage: 'sticker'
  };
  return map[type] || null;
}

function fileLengthOf(message) {
  const type = getContentType(message);
  const m = message && message[type];
  if (!m || m.fileLength === undefined || m.fileLength === null) return 0;
  const n = Number(m.fileLength);
  return Number.isFinite(n) ? n : 0;
}

function isGroupJid(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

// Chats the guards cover: groups AND private 1:1 chats (user JID or
// hidden LID). Broadcast/status and anything else is excluded.
function isGuardChat(jid) {
  return isGroupJid(jid)
    || (typeof jid === 'string' && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')));
}

// Peel ephemeralMessage wrappers (disappearing-message chats wrap the
// real content). Does NOT unwrap viewOnce — that is detected separately.
function unwrapEphemeral(message) {
  let m = message;
  for (let i = 0; i < 5 && m && m.ephemeralMessage; i++) {
    m = m.ephemeralMessage.message;
  }
  return m;
}

// A media message carrying the viewOnce flag itself. Newer WhatsApp
// sends view-once as a plain image/video/audio message with
// viewOnce: true instead of the viewOnceMessageV2 wrapper — checking
// only the wrapper keys missed these entirely (no auto-resend, no
// record for #vv, so #vv said "not a view-once" on a real unopened
// view-once photo).
function flaggedViewOnce(m) {
  if (!m) return false;
  for (const t of ['imageMessage', 'videoMessage', 'audioMessage']) {
    if (m[t] && m[t].viewOnce === true) return true;
  }
  return false;
}

// True when the message is a view-once message, including ones wrapped
// in ephemeralMessage and the V2Extension form, and the newer flag
// form (media message with viewOnce: true). The upsert handler in
// index.js uses this.
function isViewOnceMessage(message) {
  const m = unwrapEphemeral(message);
  if (!m) return false;
  return !!(m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension) || flaggedViewOnce(m);
}

// View-once: extract the inner media and resend it as a normal message.
// Unwraps ephemeralMessage first, so wrapped view-once messages work.
// For the flag form (media with viewOnce: true) the media message
// itself is the content.
function viewOnceInner(message) {
  const m = unwrapEphemeral(message);
  if (!m) return null;
  const vo = m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension;
  if (vo) return unwrapEphemeral(vo.message) || null;
  if (flaggedViewOnce(m)) return m;
  return null;
}

// The media object inside a media message, or null.
function mediaOf(message) {
  if (!message) return null;
  const type = getContentType(message);
  return (type && message[type]) || null;
}

// True when the media object has everything downloadContentFromMessage
// needs: a mediaKey to derive the decryption keys, and a url or
// directPath to fetch the encrypted bytes from.
function hasDownloadFields(message) {
  const m = mediaOf(message);
  return !!(m && m.mediaKey && (m.directPath || m.url));
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('reupload timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// What to tell the user when a view-once download fails. A 404/410
// means the media is gone from WhatsApp's server (opened or expired)
// — only then is the old "opened/expired" message honest. Any other
// failure (no download link in the message, empty media key, MAC or
// network error) is a download failure, not proof it was opened.
function downloadErrorText(e) {
  const status = e && e.output && e.output.statusCode;
  if (status === 404 || status === 410) {
    return '❌ Me view-once eka open karala / expire wela — ayeth ganna ba.';
  }
  const msg = (e && e.message) || '';
  if (/No valid media URL or directPath|Cannot derive from empty media key/i.test(msg)) {
    return '❌ Me view-once eke media eka download karanna ba.';
  }
  return '❌ Me view-once eka download karanna ba — ayeth try karanna.';
}

// True when WhatsApp withheld every media field from this view-once
// message: no mediaKey, no url / directPath / thumbnailDirectPath.
// That is the November 2026 server policy for view-once on web-class
// companions (Baileys #2930) — the media was never sent to the bot,
// so there is nothing to download and no re-upload to attempt. An
// empty Buffer counts as no key (Baileys #2907: quoted view-once
// carries an empty mediaKey).
function mediaWithheld(message) {
  const m = mediaOf(message);
  if (!m) return false;
  const key = m.mediaKey;
  const hasKey = !!(key && key.length > 0);
  return !hasKey && !m.url && !m.directPath && !m.thumbnailDirectPath;
}

const WITHHELD_TEXT = '❌ Me view-once eke media eka WhatsApp bot ekata yawan ne. Phone eken open karala balanna.';

// Message for #vv on Malith's own sent view-once: those are refused.
const OWN_VV_TEXT = '❌ Me view-once eka oyala yawapu ekak.';

// ---------- view-once download ----------
// Why the download fails (found 2026-12-10, live test 4:37 pm): a fresh,
// unopened view-once photo arrived, no auto-resend appeared, and #vv
// answered "opened/expired" — wrong, the photo was unopened. The real
// causes, reproduced locally in /tmp/vv-download-test/harness.mjs:
//  (a) the incoming media can carry NO url/directPath (thumbnail only),
//      so downloadContentFromMessage throws 'No valid media URL or
//      directPath present in message';
//  (b) the #vv quote keeps the viewOnce flag but no media fields, and the
//      old code trusted the quote instead of the stored original.
// Baileys issue #2907 is the same family ('Cannot derive from empty
// media key'). The remedy for (a) is Baileys' own re-upload request:
// sock.updateMediaMessage asks the sender's phone to re-upload the
// media, which fills in a fresh directPath/url on the message object.
// Baileys' wait for the phone's answer has NO timeout, so it is raced
// against our own 20 s cap — a phone that never answers must not stall
// the bot.
//
// 2026-12-10, live test 5:32 pm (after the d7781e3 deploy): #vv on a
// fresh unopened photo now answers "media eka download karanna ba" —
// the missing-URL branch. Root cause, proven against Baileys 7.1.1 and
// Baileys issue #2930: since WhatsApp's November 2026 update the server
// WITHHOLDS view-once media from web-class companions. This bot links
// as a web device (Browsers.ubuntu('Chrome')), so the photo arrives as
// a flag-form imageMessage with NO url, NO directPath, NO
// thumbnailDirectPath and an EMPTY mediaKey. Nothing can be downloaded
// (no fields, no key to derive decryption keys from), the thumbnail
// fallback cannot run, and the re-upload cannot even be built —
// encryptMediaRetryRequest reads mediaKey.length and throws TypeError
// on an empty key (proven with the real Baileys code), so the phone is
// never asked. Even a successful re-upload would not help: the phone
// re-encrypts with a key it does not share with linked devices. And
// Baileys 7.1.1 explicitly excludes 'view_once_unavailable_fanout'
// from placeholder resend, so there is no fallback path for web-class
// sessions. The ONLY fix reported working (issue #2930, confirmed by
// multiple projects) is re-pairing the bot as a phone-class device
// (Browsers.android('13')) — that needs the session wiped and Malith
// to pair again, so it is a decision for him, not a silent code change.
// Until then #vv answers the withheld message honestly (see
// mediaWithheld / WITHHELD_TEXT below) instead of a vague download error.
const REUPLOAD_TIMEOUT_MS = 20000;

// One antiguard instance per bot. `ownerNumber` is that bot's owner
// number (no '+'); `settings` is that bot's settings instance
// (load/groupSettings/antideleteEnabled/antieditEnabled/setAntidelete/
// setAntiedit/setGroup). Everything stateful — message store,
// view-once store, owner JID, cache dir, sweep timer — is per-instance.
export function createAntiguard({ ownerNumber, settings }) {
  // `owner` is this bot's owner number — the number actually paired in
  // its session. It starts as the number passed in (config.ownerNumber
  // for the main bot, the guest's number for a guest) and is corrected
  // by setOwnerNumber() when the socket opens with a different paired
  // number (second deployment: the main bot pairs a different number).
  // #vv and the owner checks read it live, so they always follow the
  // actually-paired number, never a stale config value.
  let owner = ownerNumber;
  // #vv destination: the owner's own private ("You") chat. Sending to
  // his own number delivers to the message-yourself chat.
  let OWNER_JID = owner + '@s.whatsapp.net';
  const CACHE_DIR = path.join(os.tmpdir(), 'malith-md-antiguard-' + ownerNumber);
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch {}

  // key: `${jid}|${messageId}` -> entry
  const store = new Map();

  function prune() {
    // Drop oldest entries first (Map keeps insertion order).
    while (store.size > MAX_TOTAL) {
      const first = store.keys().next().value;
      removeEntry(first);
    }
  }

  function removeEntry(key) {
    const e = store.get(key);
    if (!e) return;
    store.delete(key);
    if (e.mediaPath) { try { fs.unlinkSync(e.mediaPath); } catch {} }
  }

  // ---------- view-once records ----------
  // Incoming view-once messages, keyed by `${jid}|${messageId}`, so #vv
  // can still find one after WhatsApp strips the viewOnce wrapper from
  // the quoted message. Stores only the inner media message (metadata +
  // media key), never the downloaded bytes. Private chats included.
  // (View-once messages are NOT kept in the anti-edit/delete store:
  // they must be resent immediately, not on edit/delete.)
  const viewOnceStore = new Map();

  function recordViewOnce(jid, id, inner, fullMsg) {
    if (!jid || !id || !inner) return;
    // fullMsg is the whole incoming WAMessage: #vv needs it for a
    // re-upload request (sock.updateMediaMessage needs message.key).
    viewOnceStore.set(keyOf(jid, id), { jid, id, inner, msg: fullMsg || null, kind: mediaKind(inner), createdAt: Date.now() });
    pruneViewOnce();
  }

  function pruneViewOnce() {
    const now = Date.now();
    for (const [key, e] of viewOnceStore) {
      if (now - e.createdAt > KEEP_MS) viewOnceStore.delete(key);
    }
    while (viewOnceStore.size > MAX_TOTAL) {
      const first = viewOnceStore.keys().next().value;
      viewOnceStore.delete(first);
    }
  }

  // Periodic sweep: drop entries older than KEEP_MS (and their files).
  setInterval(() => {
    const now = Date.now();
    for (const [key, e] of store) {
      if (now - e.createdAt > KEEP_MS) removeEntry(key);
    }
    pruneViewOnce();
  }, 30 * 60 * 1000);

  // Stream a downloaded media object to a temp file and return the path.
  async function downloadMediaToFile(media, kind, id) {
    const stream = await downloadContentFromMessage(media, kind);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const buf = Buffer.concat(chunks);
    const file = path.join(CACHE_DIR, id.replace(/[^A-Za-z0-9]/g, '') + '-' + Date.now());
    fs.writeFileSync(file, buf);
    return file;
  }

  // Download a media message to a temp file. Full media first; some
  // messages (notably view-once photos) carry no full-media url or
  // directPath — only a thumbnail path. Baileys' own downloadMediaMessage
  // falls back to the thumbnail in that case, so do the same here
  // instead of failing before any network call. If the full download
  // fails and a thumbnail path exists, try the thumbnail too (it is a
  // separate file and may still be there).
  async function downloadToFile(message, kind, id) {
    const type = getContentType(message);
    const media = message && message[type];
    if (!media || typeof media !== 'object') {
      throw new Error('No valid media URL or directPath present in message');
    }
    if (media.url || media.directPath) {
      try {
        return await downloadMediaToFile(media, kind, id);
      } catch (e) {
        if (!(media.thumbnailDirectPath && media.mediaKey)) throw e;
        try {
          return await downloadMediaToFile({ directPath: media.thumbnailDirectPath, mediaKey: media.mediaKey }, 'thumbnail-link', id);
        } catch (_) {
          throw e;
        }
      }
    }
    if (media.thumbnailDirectPath && media.mediaKey) {
      // A thumbnail 404 is NOT proof the photo was opened/expired — the
      // thumbnail is a separate file from the full media. Strip the HTTP
      // status so the error is reported as a download failure.
      try {
        return await downloadMediaToFile({ directPath: media.thumbnailDirectPath, mediaKey: media.mediaKey }, 'thumbnail-link', id);
      } catch (e) {
        const err = new Error('Thumbnail download failed: ' + (e && e.message ? e.message : e));
        err.cause = e;
        throw err;
      }
    }
    throw new Error('No valid media URL or directPath present in message');
  }

  function guardOn(jid, key) {
    // Antiedit and antidelete are group-aware: OFF in groups unless a
    // group admin explicitly turned them on, ON in private chats unless
    // explicitly turned off (settings.antieditEnabled /
    // settings.antideleteEnabled).
    if (key === 'antiedit') return settings.antieditEnabled(jid);
    if (key === 'antidelete') return settings.antideleteEnabled(jid);
    // Default on unless explicitly turned off (old group entries may not
    // have the key at all, so `!== false` is the right check).
    return settings.groupSettings(jid)[key] !== false;
  }

  function perChatCount(jid) {
    let n = 0;
    for (const e of store.values()) if (e.jid === jid) n++;
    return n;
  }

  // True when a stored entry was sent by THIS bot's owner: the sender
  // number/LID matches the owner's number, the bot's own user id, or
  // the owner's hidden group id (LID). Same owner identities the
  // router uses (fromMe / owner number / sock.user.lid) — the entry
  // only stores the bare number/LID part, so jidToNumber strips the
  // device suffix (":23") and domain first. Per-bot: `owner` is this
  // instance's owner number, so a guest bot's owner is its own number,
  // never the main bot's.
  function isOwnerEntry(entry, sock) {
    if (!entry || !entry.sender) return false;
    const s = String(entry.sender).split(':')[0];
    if (s === owner) return true;
    if (sock && sock.user) {
      if (sock.user.id && jidToNumber(sock.user.id) === s) return true;
      if (sock.user.lid && jidToNumber(sock.user.lid) === s) return true;
    }
    return false;
  }

  // Store an incoming group or private-chat message so a later
  // edit/delete can be shown.
  // Skipped when both guards are off. View-once messages are not stored
  // (vv resends them immediately instead).
  function storeMessage(msg) {
    try {
      const jid = msg.key && msg.key.remoteJid;
      const id = msg.key && msg.key.id;
      if (!jid || !id || !isGuardChat(jid)) return;
      if (!guardOn(jid, 'antiedit') && !guardOn(jid, 'antidelete')) return;
      // Never store the owner's own messages: when he deletes one for
      // everyone, it must stay deleted — the guards must not bring it
      // back. fromMe is the linked account itself, so it is always
      // the owner (same check the router uses for commands).
      if (msg.key && msg.key.fromMe) return;
      const message = msg.message;
      if (!message || message.protocolMessage) return;
      if (isViewOnceMessage(message)) return;
      const kind = mediaKind(message);
      // In a private chat there is no participant field; a fromMe message
      // belongs to the owner, not to the chat partner.
      const senderJid = msg.key.participant || (msg.key.fromMe ? owner + '@s.whatsapp.net' : jid);
      const entry = {
        jid, id,
        sender: senderJid.split('@')[0],
        pushName: msg.pushName || '',
        text: extractText(message),
        type: kind,
        mediaPath: null,
        fileName: (kind === 'document' && message.documentMessage && message.documentMessage.fileName) || null,
        mimetype: (kind && message[getContentType(message)] && message[getContentType(message)].mimetype) || null,
        createdAt: Date.now()
      };
      if (perChatCount(jid) >= MAX_PER_CHAT) {
        for (const [k, e] of store) { if (e.jid === jid) { removeEntry(k); break; } }
      }
      store.set(keyOf(jid, id), entry);
      prune();
      // Download small media in the background — a delete arriving in the
      // first second may still only get the text note.
      if (kind && fileLengthOf(message) <= MAX_MEDIA_BYTES) {
        downloadToFile(message, kind, id)
          .then((file) => { const e = store.get(keyOf(jid, id)); if (e) e.mediaPath = file; })
          .catch(() => {});
      }
    } catch {}
  }

  async function chatLabel(sock, entry) {
    if (isGroupJid(entry.jid)) {
      try {
        const meta = await sock.groupMetadata(entry.jid);
        if (meta && meta.subject) return '👥 ' + meta.subject;
      } catch {}
      return '👥 Group';
    }
    return '👤 Inbox';
  }

  async function buildPanel(sock, entry, action) {
    const title = action === 'edit' ? TITLE_EDIT : TITLE_DELETE;
    const actionLabel = action === 'edit' ? 'Edited' : 'Deleted';
    const chat = await chatLabel(sock, entry);
    const type = entry.type ? (TYPE_LABEL[entry.type] || 'Text') : 'Text';
    const lines = [
      PANEL_HEAD,
      '*┃* `' + title + '`',
      PANEL_BAR,
      '',
      '*┏━ ⌬ ' + TITLE_DETAILS + ' ' + '━'.repeat(4) + '*',
      '*┃  Sender  ›  +' + entry.sender + '*',
      '*┃  Chat  ›  ' + chat + '*',
      '*┃  Type  ›  ' + type + '*',
      '*┃  Sent  ›  ' + fmtColombo(entry.createdAt) + '*',
      '*┃  ' + actionLabel + '  ›  ' + fmtColombo(Date.now()) + '*',
      PANEL_BAR_END,
      ''
    ];
    if (entry.text) lines.push('💬 ' + entry.text, '');
    lines.push('*' + pairSiteUrl() + '*', '*© Malith-MD*');
    return lines.join('\n');
  }

  // Resend a stored message with the details panel. Text messages get
  // the panel as the message text; media messages get it as the caption
  // (audio cannot carry a caption in Baileys, so the panel follows as a
  // text message, like stickers already did).
  async function sendStored(sock, entry, action) {
    const jid = entry.jid;
    const panel = await buildPanel(sock, entry, action);
    try {
      if (entry.type && entry.mediaPath && fs.existsSync(entry.mediaPath)) {
        const buf = fs.readFileSync(entry.mediaPath);
        if (entry.type === 'image') await sock.sendMessage(jid, { image: buf, caption: panel });
        else if (entry.type === 'video') await sock.sendMessage(jid, { video: buf, caption: panel });
        else if (entry.type === 'audio') {
          await sock.sendMessage(jid, { audio: buf, mimetype: entry.mimetype || 'audio/mpeg' });
          await sock.sendMessage(jid, { text: panel });
        } else if (entry.type === 'document') await sock.sendMessage(jid, { document: buf, fileName: entry.fileName || 'file', mimetype: entry.mimetype || 'application/octet-stream', caption: panel });
        else if (entry.type === 'sticker') { await sock.sendMessage(jid, { sticker: buf }); await sock.sendMessage(jid, { text: panel }); }
        else await sock.sendMessage(jid, { text: panel });
      } else {
        await sock.sendMessage(jid, { text: panel });
      }
    } catch {}
  }

  // A protocol message (edit = type 21, delete/revoke = type 0).
  // Returns true when the message was a protocol message.
  async function handleProtocol(sock, msg) {
    const proto = msg.message && msg.message.protocolMessage;
    if (!proto) return false;
    const jid = msg.key && msg.key.remoteJid;
    const origKey = proto.key;
    if (!jid || !isGuardChat(jid) || !origKey || !origKey.id) return true;
    const key = keyOf(jid, origKey.id);
    const entry = store.get(key);
    const type = proto.type;
    // The owner's own message was deleted/edited: never resend it.
    // proto.key.fromMe is the target message's own flag; the entry
    // check covers messages stored before this fix and group messages
    // whose sender is the owner's LID (fromMe can be false there).
    const ownTarget = !!(origKey && origKey.fromMe) || isOwnerEntry(entry, sock);
    if (type === 21) {
      // Message edited — show the original text.
      if (!guardOn(jid, 'antiedit')) return true;
      if (!entry) return true;
      if (ownTarget) return true;
      await sendStored(sock, entry, 'edit');
      const newText = extractText(proto.editedMessage);
      if (newText) entry.text = newText; // next edit shows the version before it
    } else if (type === 0) {
      // Message deleted — resend the original.
      if (!guardOn(jid, 'antidelete')) return true;
      if (!entry) return true;
      if (ownTarget) { removeEntry(key); return true; }
      await sendStored(sock, entry, 'delete');
      removeEntry(key);
    }
    return true;
  }

  // Edits also arrive via the messages.update event:
  // { key, update: { message } } with the new content.
  async function handleUpdate(sock, updates) {
    for (const u of updates || []) {
      try {
        const jid = u.key && u.key.remoteJid;
        const id = u.key && u.key.id;
        if (!jid || !id || !isGuardChat(jid)) continue;
        if (!u.update || !u.update.message) continue;
        if (!guardOn(jid, 'antiedit')) continue;
        const key = keyOf(jid, id);
        const entry = store.get(key);
        if (!entry) continue;
        // The owner's own edit: never resend the original text.
        if ((u.key && u.key.fromMe) || isOwnerEntry(entry, sock)) continue;
        await sendStored(sock, entry, 'edit');
        const newText = extractText(u.update.message);
        if (newText) entry.text = newText;
      } catch {}
    }
  }

  // Ask the sender's phone to re-upload this media (fills in a fresh
  // directPath/url on the message object). Returns true when the media
  // now has download fields. Never throws, never waits past the cap.
  async function tryReupload(sock, fullMsg) {
    try {
      if (!sock || typeof sock.updateMediaMessage !== 'function' || !fullMsg) return false;
      // A re-upload request is encrypted with the mediaKey — with no
      // mediaKey Baileys throws TypeError before the request goes out
      // (proven: encryptMediaRetryRequest reads mediaKey.length). Skip
      // the call instead of asking a phone that can never answer.
      const inner = viewOnceInner(fullMsg.message);
      const media = mediaOf(inner);
      if (!media || !media.mediaKey || media.mediaKey.length === 0) return false;
      await withTimeout(sock.updateMediaMessage(fullMsg), REUPLOAD_TIMEOUT_MS);
    } catch (e) {
      console.error('vv reupload failed:', e && e.message ? e.message : e);
      return false;
    }
    return hasDownloadFields(viewOnceInner(fullMsg.message));
  }

  // Download view-once media, retrying once via a re-upload request when
  // the first attempt fails. Throws the last error when both fail — the
  // caller decides what to tell the user (never 'opened/expired': the
  // failure does not prove the photo was opened).
  async function downloadViewOnceMedia(sock, fullMsg, inner, kind, id) {
    try {
      const file = await downloadToFile(inner, kind, id);
      const buf = fs.readFileSync(file);
      try { fs.unlinkSync(file); } catch {}
      return buf;
    } catch (firstErr) {
      // Missing url/directPath, a 404/410 from the CDN, a bad MAC, or an
      // empty media key all land here — ask the sender's phone to
      // re-upload and try once more with the fresh fields.
      if (await tryReupload(sock, fullMsg)) {
        const file = await downloadToFile(inner, kind, id);
        const buf = fs.readFileSync(file);
        try { fs.unlinkSync(file); } catch {}
        return buf;
      }
      throw firstErr;
    }
  }

  // Record an incoming view-once message so a later #vv can find it.
  // There is NO auto-resend at all (changed 2026-12-10 at Malith's
  // request): a view-once photo only comes back when he replies #vv
  // to it, and then it goes to his private chat, never to the chat it
  // arrived in. Malith's own sent view-once are not recorded either —
  // #vv refuses those — so a view-once arriving here does nothing else.
  async function handleViewOnce(sock, msg) {
    try {
      const jid = msg.key && msg.key.remoteJid;
      const inner = viewOnceInner(msg.message);
      if (!jid || !inner) return false;
      if (msg.key && msg.key.fromMe) return false;
      recordViewOnce(jid, msg.key.id, inner, msg);
      return false;
    } catch {
      return false;
    }
  }

  // True when the quoted message was sent by Malith himself: the quoted
  // sender matches the owner number, the bot's own user id, or the
  // owner's hidden LID. Device suffixes (":23") are stripped first.
  function isOwnQuotedSender(q, sock) {
    if (!q || !q.jid) return false;
    const strip = (j) => String(j).replace(/:\d+@/, '@');
    const qn = strip(q.jid);
    const candidates = [owner + '@s.whatsapp.net'];
    if (sock && sock.user) {
      if (sock.user.id) candidates.push(sock.user.id);
      if (sock.user.lid) candidates.push(sock.user.lid);
    }
    return candidates.some((c) => strip(c) === qn);
  }

  // Where a recovered view-once came from, for the confirmation in
  // Malith's private chat: group name, or the sender's name/number.
  async function vvSourceLabel(sock, ctx, rec) {
    if (ctx.isGroup) {
      try {
        const meta = await sock.groupMetadata(ctx.jid);
        if (meta && meta.subject) return '👥 ' + meta.subject;
      } catch {}
      return '👥 Group';
    }
    const name = rec && rec.msg && rec.msg.pushName ? rec.msg.pushName : '';
    const num = (ctx.jid || '').split('@')[0];
    return name ? name + ' (+' + num + ')' : '+' + num;
  }

  // `#vv` — the ONLY way a view-once comes back. Reply to a view-once
  // message with #vv and the bot recovers the media and sends it to
  // Malith's own private ("You") chat (OWNER_JID). NOTHING is sent to
  // the chat where #vv was typed — no media, no confirmation — so a
  // recovery is never visible in a group. #vv works only for view-once
  // from OTHER people: Malith's own sent view-once are refused.
  // NOTE: WhatsApp strips the viewOnce wrapper from the quoted message
  // in contextInfo — the quote holds only the bare inner image/video —
  // and the quoted copy usually has NO download fields (no url /
  // directPath / mediaKey), so downloading from it always fails. Fix:
  // prefer the recorded original from viewOnceStore (the full message
  // with all download fields); use the quoted copy only when there is
  // no record (bot was offline at arrival).
  async function resendQuotedViewOnce(ctx) {
    // Every #vv output goes to the owner's private chat, never to the
    // chat where #vv was typed.
    const sendOwner = (content) => ctx.sock.sendMessage(OWNER_JID, content);
    const q = ctx.quoted;
    if (!q || !q.message) { await sendOwner({ text: 'Reply to a view-once photo/video with #vv' }); return; }
    // 1) The recorded original (full download fields), by stanza id.
    // The record key uses the chat JID, but the quoted sender's JID can
    // differ in form (LID vs phone number), so try that too, then match
    // by message id alone (unique enough within the 2-hour window).
    let inner = null;
    let fullMsg = null;
    let rec = null;
    if (q.stanzaId) {
      rec = viewOnceStore.get(keyOf(ctx.jid, q.stanzaId));
      if (!rec && q.jid) rec = viewOnceStore.get(keyOf(q.jid, q.stanzaId));
      if (!rec) {
        for (const r of viewOnceStore.values()) {
          if (r.id === q.stanzaId) { rec = r; break; }
        }
      }
      if (rec) { inner = rec.inner; fullMsg = rec.msg; }
    }
    // 2) No record — fall back to the quoted message itself (it may
    // still carry the viewOnce wrapper / flag).
    if (!inner) {
      inner = viewOnceInner(q.message);
      if (inner) fullMsg = { key: { remoteJid: ctx.jid, id: q.stanzaId, fromMe: false }, message: q.message };
    }
    if (!inner) { await sendOwner({ text: '❌ Me message eka view-once ekak newei.' }); return; }
    // Refuse Malith's own sent view-once. Records are incoming-only
    // (fromMe is never recorded now), but check the record anyway; the
    // quote fallback has no record, so match the quoted sender against
    // the owner's identities. In his own private ("You") chat every
    // message is his, so refuse there too. (In a 1:1 DM the quoted
    // sender is often absent, so an own photo quoted there cannot be
    // told apart — it still only ever goes to his own private chat.)
    const ownByRecord = !!(fullMsg && fullMsg.key && fullMsg.key.fromMe);
    const ownByQuote = isOwnQuotedSender(q, ctx.sock);
    const ownByChat = ctx.jid === OWNER_JID;
    if (ownByRecord || ownByQuote || ownByChat) { await sendOwner({ text: OWN_VV_TEXT }); return; }
    const kind = mediaKind(inner);
    if (!kind) { await sendOwner({ text: '❌ Media ekak hambune na.' }); return; }
    // WhatsApp withheld every media field (see mediaWithheld) — there is
    // nothing to download and no re-upload is possible. Say why instead
    // of a vague download error.
    if (mediaWithheld(inner)) { await sendOwner({ text: WITHHELD_TEXT }); return; }
    try {
      if (fileLengthOf(inner) > MAX_MEDIA_BYTES) {
        await sendOwner({ text: '❌ File eka loku wadi (10MB wada).' });
        return;
      }
      const buf = await downloadViewOnceMedia(ctx.sock, fullMsg, inner, kind, 'vv-reply-' + Date.now());
      const caption = '👁️ *View Once media:*' + BRAND;
      if (kind === 'image') await sendOwner({ image: buf, caption });
      else if (kind === 'video') await sendOwner({ video: buf, caption });
      else if (kind === 'audio') await sendOwner({ audio: buf, mimetype: inner.audioMessage && inner.audioMessage.mimetype || 'audio/mpeg' });
      else { await sendOwner({ text: '❌ Me type eka resend karanna ba.' }); return; }
      // Brief confirmation in his private chat: where it came from.
      await sendOwner({ text: '👁️ View-once media from ' + await vvSourceLabel(ctx.sock, ctx, rec) });
    } catch (e) {
      console.error('vv #vv download failed:', e && e.message ? e.message : e);
      await sendOwner({ text: downloadErrorText(e) });
    }
  }

  // Correct the owner number to the number actually paired in this
  // bot's session (called by the session manager when the socket
  // opens). Updates the #vv destination and the owner-identity checks
  // in one place. The cache dir keeps its original name — it is only
  // a temp-file folder, and renaming it mid-run would orphan files.
  function setOwnerNumber(number) {
    const n = String(number || '').replace(/[^0-9]/g, '');
    if (!n || n === owner) return;
    owner = n;
    OWNER_JID = n + '@s.whatsapp.net';
  }

  return { storeMessage, handleProtocol, handleUpdate, handleViewOnce, viewOnceInner, isViewOnceMessage, resendQuotedViewOnce, setOwnerNumber };
}

// MAIN bot instance: owner number from config, default settings
// singleton. Identical behavior to the pre-factory module.
const main = createAntiguard({ ownerNumber: config.ownerNumber, settings: defaultSettings });

export const { storeMessage, handleProtocol, handleUpdate, handleViewOnce, resendQuotedViewOnce } = main;
export { viewOnceInner, isViewOnceMessage };
export default main;
