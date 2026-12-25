# The CSIT Vault Chatbot

Node.js/Express API for The CSIT Vault study assistant, powered by Gemini. Use Node.js 20 or newer.

## Run locally

```powershell
npm ci
# Only if .env does not already exist:
Copy-Item .env.example .env
npm run check:gemini
npm start
```

Set GEMINI_API_KEY in the backend .env file before running the connection check. Keep the existing key if the check succeeds. The default is Gemini Helium (`gemini-helium`) with low thinking effort. The previous defaults `gemini-3.5-flash`, `gemini-3.6-flash` and `gemini-flash-latest` migrate to Helium. Other model IDs in `GEMINI_MODEL` are respected. Use a model that accepts GenerateContent. A question has a 40-second total deadline. If Helium is temporarily unavailable or takes longer than 18 seconds, the server tries Gemini 3.5 Flash-Lite once within the remaining time. A successful fallback sends new questions directly to Flash-Lite for 60 seconds before trying Helium again. Custom model IDs do not use this fallback.

When the sibling ChatBot-Frontend folder is present, open http://localhost:5500/?api=local to test the client against this local API. If only the backend repository is deployed, / returns service information; host the frontend repository separately.

## Fixing the leaked/revoked key message

A key blocked by Google cannot be repaired in code. If **npm run check:gemini** reports API_KEY_REVOKED:

1. Create a replacement in [Google AI Studio](https://aistudio.google.com/app/apikey).
2. Set GEMINI_API_KEY in the backend .env for local development.
3. For the deployed service, update **Render → your service → Environment → GEMINI_API_KEY** as well.
4. Restart the backend or redeploy Render. The running process loads configuration at startup.
5. Run npm run check:gemini again, then test a question.

Changing a laptop .env does not update Render. Hosting environment variables take precedence over .env. If the local check succeeds but an old process or the deployed app still reports a revoked key, restart/update that environment rather than repeatedly changing models.

Never put a Gemini key in HTML, browser JavaScript, Blogger gadgets, screenshots, or source control. .env and logs are ignored by Git. The API sends the key to Google in an HTTP header, not in the URL. No raw provider errors or student prompts are logged by the new chatbot code.

Reference: [Google's blocked-key troubleshooting](https://ai.google.dev/gemini-api/docs/troubleshooting#blocked-or-non-working-api-keys).

## Render deployment

- Deploy the backend repository.
- Build command: npm ci
- Start command: npm start
- Environment: GEMINI_API_KEY and optionally GEMINI_MODEL.
- Let Render supply PORT.
- Restart/redeploy after changing environment variables.
- Deploy frontend changes separately; its default public API URL is https://the-csit-vault-chatbot-iale.onrender.com.

The backend has no compilation step. The previous recursive build script was removed.

## API

### GET /health

Reports server liveness and locally known AI state. It makes no paid Gemini request and never returns the key.

```json
{
  "status": "OK",
  "message": "Server is running",
  "apiKeyConfigured": true,
  "aiStatus": "not_checked",
  "model": "gemini-helium",
  "fallbackModel": "gemini-3.5-flash-lite",
  "timestamp": "..."
}
```

The model field identifies the primary model. After a successful answer, lastResponseModel shows which model served the most recent reply in this process.

aiStatus is not_configured, not_checked, ready, degraded or unavailable. A configured key is not proof that it works; ready means a prior Gemini request succeeded in this process.

### POST /api/chatbot/ask

```json
{
  "prompt": "Explain binary search",
  "history": [
    { "role": "user", "text": "I am learning algorithms." },
    { "role": "model", "text": "What would you like to explore?" }
  ]
}
```

prompt must contain 1–4,000 characters. Optional history contains at most 10 alternating user/model messages (five completed exchanges), each at most 30,000 characters. Success returns `{ "success": true, "reply": "...", "answerSource": "site_and_ai" | "ai_general", "siteSearch": { "status": "matched" | "no_match" | "skipped" | "unavailable", "coverage": "public_posts_and_pages", "results": [...] } }`. Site search indexes The CSIT Vault's public Blogger posts and pages (`feeds/posts/default` and `feeds/pages/default`, with sitemap XML fallback) with bounded caching (15-minute fresh TTL, 6-hour stale window, 60-second failure cooldown). It does not crawl private pages or external PDF/Drive documents.

Failures return { "success": false, "code": "...", "error": "visitor-safe message", "retryable": false }:

| Status | Examples |
| --- | --- |
| 400 | Invalid question, JSON or history |
| 413 | Request body exceeds 384 KB |
| 422 | Gemini blocked the answer |
| 429 | Gemini quota/rate limit; includes Retry-After |
| 502 | Empty response or rejected provider request |
| 503 | Missing/rejected key, unavailable model or provider |
| 504 | Gemini request timed out |

Rejected credentials are remembered in this server process so repeated questions do not repeatedly call Google with the same bad key. Restart after fixing credentials or permission settings. Credential errors, quota limits, invalid requests and blocked or empty answers never trigger the fallback. If both models fail, the user can retry manually.

## Checks

```powershell
npm test
npm run check:gemini
```

The test suite uses mocked Gemini responses and local HTTP requests, with no API usage. The connection check sends one short question, uses the same fallback policy and prints the model that answered. It never prints the credential.

## Blogger

The client repository contains an inline Blogger widget in index.html. Install it once through the theme XML or an HTML/JavaScript gadget. Check the deployed /health endpoint for the model ID and send a real test question to verify the provider connection.

Created for The CSIT Vault by Nishan Dhakal.
