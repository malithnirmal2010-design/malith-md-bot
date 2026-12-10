// Pairing-code abuse guard for the pairing site (/pair endpoint).
// A phone number may request a pairing code at most MAX_ATTEMPTS times
// inside a rolling WINDOW, counted from the normalized digits only
// (spaces, +, etc. are stripped first, so "+94 77..." and "9477..."
// count as the same number). The next request inside the window
// refuses the code and blocks the number for BLOCK_MS; while blocked
// every request is refused with a plain error message.
// Storage: MongoDB (via lib/db.js) when connected, so blocks survive
// restarts and redeploys; otherwise an in-memory store, so the limit
// still works within a single process run. Only the phone number,
// attempt timestamps and the block-until time are stored.
import db from './db.js';

const WINDOW_MS = 60 * 60 * 1000;      // 60 minutes (rolling window)
const MAX_ATTEMPTS = 2;                // 2 pairing codes per window
const BLOCK_MS = 24 * 60 * 60 * 1000;  // 24 hours blocked

const BLOCKED_MESSAGE = 'This number is blocked due to too many pairing attempts. Try again later.';

// In-memory fallback: number -> { attempts: [ms], blockedUntil: ms|null }
const memory = new Map();

function normalize(number) {
  return String(number || '').replace(/[^0-9]/g, '');
}

async function loadRecord(number) {
  if (db.isConnected()) {
    try {
      const doc = await db.getPairingAttempts(number);
      if (doc) {
        return {
          attempts: (doc.attempts || []).map((d) => new Date(d).getTime()),
          blockedUntil: doc.blockedUntil ? new Date(doc.blockedUntil).getTime() : null
        };
      }
    } catch (e) {
      console.log('[pair-guard] mongo load failed, using memory: ' + e.message);
    }
  }
  const m = memory.get(number);
  return m ? { attempts: [...m.attempts], blockedUntil: m.blockedUntil } : { attempts: [], blockedUntil: null };
}

async function saveRecord(number, rec) {
  memory.set(number, { attempts: [...rec.attempts], blockedUntil: rec.blockedUntil });
  if (db.isConnected()) {
    try {
      await db.savePairingAttempts(number, {
        attempts: rec.attempts.map((t) => new Date(t)),
        blockedUntil: rec.blockedUntil ? new Date(rec.blockedUntil) : null
      });
    } catch (e) {
      console.log('[pair-guard] mongo save failed, memory only: ' + e.message);
    }
  }
}

// Check + record one pairing-code request for a normalized number.
// Returns { allowed: true, attemptsUsed } or
// { allowed: false, blockedUntil: Date }.
async function tryPairingRequest(rawNumber) {
  const number = normalize(rawNumber);
  const now = Date.now();
  const rec = await loadRecord(number);
  if (rec.blockedUntil && rec.blockedUntil > now) {
    return { allowed: false, blockedUntil: new Date(rec.blockedUntil) };
  }
  const recent = rec.attempts.filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    rec.blockedUntil = now + BLOCK_MS;
    rec.attempts = recent;
    await saveRecord(number, rec);
    return { allowed: false, blockedUntil: new Date(rec.blockedUntil) };
  }
  recent.push(now);
  rec.attempts = recent;
  rec.blockedUntil = null;
  await saveRecord(number, rec);
  return { allowed: true, attemptsUsed: recent.length };
}

export { tryPairingRequest, normalize, BLOCKED_MESSAGE, WINDOW_MS, MAX_ATTEMPTS, BLOCK_MS };
export default { tryPairingRequest, normalize, BLOCKED_MESSAGE, WINDOW_MS, MAX_ATTEMPTS, BLOCK_MS };
