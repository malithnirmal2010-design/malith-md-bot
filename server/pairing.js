// Pairing website — Express server.
// A visitor enters their WhatsApp number (with country code) and the
// shared pairing password, and gets an 8-digit pairing code to type in
// WhatsApp > Linked Devices > "Link with phone number instead".
// The pairing password is checked against the PAIR_PASSWORD env var
// (set as a Secret on the host) and is never stored or logged.
// This site never asks for a WhatsApp password, SESSION_ID or creds.json.
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pairingGuard from '../lib/pairingGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Pairing password gate: every pairing-code and QR request must carry
// the shared pairing password. It is read only from the PAIR_PASSWORD
// env var (a Secret on the host) — never from code, files or chat.
// Fail closed: if the env var is not set, pairing is refused entirely,
// so a deploy without it never silently leaves pairing open.
// A wrong-password attempt never reaches the pairing guard, so a
// stranger spamming wrong passwords cannot lock a number out.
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

function createPairingServer(getSocket, sessions, ensureConnected, getQR, getStatus, ensureFreshSocket) {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', bot: 'Malith-MD', version: '2.0.0' });
  });

  // GET /status -> bot + WhatsApp connection diagnostics (no secrets).
  app.get('/status', (req, res) => {
    if (!getStatus) return res.status(503).json({ error: 'Status not available' });
    res.json(getStatus());
  });

  // GET /qr-string -> { qr: "..." } — latest QR string for the site's
  // QR option. The QR is a login code: never share or screenshot it
  // to anyone else; only scan it with your own WhatsApp.
  // Password-gated like /pair: the password arrives as a query param.
  app.get('/qr-string', (req, res) => {
    const pwErr = pairPasswordError(req.query.password);
    if (pwErr) return res.status(pwErr.status).json({ error: pwErr.message });
    const qr = getQR && getQR();
    if (!qr) {
      return res.status(503).json({ error: 'QR code is not ready yet — please wait a moment, then refresh.' });
    }
    res.json({ qr });
  });

  // POST /pair  { number: "947XXXXXXXX", password: "..." }  ->  { code: "1234-5678" }
  app.post('/pair', async (req, res) => {
    try {
      // Password gate first — before number validation, before the
      // pairing guard, before touching the WhatsApp socket.
      const pwErr = pairPasswordError(req.body && req.body.password);
      if (pwErr) return res.status(pwErr.status).json({ error: pwErr.message });
      const number = String(req.body.number || '').replace(/[^0-9]/g, '');
      if (number.length < 9 || number.length > 15) {
        return res.status(400).json({ error: 'Please enter the number correctly (with country code, without +). Example: 947XXXXXXXX' });
      }
      // Abuse guard: at most 2 codes per number in a rolling 60 minutes;
      // the 3rd request blocks the number for 24 hours. Checked before
      // touching the WhatsApp socket, so a blocked number never disturbs
      // the bot session. The site shows this error in its error display.
      const guard = await pairingGuard.tryPairingRequest(number);
      if (!guard.allowed) {
        return res.status(429).json({ error: pairingGuard.BLOCKED_MESSAGE });
      }
      const sock = getSocket();
      if (!sock) {
        return res.status(503).json({ error: 'The bot is still starting — please wait a moment, then try again.' });
      }
      // Issue the code on a fresh socket (see index.js): an old
      // unpaired socket is close to its ~3 min timeout, and any code
      // it issued dies when it times out.
      if (ensureFreshSocket) {
        const fresh = await ensureFreshSocket();
        if (!fresh) {
          return res.status(503).json({ error: 'The bot is connecting to WhatsApp — please wait a moment, then try again.' });
        }
      }
      // If the WhatsApp socket closed (e.g. after a failed link
      // attempt), reconnect and retry instead of failing at once.
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const s = getSocket();
          if (!s) throw new Error('The bot is still starting — please wait a moment, then try again.');
          const code = await s.requestPairingCode(number);
          sessions.add(number);
          return res.json({ code });
        } catch (e) {
          lastErr = e;
          if (/connection closed/i.test(e.message || '') && ensureConnected) {
            await ensureConnected();
            await new Promise((r) => setTimeout(r, 3000));
            continue;
          }
          break;
        }
      }
      res.status(500).json({ error: 'Could not get a pairing code: ' + (lastErr && lastErr.message) });
    } catch (e) {
      res.status(500).json({ error: 'Could not get a pairing code: ' + e.message });
    }
  });

  return app;
}

export { createPairingServer };
