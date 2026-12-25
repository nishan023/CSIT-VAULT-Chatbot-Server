const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGeminiService } = require('../services/geminiService');

const ok = { data: { candidates: [{ content: { parts: [{ text: 'First' }, { text: 'Hidden', thought: true }, { text: 'Second' }] } }] } };
function upstream(status, message, details) {
  return { response: { status, data: { error: { message, details } } } };
}
function setup(handler, initial = {}) {
  const config = { apiKey: 'test-credential', model: 'gemini-3.6-flash', ...initial };
  const calls = [];
  const logs = [];
  const service = createGeminiService({
    getConfig: () => config,
    client: { post: async (...args) => { calls.push(args); return handler(...args); } },
    log: { error: value => logs.push(value), warn: value => logs.push(value) }
  });
  return { ...service, config, calls, logs };
}

test('uses the key header, sends history and combines visible response parts', async () => {
  const service = setup(() => ok);
  assert.deepEqual(service.getStatus(), { apiKeyConfigured: true, aiStatus: 'not_checked' });
  const reply = await service.getGeminiResponse('Next', [{ role: 'user', text: 'Hello' }, { role: 'model', text: 'Hi' }]);
  assert.equal(reply, 'First\nSecond');
  assert.equal(service.calls[0][0].includes('test-credential'), false);
  assert.equal(service.calls[0][2].headers['x-goog-api-key'], 'test-credential');
  assert.deepEqual(service.calls[0][1].contents.map(item => item.role), ['user', 'model', 'user']);
  assert.equal(service.getStatus().aiStatus, 'ready');
});

test('revoked key returns 503, is not retried, and recovers after key rotation', async () => {
  const service = setup(() => {
    if (service.config.apiKey === 'replacement') return ok;
    throw upstream(403, 'Your API key was reported as leaked. test-credential');
  });
  for (let i = 0; i < 3; i++) {
    await assert.rejects(service.getGeminiResponse('Hello'), error => error.code === 'API_KEY_REVOKED' && error.status === 503 && !error.retryable && !error.message.includes('test-credential'));
  }
  assert.equal(service.calls.length, 1);
  assert.equal(service.logs.length, 1);
  assert.equal(service.logs.join('').includes('test-credential'), false);
  assert.equal(service.getStatus().aiStatus, 'unavailable');
  service.config.apiKey = 'replacement';
  assert.equal(await service.getGeminiResponse('Hello'), 'First\nSecond');
  assert.equal(service.getStatus().aiStatus, 'ready');
});

for (const [name, error, code, status, retryable] of [
  ['invalid key', upstream(400, 'API key not valid'), 'API_KEY_INVALID', 503, false],
  ['invalid key reason', upstream(400, 'Invalid argument', [{ reason: 'API_KEY_INVALID' }]), 'API_KEY_INVALID', 503, false],
  ['permission denied', upstream(403, 'Permission denied'), 'API_KEY_INVALID', 503, false],
  ['quota', upstream(429, 'Quota exceeded'), 'RATE_LIMITED', 429, true],
  ['unknown model', upstream(404, 'Model not found'), 'MODEL_UNAVAILABLE', 503, false],
  ['timeout', { code: 'ECONNABORTED' }, 'AI_TIMEOUT', 504, true],
  ['network failure', { code: 'ENOTFOUND' }, 'AI_UNAVAILABLE', 503, true],
  ['provider outage', upstream(503, 'Unavailable'), 'AI_UNAVAILABLE', 503, true],
  ['bad provider request', upstream(400, 'Invalid request'), 'AI_REQUEST_FAILED', 502, false]
]) {
  test(name + ' has a safe, specific error without model retry loops', async () => {
    const service = setup(() => { throw error; });
    await assert.rejects(service.getGeminiResponse('Hello'), result => result.code === code && result.status === status && result.retryable === retryable);
    assert.equal(service.calls.length, 1);
  });
}

test('missing or placeholder key never reaches Google', async () => {
  for (const apiKey of ['', 'your_gemini_api_key_here']) {
    const service = setup(() => ok, { apiKey });
    await assert.rejects(service.getGeminiResponse('Hello'), { code: 'API_KEY_MISSING', status: 503 });
    assert.equal(service.calls.length, 0);
    assert.equal(service.getStatus().aiStatus, 'not_configured');
  }
});

test('empty and safety-blocked responses are not successful answers', async () => {
  const empty = setup(() => ({ data: {} }));
  await assert.rejects(empty.getGeminiResponse('Hello'), { code: 'EMPTY_RESPONSE', status: 502 });
  const blocked = setup(() => ({ data: { promptFeedback: { blockReason: 'SAFETY' } } }));
  await assert.rejects(blocked.getGeminiResponse('Hello'), { code: 'RESPONSE_BLOCKED', status: 422 });
});

test('transient failures can recover on a later explicit request', async () => {
  let attempts = 0;
  const service = setup(() => { if (!attempts++) throw upstream(503, 'Unavailable'); return ok; });
  await assert.rejects(service.getGeminiResponse('Hello'));
  assert.equal(service.getStatus().aiStatus, 'degraded');
  assert.equal(await service.getGeminiResponse('Hello'), 'First\nSecond');
});

test('Gemini Helium uses the documented endpoint and a single bounded request', async () => {
  const service = setup(() => ok, { model: 'gemini-helium' });
  await service.getGeminiResponse('Show a linked list');
  const [[url, payload, options]] = service.calls;
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent');
  assert.equal(payload.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  assert.ok(payload.systemInstruction.parts[0].text.includes('CSIT'));
  assert.equal(options.maxRedirects, 0);
  assert.ok(options.timeout > 0 && options.timeout < 90000);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(service.calls.length, 1);
});

test('blocked candidates and thought-only answers never appear as messages', async () => {
  const candidate = { finishReason: 'SAFETY', content: { parts: [{ text: 'filtered' }] } };
  const service = setup(() => ({ data: { candidates: [candidate] } }));
  await assert.rejects(service.getGeminiResponse('Study question'), { code: 'RESPONSE_BLOCKED', status: 422 });
  candidate.finishReason = 'STOP';
  candidate.content.parts[0].thought = true;
  await assert.rejects(service.getGeminiResponse('Study question'), { code: 'EMPTY_RESPONSE', status: 502 });
});

test('obsolete defaults upgrade to Helium and custom model IDs are preserved', () => {
  const { getGeminiConfig } = require('../config');
  const old = process.env.GEMINI_MODEL;
  try {
    for (const value of ['', '  ', 'gemini-3.5-flash', 'models/gemini-3.6-flash', 'gemini-flash-latest']) {
      process.env.GEMINI_MODEL = value;
      assert.equal(getGeminiConfig().model, 'gemini-helium');
    }
    process.env.GEMINI_MODEL = ' models/gemini-3.5-flash-lite ';
    assert.equal(getGeminiConfig().model, 'gemini-3.5-flash-lite');
  } finally {
    if (old === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = old;
  }
});
