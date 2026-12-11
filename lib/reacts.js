// Command reactions — the bot reacts to the user's command message
// with an emoji that fits that command (✅ when no specific one fits).
// Malith asked for this on 2026-12-11: other bots react to commands,
// and he wants it on every command.
// A failed reaction must never break the command itself, so
// reactToCommand always catches its own errors and returns false.
const COMMAND_REACTS = {
  menu: '📂',
  cat: '📂',
  ping: '🏓',
  alive: '💚',
  getdp: '🖼️',
  fullpp: '🖼️',
  fulldp: '🖼️',
  settings: '⚙️',
  jid: '🆔',
  setprefix: '🔣',
  loveyou: '❤️',
  vv: '👁️',
  tostatus: '📱',
  ai: '🤖'
};

export function commandReact(cmd) {
  return COMMAND_REACTS[(cmd || '').toLowerCase()] || '✅';
}

export async function reactToCommand(sock, jid, msg, cmd) {
  try {
    await sock.sendMessage(jid, { react: { text: commandReact(cmd), key: msg.key } });
    return true;
  } catch {
    return false;
  }
}

export default { commandReact, reactToCommand };
