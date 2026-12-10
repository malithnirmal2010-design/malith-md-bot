// Small helpers: runtime, memory, platform, sender checks.
import os from 'node:os';

const startedAt = Date.now();

function runtime() {
  let s = Math.floor((Date.now() - startedAt) / 1000);
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  const parts = [];
  if (d) parts.push(d + 'd');
  if (h) parts.push(h + 'h');
  if (m) parts.push(m + 'm');
  parts.push(s + 's');
  return parts.join(' ');
}

function memory() {
  const mb = process.memoryUsage().heapUsed / 1024 / 1024;
  return mb.toFixed(2) + ' MB';
}

function platform() {
  return os.type() + ' ' + os.release() + ' (' + os.arch() + ')';
}

// Baileys JID -> plain number, e.g. "947XXXXXXXX@s.whatsapp.net" -> "947XXXXXXXX"
function jidToNumber(jid) {
  return (jid || '').split('@')[0].split(':')[0];
}

function isOwner(senderJid, ownerNumber) {
  if (!ownerNumber) return false;
  return jidToNumber(senderJid) === String(ownerNumber).replace(/[^0-9]/g, '');
}

function isGroup(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

// "10m" / "1h" / "30s" -> milliseconds (for @remind)
function parseDuration(text) {
  const m = /^(\d+)(s|m|h|d)$/.exec(String(text || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const mult = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[m[2]];
  return n * mult;
}

// Pairing-site URL shown in #menu, #ping and the anti-delete/edit
// panels. ONE shared helper — every link in the bot reads this, so a
// second deployment only sets PAIR_SITE_URL and every menu/footer
// points at its own site. Default: the bot-hosting site.
function pairSiteUrl() {
  return process.env.PAIR_SITE_URL || 'https://8v2e4u2dmi.apps.bot-hosting.cloud';
}

export { runtime, memory, platform, jidToNumber, isOwner, isGroup, parseDuration, pairSiteUrl, startedAt };
