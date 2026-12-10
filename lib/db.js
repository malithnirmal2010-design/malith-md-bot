// MongoDB connection for Malith-MD (optional — the bot works without it).
// The connection string comes ONLY from the MONGODB_URI environment
// variable set on the host. It is never stored in the repo.
// Used to save the bot's settings online so they survive a redeploy
// or a host move (settings.json on disk is still the live store).
import mongoose from 'mongoose';

let connected = false;
let connecting = null;

const settingsSchema = new mongoose.Schema({
  _id: { type: String, default: 'global' },
  data: { type: Object, default: {} },
  updatedAt: { type: Date, default: Date.now }
}, { versionKey: false });

const SettingsDoc = mongoose.models.BotSettings
  || mongoose.model('BotSettings', settingsSchema);

// Pairing-code rate limit (see lib/pairingGuard.js).
// Only the normalized phone number, attempt timestamps and the
// block-until time are stored — nothing sensitive.
const pairingAttemptsSchema = new mongoose.Schema({
  _id: { type: String },
  attempts: { type: [Date], default: [] },
  blockedUntil: { type: Date, default: null },
  updatedAt: { type: Date, default: Date.now }
}, { versionKey: false });
// Stale records (no activity for 48h) are removed automatically.
pairingAttemptsSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 48 * 60 * 60 });

const PairingAttemptDoc = mongoose.models.PairingAttempt
  || mongoose.model('PairingAttempt', pairingAttemptsSchema);

async function getPairingAttempts(number) {
  if (!connected) return null;
  try {
    return await PairingAttemptDoc.findById(number).lean();
  } catch (e) {
    console.log('[mongo] pairing attempts load failed: ' + e.message);
    return null;
  }
}

async function savePairingAttempts(number, data) {
  if (!connected) return false;
  try {
    await PairingAttemptDoc.updateOne(
      { _id: number },
      { $set: { attempts: data.attempts || [], blockedUntil: data.blockedUntil || null, updatedAt: new Date() } },
      { upsert: true }
    );
    return true;
  } catch (e) {
    console.log('[mongo] pairing attempts save failed: ' + e.message);
    return false;
  }
}

async function connect() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return false;
  if (connected) return true;
  if (connecting) return connecting;
  connecting = mongoose.connect(uri, {
    // Database name comes from MONGODB_DB so the SAME connection
    // string works on two deployments with different databases
    // (bot-hosting keeps the default 'malith-md', the second
    // deployment sets MONGODB_DB=malith-md-2). The dbName option
    // overrides any database in the connection string itself.
    // Per-bot docs are keyed by bot number inside the database, so a
    // different database fully isolates the deployments' settings
    // and pairing attempts.
    dbName: process.env.MONGODB_DB || 'malith-md',
    serverSelectionTimeoutMS: 10000
  })
    .then(() => {
      connected = true;
      console.log('[mongo] connected');
      return true;
    })
    .catch((e) => {
      console.log('[mongo] connect failed: ' + e.message);
      connecting = null;
      return false;
    });
  return connecting;
}

function isConnected() { return connected; }

async function loadSettings(docId = 'global') {
  if (!connected) return null;
  try {
    const doc = await SettingsDoc.findById(docId).lean();
    return doc ? doc.data : null;
  } catch (e) {
    console.log('[mongo] load failed: ' + e.message);
    return null;
  }
}

async function saveSettings(docId, data) {
  if (!connected) return false;
  try {
    await SettingsDoc.updateOne(
      { _id: docId },
      { $set: { data, updatedAt: new Date() } },
      { upsert: true }
    );
    return true;
  } catch (e) {
    console.log('[mongo] save failed: ' + e.message);
    return false;
  }
}

export { connect, isConnected, loadSettings, saveSettings, getPairingAttempts, savePairingAttempts };
export default { connect, isConnected, loadSettings, saveSettings, getPairingAttempts, savePairingAttempts };
