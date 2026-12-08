// Malith-MD — bot settings (edit these, never put passwords/tokens here)
module.exports = {
  botName: 'Malith-MD',
  ownerName: 'Malith Nirmal',
  // Owner number in international format WITHOUT + (example: 947XXXXXXXX).
  // Leave empty until you set it — owner-only commands stay locked until then.
  ownerNumber: '94727845798',
  version: '2.0.0',
  prefix: '@',
  // Pairing website port (Render/Koyeb give you PORT automatically)
  port: process.env.PORT || 3000,
  // Bot mode: 'public' (everyone can use) or 'private' (owner only)
  mode: 'public',
  // Where Baileys keeps the login session (NEVER share this folder)
  sessionDir: './session',
  // Menu image shown with @menu (put your own image at assets/menu.jpg)
  menuImage: './assets/menu.jpg'
};
