// Pairing website — Express server.
// A visitor enters their WhatsApp number (with country code) and gets an
// 8-digit pairing code to type in WhatsApp > Linked Devices >
// "Link with phone number instead".
// This site NEVER asks for or stores passwords, SESSION_ID or creds.json.
const express = require('express');
const path = require('path');

function createPairingServer(getSocket, sessions) {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', bot: 'Malith-MD', version: '2.0.0' });
  });

  // POST /pair  { number: "947XXXXXXXX" }  ->  { code: "1234-5678" }
  app.post('/pair', async (req, res) => {
    try {
      const number = String(req.body.number || '').replace(/[^0-9]/g, '');
      if (number.length < 9 || number.length > 15) {
        return res.status(400).json({ error: 'Number eka hariyata denna (country code ekka, + nathuwa). Example: 947XXXXXXXX' });
      }
      const sock = getSocket();
      if (!sock) {
        return res.status(503).json({ error: 'Bot eka thama start wenne — tikak innna, passe try karanna.' });
      }
      const code = await sock.requestPairingCode(number);
      sessions.add(number);
      res.json({ code });
    } catch (e) {
      res.status(500).json({ error: 'Pairing code ganna ba: ' + e.message });
    }
  });

  return app;
}

module.exports = { createPairingServer };
