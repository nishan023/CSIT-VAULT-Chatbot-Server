const path = require('node:path');
// Hosting environment variables take precedence over the local file.
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
function getGeminiConfig() {
  // Upgrade the Flash defaults used by older Render deployments and local .env files.
  const selected = (process.env.GEMINI_MODEL || '').trim().replace(/^models\//, '');
  const legacy = ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-flash-latest'];
  return {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    model: !selected || legacy.includes(selected) ? 'gemini-helium' : selected,
  };
}
module.exports = { getGeminiConfig };
