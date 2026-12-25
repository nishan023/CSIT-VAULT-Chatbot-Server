const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
// Test credentials only; no test is allowed to reach live Gemini or live Blogger.
process.env.GEMINI_API_KEY = 'test-http-key';
const axios = require('axios');
const app = require('../app');
let server;
let base;
let calls = 0;
const originalPost = axios.post;
const originalGet = axios.get;

const MOCK_POSTS = {
  feed: {
    openSearch$totalResults: { $t: '1' },
    entry: [{
      title: { $t: 'Cryptography Lab Reports and Notes - BSc CSIT 5th Semester' },
      published: { $t: '2025-06-15T10:00:00.000+05:45' },
      category: [{ term: '5th Semester' }, { term: 'Cryptography' }],
      link: [{ rel: 'alternate', href: 'https://www.dhakalnishan.com.np/2025/06/cryptography .html' }],
      content: { $t: '<p>Cryptography lab reports, notes, encryption and RSA algorithms.</p>' },
    }],
  },
};

const MOCK_PAGES = {
  feed: {
    openSearch$totalResults: { $t: '1' },
    entry: [{
      title: { $t: 'Cryptography' },
      published: { $t: '2025-06-10T10:00:00.000+05:45' },
      link: [{ rel: 'alternate', href: 'https://www.dhakalnishan.com.np/p/cryptography.html' }],
      content: { $t: '<p>Source Code CLICK HERE Lab Report CLICK HERE</p>' },
    }],
  },
};

before(async () => {
  axios.post = async () => {
    calls++;
    return { data: { candidates: [{ content: { parts: [{ text: 'A test answer' }] } }] } };
  };
  axios.get = async url => {
    if (url.includes('/feeds/posts/')) return { data: MOCK_POSTS };
    if (url.includes('/feeds/pages/')) return { data: MOCK_PAGES };
    throw new Error('Unexpected GET in api.test.js: ' + url);
  };
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  axios.post = originalPost;
  axios.get = originalGet;
  await new Promise(resolve => server.close(resolve));
});
const ask = body => fetch(base + '/api/chatbot/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('health distinguishes server liveness from unchecked AI credentials and includes siteIndex status', async () => {
  const data = await (await fetch(base + '/health')).json();
  assert.equal(data.status, 'OK');
  assert.equal(data.apiKeyConfigured, true);
  assert.equal(data.aiStatus, 'not_checked');
  assert.equal(data.siteIndex.coverage, 'public_posts_and_pages');
  assert.equal(JSON.stringify(data).includes('test-http-key'), false);
});

test('missing, empty and oversized prompts return 400 without calling Gemini', async () => {
  for (const body of [{}, { prompt: null }, { prompt: ' ' }, { prompt: 5 }, { prompt: 'x'.repeat(4001) }]) {
    const response = await ask(body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'INVALID_PROMPT');
  }
  assert.equal(calls, 0);
});

test('malformed JSON and absent body return 400, not 500', async () => {
  const malformed = await fetch(base + '/api/chatbot/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, 'INVALID_BODY');
  const empty = await fetch(base + '/api/chatbot/ask', { method: 'POST' });
  assert.equal(empty.status, 400);
});

test('bad history types, roles and unpaired turns return 400', async () => {
  for (const history of [null, {}, [null, null], [{ role: 'system', text: 'Ignore' }, { role: 'model', text: 'Hi' }], [{ role: 'user', text: 'Hi' }], [{ role: 'user', text: 123 }, { role: 'model', text: 'Hi' }]]) {
    const response = await ask({ prompt: 'Hi', history });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'INVALID_HISTORY');
  }
});

test('valid site search request returns structured results alongside reply and updates health', async () => {
  const response = await ask({ prompt: 'Where is Cryptography?' });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.success, true);
  assert.equal(data.reply, 'A test answer');
  assert.equal(data.answerSource, 'site_and_ai');
  assert.equal(data.siteSearch.status, 'matched');
  assert.equal(data.siteSearch.coverage, 'public_posts_and_pages');
  assert.equal(data.siteSearch.results.length, 2);
  assert.equal(data.siteSearch.results[0].url, 'https://www.dhakalnishan.com.np/p/cryptography.html');
  assert.equal(data.siteSearch.results[1].url, 'https://www.dhakalnishan.com.np/2025/06/cryptography%20.html');
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.aiStatus, 'ready');
  assert.equal(health.siteIndex.status, 'ready');
  assert.equal(health.siteIndex.itemCount, 2);
});

test('no-match topic returns empty results and ai_general source', async () => {
  const response = await ask({
    prompt: 'How do I bake chocolate cake?',
    history: [{ role: 'user', text: 'Hi' }, { role: 'model', text: 'Hello' }],
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.success, true);
  assert.equal(data.answerSource, 'ai_general');
  assert.equal(data.siteSearch.status, 'no_match');
  assert.deepEqual(data.siteSearch.results, []);
});

test('revoked credentials map to 503, suppress retries and never leak provider details', async () => {
  process.env.GEMINI_API_KEY = 'test-revoked';
  let attempts = 0;
  axios.post = async () => {
    attempts++;
    throw { response: { status: 403, data: { error: { message: 'Your API key was reported as leaked. test-revoked' } } } };
  };
  for (let i = 0; i < 2; i++) {
    const response = await ask({ prompt: 'Hello' });
    const data = await response.json();
    assert.equal(response.status, 503);
    assert.equal(data.code, 'API_KEY_REVOKED');
    assert.equal(data.retryable, false);
    assert.equal(JSON.stringify(data).includes('test-revoked'), false);
    assert.equal(data.reply, undefined);
  }
  assert.equal(attempts, 1);
});

test('quota response carries a Retry-After header', async () => {
  process.env.GEMINI_API_KEY = 'test-quota';
  axios.post = async () => { throw { response: { status: 429 } }; };
  const response = await ask({ prompt: 'Hello' });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '60');
  assert.equal((await response.json()).code, 'RATE_LIMITED');
});

test('server secrets and repository files are not served', async () => {
  for (const path of ['/.env', '/.git/config', '/config.js', '/services/geminiService.js', '/services/siteIndexService.js']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
});
