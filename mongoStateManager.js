import mongoose from 'mongoose';

// ─── State Schema ─────────────────────────────────────────────────────────[...]
const stateSchema = new mongoose.Schema({
  _id: { type: String, default: 'singleton' }, // Always use same document
  userWantsVC: { type: Boolean, default: false },
  bumpTimestamps: { type: Map, of: Number, default: new Map() },
  updatedAt: { type: Date, default: Date.now }
});

const StateModel = mongoose.model('State', stateSchema);

// ─── MongoDB State Manager ──────────────────────────────────────────────────
export class MongoStateManager {
  constructor(mongoUri) {
    this.mongoUri = mongoUri;
    this.connected = false;
  }

  /**
   * Connect to MongoDB
   */
  async connect() {
    try {
      if (!this.mongoUri) {
        throw new Error('MONGODB_URI not set in environment variables');
      }

      await mongoose.connect(this.mongoUri, {
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 10000,
      });

      this.connected = true;
      console.log('[mongodb] ✅ Connected to MongoDB Atlas');
      return true;
    } catch {
      console.error('[mongodb] Connection failed. Check database availability and configuration.');
      this.connected = false;
      return false;
    }
  }

  /**
   * Load state from MongoDB
   */
  async loadState() {
    if (!this.connected) throw new Error('Cannot load state while disconnected');
    const doc = await StateModel.findByIdAndUpdate(
      'singleton',
      { $setOnInsert: { userWantsVC: false, bumpTimestamps: {} } },
      { upsert: true, new: true }
    );
    // Object.entries(new Map()) is empty, even when the map has values.
    const state = doc.toObject({ flattenMaps: true });
    state.bumpTimestamps ??= {};
    return state;
  }

  // Never replace another service's timestamp or move a later confirmation back.
  async recordBump(botId, timestamp) {
    if (!this.connected || !/^\d+$/.test(botId) || !Number.isSafeInteger(timestamp) || timestamp <= 0) {
      return false;
    }
    try {
      const result = await StateModel.updateOne(
        { _id: 'singleton' },
        { $max: { ['bumpTimestamps.' + botId]: timestamp }, $currentDate: { updatedAt: true } }
      );
      return result.matchedCount === 1;
    } catch {
      return false;
    }
  }

  /**
   * Save state to MongoDB
   */
  async saveState(state) {
    try {
      if (!this.connected) {
        console.warn('[mongodb] Not connected, skipping save');
        return false;
      }

      const updateData = {
        userWantsVC: state.userWantsVC,
        updatedAt: new Date(),
      };

      // Save bump timestamps
      if (state.bumpTimestamps) {
        updateData.bumpTimestamps = state.bumpTimestamps;
      }

      await StateModel.findByIdAndUpdate(
        'singleton',
        updateData,
        { upsert: true, new: true }
      );

      console.log('[mongodb] ✅ State saved successfully');
      return true;
    } catch {
      console.error('[mongodb] State write failed.');
      return false;
    }
  }

  /**
   * Update specific field
   */
  async updateField(fieldName, value) {
    try {
      if (!this.connected) {
        console.warn('[mongodb] Not connected, skipping update');
        return false;
      }

      const updateData = { [fieldName]: value, updatedAt: new Date() };

      await StateModel.findByIdAndUpdate(
        'singleton',
        updateData,
        { upsert: true, new: true }
      );

      console.log(`[mongodb] ✅ Updated ${fieldName}`);
      return true;
    } catch {
      console.error(`[mongodb] Update failed for ${fieldName}.`);
      return false;
    }
  }

  /**
   * Disconnect from MongoDB
   */
  async disconnect() {
    try {
      if (this.connected) {
        await mongoose.disconnect();
        this.connected = false;
        console.log('[mongodb] Disconnected');
      }
    } catch {
      console.error('[mongodb] Disconnect failed.');
    }
  }
}

export default MongoStateManager;
