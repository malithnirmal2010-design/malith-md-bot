// Malith-MD — bot settings (edit these, never put passwords/tokens here)
export default {
  botName: 'Malith-MD',
  ownerName: 'Malith Nirmal',
  // Owner number in international format WITHOUT + (example: 947XXXXXXXX).
  // Leave empty until you set it — owner-only commands stay locked until then.
  ownerNumber: '94727845798',
  version: '2.0.0',
  prefix: '#',
  // Pairing website port (hosts give you PORT or SERVER_PORT automatically)
  port: process.env.SERVER_PORT || process.env.PORT || 3000,
  // MongoDB (optional): set the MONGODB_URI environment variable on the
  // host to save settings online. Never put the connection string here.
  // Bot mode: 'public' (everyone can use) or 'private' (owner only)
  mode: 'public',
  // Where Baileys keeps the login session (NEVER share this folder)
  sessionDir: './session',
  // Multi-session: guest bots each get ./sessions/<number>/ and the
  // process runs at most maxBots bots (main + guests).
  sessionsDir: './sessions',
  maxBots: 3,
  // Menu image shown with #menu (upload menu.jpg to the repo root)
  menuImage: './menu.jpg'
};
