const app = require('../server/server');
const { initDatabase } = require('../server/db');

let isInitialized = false;
let initPromise = null;

module.exports = async (req, res) => {
  if (!isInitialized) {
    if (!initPromise) {
      initPromise = initDatabase()
        .then(() => {
          isInitialized = true;
        })
        .catch((e) => {
          initPromise = null;
          console.error('Database initialization on serverless startup error:', e);
        });
    }
    await initPromise;
  }
  return app(req, res);
};
