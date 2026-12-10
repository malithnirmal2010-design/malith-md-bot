// Pairing website — Express server (multi-session).
// A visitor enters their WhatsApp number (with country code) and the
// shared pairing password, and gets an 8-digit pairing code to type in
// WhatsApp > Linked Devices > "Link with phone number instead".
// The pairing password is checked against the PAIR_PASSWORD env var
// (set as a Secret on the host) and is never stored or logged.
// This site never asks for a WhatsApp password, SESSION_ID or creds.json.
//
// PASSWORD GATE — the gate runs FIRST in both pairing routes
// (POST /pair and GET /qr-string), before the slot check, before the
// abuse guard, before touching any socket. A wrong-password attempt
// never reaches the guard, so it never consumes one of the number's
// 2 attempts, and never consumes a slot. If PAIR_PASSWORD is not set,
// pairing is refused entirely (fail closed).
//
// WIRING NOTE — the abuse guard runs HERE, in this route, and nowhere
// else: pairingGuard.tryPairingRequest() is called by POST /pair AFTER
// the slot check below, and BEFORE any session-manager call. The
// session manager (lib/sessionManager.js) does NOT re-run the guard,
// so each /pair attempt is counted exactly once. A request refused by
// the slot check (site full) never touches the guard, so it never
// consumes one of the number's 2 attempts. Do not add a second guard
// call in the manager or the same attempt would be counted twice.
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pairingGuard from '../lib/pairingGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const WRONG_PASSWORD_MESSAGE = 'Wrong password. Please try again.';
const PAIRING_UNAVAILABLE_MESSAGE = 'Pairing is unavailable right now. Please try again later.';

function timingSafeEqual(a, b) {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Returns null when the supplied password is accepted, otherwise
// { status, message } to send back.
function pairPasswordError(supplied) {
  const expected = process.env.PAIR_PASSWORD;
  if (!expected) {
    console.log('[pair] PAIR_PASSWORD is not set — pairing refused');
    return { status: 503, message: PAIRING_UNAVAILABLE_MESSAGE };
  }
  if (typeof supplied !== 'string' || !timingSafeEqual(supplied, expected)) {
    return { status: 401, message: WRONG_PASSWORD_MESSAGE };
  }
  return null;
}

function createPairingServer(manager) {
  // Slots-full message, built from the manager's cap so it always
  // names the real limit (5 bots), never a hardcoded number.
  const fullMessage = () => 'All bot slots are full — ' + manager.maxBots + ' bots are already running. Try again later.';
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', bot: 'Malith-MD', version: '2.0.0' });
  });

  // GET /status -> aggregate diagnostics for ALL sessions
  // (main bot + guest bots). No secrets, numbers are masked.
  app.get('/status', (req, res) => {
    if (!manager || typeof manager.getStatus !== 'function') {
      return res.status(503).json({ error: 'Status not available' });
    }
    res.json(manager.getStatus());
  });

  // GET /bots -> { bots, freeSlots, maxBots }.
  // Bots carry masked numbers only (e.g. 947•••7898) — a full number
  // never leaves the server. Only LINKED bots are listed: a bot that
  // was created by a pairing attempt but never linked (still
  // 'connecting', never opened) is hidden here. freeSlots still
  // counts every bot, including hidden ones, so the slot cap is
  // enforced unchanged — only the displayed list is filtered.
  app.get('/bots', (req, res) => {
    if (!manager || typeof manager.listLinkedBots !== 'function') {
      return res.status(503).json({ error: 'Bot list not available' });
    }
    res.json({
      bots: manager.listLinkedBots(),
      freeSlots: manager.freeSlots(),
      maxBots: manager.maxBots,
    });
  });

  // GET /qr-string[?number=...] -> { qr: "..." } — latest QR string for
  // that bot's session (any unpaired bot's QR when no number is given).
  // The QR is a login code: never share or screenshot it to anyone
  // else; only scan it with your own WhatsApp.
  // Password-gated like /pair: the password arrives as a query param
  // and is checked FIRST, before touching the session manager.
  app.get('/qr-string', (req, res) => {
    const pwErr = pairPasswordError(req.query.password);
    if (pwErr) return res.status(pwErr.status).json({ error: pwErr.message });
    const number = req.query.number ? String(req.query.number).replace(/[^0-9]/g, '') : undefined;
    const qr = manager && typeof manager.getQR === 'function'
      ? manager.getQR(number || undefined)
      : null;
    if (!qr) {
      return res.status(503).json({ error: 'QR code is not ready yet — please wait a moment, then refresh.' });
    }
    res.json({ qr });
  });

  // POST /pair  { number: "947XXXXXXXX", password: "..." }  ->  { code: "1234-5678" }
  app.post('/pair', async (req, res) => {
    try {
      // Password gate first — before number validation, before the
      // slot check, before the pairing guard, before touching any
      // socket. A wrong password never consumes a guard attempt or a
      // slot.
      const pwErr = pairPasswordError(req.body && req.body.password);
      if (pwErr) return res.status(pwErr.status).json({ error: pwErr.message });
      // (a) Validate the number first — bad input never touches the
      // guard or the session manager.
      const number = String(req.body.number || '').replace(/[^0-9]/g, '');
      if (number.length < 9 || number.length > 15) {
        return res.status(400).json({ error: 'Please enter the number correctly (with country code, without +). Example: 947XXXXXXXX' });
      }
      // (b) Slot check FIRST: a full site refuses a NEW number, but a
      // number that already has a bot may still ask for a fresh code
      // (e.g. re-pairing). Never takes over the main bot. Checked
      // before the guard, so a refused number never consumes one of
      // its 2 pairing attempts.
      if (manager.isFull() && !manager.getBot(number)) {
        return res.status(503).json({ error: fullMessage() });
      }
      // (c) Abuse guard: at most 2 codes per number in a rolling 60
      // minutes; the 3rd request blocks the number for 24 hours.
      // Checked before touching any socket, so a blocked number never
      // disturbs a bot session. This is the ONLY place the guard runs
      // — the manager does not re-run it (see header).
      const guard = await pairingGuard.tryPairingRequest(number);
      if (!guard.allowed) {
        return res.status(429).json({ error: pairingGuard.BLOCKED_MESSAGE });
      }
      // (d) Ask the session manager for the code. It creates the guest
      // bot if needed and returns its pairing code.
      try {
        const { code } = await manager.requestPairingCode(number);
        return res.json({ code });
      } catch (e) {
        const msg = String((e && e.message) || '');
        if (msg === 'slots-full' || msg.startsWith('slots-full')) {
          return res.status(503).json({ error: fullMessage() });
        }
        if (msg === 'blocked' || msg.startsWith('blocked')) {
          return res.status(429).json({ error: pairingGuard.BLOCKED_MESSAGE });
        }
        if (msg === 'already-paired' || msg.startsWith('already-paired')) {
          return res.status(409).json({ error: 'This number already has a Malith-MD bot.' });
        }
        if (msg === 'bot-starting' || msg.startsWith('bot-starting')) {
          return res.status(503).json({ error: 'The bot is still starting — please wait a moment, then try again.' });
        }
        const detail = msg.replace(/^pairing-failed:\s*/i, '');
        return res.status(500).json({ error: 'Could not get a pairing code: ' + detail });
      }
    } catch (e) {
      res.status(500).json({ error: 'Could not get a pairing code: ' + e.message });
    }
  });

  return app;
}

export { createPairingServer };
