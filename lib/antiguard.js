// Anti-edit / anti-delete / view-once recovery ("vv").
// Antiedit/antidelete work in groups AND private 1:1 chats; vv works
// in any chat. Resends use a DILA-style details panel with Malith-MD
// branding. Storage is in-memory only (text fully; media under
// 10 MB cached briefly on disk). Nothing is logged — no message text
// is written to any file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadContentFromMessage, getContentType } from '@whiskeysockets/baileys';
import config from '../config.js';
import settings from './settings.js';

const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
const MAX_PER_CHAT = 200;
const MAX_TOTAL = 3000;
const KEEP_MS = 2 * 60 * 60 * 1000; // 2 hours
// Bot-name line under every photo/media message the bot sends.
const BRAND = '\n© Malith-MD';
const CACHE_DIR = path.join(os.tmpdir(), 'malith-md-antiguard');
try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch {}

// key: `${jid}|${messageId}` -> entry
const store = new Map();

function keyOf(jid, id) { return jid + '|' + id; }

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

// Periodic sweep: drop entries older than KEEP_MS (and their files).
setInterval(() => {
  const now = Date.now();
  for (const [key, e] of store) {
    if (now - e.createdAt > KEEP_MS) removeEntry(key);
  }
  pruneViewOnce();
}, 30 * 60 * 1000);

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

async function downloadToFile(message, kind, id) {
  const type = getContentType(message);
  const stream = await downloadContentFromMessage(message[type], kind);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buf = Buffer.concat(chunks);
  const file = path.join(CACHE_DIR, id.replace(/[^A-Za-z0-9]/g, '') + '-' + Date.now());
  fs.writeFileSync(file, buf);
  return file;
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

function guardOn(jid, key) {
  // Default on unless explicitly turned off (old group entries may not
  // have the key at all, so `!== false` is the right check).
  return settings.groupSettings(jid)[key] !== false;
}

function perChatCount(jid) {
  let n = 0;
  for (const e of store.values()) if (e.jid === jid) n++;
  return n;
}

// ---------- view-once records ----------
// Incoming view-once messages, keyed by `${jid}|${messageId}`, so #vv
// can still find one after WhatsApp strips the viewOnce wrapper from
// the quoted message. Stores only the inner media message (metadata +
// media key), never the downloaded bytes. Private chats included.
// (View-once messages are NOT kept in the anti-edit/delete store:
// they must be resent immediately, not on edit/delete.)
const viewOnceStore = new Map();

function recordViewOnce(jid, id, inner) {
  if (!jid || !id || !inner) return;
  viewOnceStore.set(keyOf(jid, id), { jid, id, inner, kind: mediaKind(inner), createdAt: Date.now() });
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
    const message = msg.message;
    if (!message || message.protocolMessage) return;
    if (isViewOnceMessage(message)) return;
    const kind = mediaKind(message);
    // In a private chat there is no participant field; a fromMe message
    // belongs to the owner, not to the chat partner.
    const senderJid = msg.key.participant || (msg.key.fromMe ? config.ownerNumber + '@s.whatsapp.net' : jid);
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

// ---------- anti-delete / anti-edit panel ----------
// DILA-style details panel, Malith-MD branding. The content shown is
// the ORIGINAL text (before edit / before delete).
const PAIRING_URL = 'https://8v2e4u2dmi.apps.bot-hosting.cloud';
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
  lines.push('*' + PAIRING_URL + '*', '*© Malith-MD*');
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
  if (type === 21) {
    // Message edited — show the original text.
    if (!guardOn(jid, 'antiedit')) return true;
    if (!entry) return true;
    await sendStored(sock, entry, 'edit');
    const newText = extractText(proto.editedMessage);
    if (newText) entry.text = newText; // next edit shows the version before it
  } else if (type === 0) {
    // Message deleted — resend the original.
    if (!guardOn(jid, 'antidelete')) return true;
    if (!entry) return true;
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
      await sendStored(sock, entry, 'edit');
      const newText = extractText(u.update.message);
      if (newText) entry.text = newText;
    } catch {}
  }
}

// View-once: extract the inner media and resend it as a normal message.
// Unwraps ephemeralMessage first, so wrapped view-once messages work.
// For the flag form (media with viewOnce: true) the media message
// itself is the content.
function viewOnceInner(message) {
  const m = unwrapEphemeral(message);
  if (!m) return null;
  const vo = m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension;
  if (vo) return vo.message || null;
  if (flaggedViewOnce(m)) return m;
  return null;
}

async function handleViewOnce(sock, msg) {
  try {
    const jid = msg.key && msg.key.remoteJid;
    const inner = viewOnceInner(msg.message);
    if (!jid || !inner) return false;
    // Record it FIRST, so #vv can still retry if this auto-resend's
    // download fails (or the bot was briefly offline at arrival).
    recordViewOnce(jid, msg.key.id, inner);
    const kind = mediaKind(inner);
    if (!kind) return false;
    const caption = '👁️ *View Once media:*' + BRAND;
    if (fileLengthOf(inner) > MAX_MEDIA_BYTES) {
      await sock.sendMessage(jid, { text: caption + '\n❌ File eka loku wadi (10MB wada).' });
      return true;
    }
    const file = await downloadToFile(inner, kind, msg.key.id || 'vv');
    const buf = fs.readFileSync(file);
    try { fs.unlinkSync(file); } catch {}
    if (kind === 'image') await sock.sendMessage(jid, { image: buf, caption });
    else if (kind === 'video') await sock.sendMessage(jid, { video: buf, caption });
    else if (kind === 'audio') await sock.sendMessage(jid, { audio: buf, mimetype: inner.audioMessage && inner.audioMessage.mimetype || 'audio/mpeg' });
    else await sock.sendMessage(jid, { text: caption });
    return true;
  } catch {
    return false;
  }
}

// `#vv` as a reply to a view-once message (fallback when the
// automatic resend did not happen, e.g. the bot was offline).
// NOTE: WhatsApp strips the viewOnce wrapper from the quoted message
// in contextInfo — the quote holds only the bare inner image/video —
// so checking the quoted message's type alone always said "not a
// view-once". Fix: when the quote has no wrapper, look the original
// up by its stanza id in the view-once record (see recordViewOnce).
async function resendQuotedViewOnce(ctx) {
  const q = ctx.quoted;
  if (!q || !q.message) { await ctx.reply('Reply to a view-once photo/video with #vv'); return; }
  // 1) The quoted message still carries the viewOnce wrapper.
  let inner = viewOnceInner(q.message);
  // 2) Wrapper stripped from the quote — use the recorded original.
  // The record key uses the chat JID, but the quoted sender's JID can
  // differ in form (LID vs phone number), so try that too, then match
  // by message id alone (unique enough within the 2-hour window).
  if (!inner && q.stanzaId) {
    let rec = viewOnceStore.get(keyOf(ctx.jid, q.stanzaId));
    if (!rec && q.jid) rec = viewOnceStore.get(keyOf(q.jid, q.stanzaId));
    if (!rec) {
      for (const r of viewOnceStore.values()) {
        if (r.id === q.stanzaId) { rec = r; break; }
      }
    }
    if (rec) inner = rec.inner;
  }
  if (!inner) { await ctx.reply('❌ Me message eka view-once ekak newei.'); return; }
  const kind = mediaKind(inner);
  if (!kind) { await ctx.reply('❌ Media ekak hambune na.'); return; }
  try {
    if (fileLengthOf(inner) > MAX_MEDIA_BYTES) {
      await ctx.reply('❌ File eka loku wadi (10MB wada).');
      return;
    }
    const file = await downloadToFile(inner, kind, 'vv-reply-' + Date.now());
    const buf = fs.readFileSync(file);
    try { fs.unlinkSync(file); } catch {}
    if (kind === 'image') await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: '👁️ *View Once media:*' + BRAND });
    else if (kind === 'video') await ctx.sock.sendMessage(ctx.jid, { video: buf, caption: '👁️ *View Once media:*' + BRAND });
    else if (kind === 'audio') await ctx.sock.sendMessage(ctx.jid, { audio: buf, mimetype: inner.audioMessage && inner.audioMessage.mimetype || 'audio/mpeg' });
    else await ctx.reply('❌ Me type eka resend karanna ba.');
  } catch (e) {
    // The media is gone — the photo was already opened (WhatsApp
    // deletes view-once media once viewed) or it expired.
    await ctx.reply('❌ Me view-once eka open karala / expire wela — ayeth ganna ba.');
  }
}

export { storeMessage, handleProtocol, handleUpdate, handleViewOnce, viewOnceInner, isViewOnceMessage, resendQuotedViewOnce };
export default { storeMessage, handleProtocol, handleUpdate, handleViewOnce, viewOnceInner, isViewOnceMessage, resendQuotedViewOnce };
