/**
 * Baseline: everything that existed before versioned migrations. Idempotent, so
 * it creates a fresh database and adopts a pre-existing one (including old
 * SQLite files missing later columns). Do not edit — add 0002+ instead.
 * The logic lives in config/schema.js (applyBaselineSchema) and is frozen.
 */
module.exports = {
  name: 'baseline',
  async up() {
    await require('../config/schema').applyBaselineSchema();
  },
};
