// Pairing website — Express server.
// A visitor enters their WhatsApp number (with country code) and gets an
// 8-digit pairing code to type in WhatsApp > Linked Devices >
// "Link with phone number instead".
// This site NEVER asks for or stores passwords, SESSION_ID or creds.json.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pairingGuard from '../lib/pairingGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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
  app.get('/qr-string', (req, res) => {
    const qr = getQR && getQR();
    if (!qr) {
      return res.status(503).json({ error: 'QR code is not ready yet — please wait a moment, then refresh.' });
    }
    res.json({ qr });
  });

  // POST /pair  { number: "947XXXXXXXX" }  ->  { code: "1234-5678" }
  app.post('/pair', async (req, res) => {
    try {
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
