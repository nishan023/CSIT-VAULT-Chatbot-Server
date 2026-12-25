const axios = require('axios');
const { getGeminiConfig } = require('../config');
const { logger } = require('../utils/logger');

const SYSTEM_INSTRUCTION = `You are The CSIT Vault AI Assistant, an educational guide for The CSIT Vault, created by Nishan Dhakal. Help BSc. CSIT students with TU curriculum topics, programming, algorithms, databases, networks, lab work and exam preparation.
Explain concepts clearly, use short sections and examples, and format code in fenced Markdown blocks with a language. Ask for the semester or syllabus version when needed. Do not invent official syllabus details, past questions, links or platform resources. You do not have access to a live library of platform documents. Encourage understanding and be honest about uncertainty.`;

class ChatServiceError extends Error {
  constructor(code, status, message, retryable = false) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function configured(key) {
  return Boolean(key) && !/your_|placeholder|replace_me/i.test(key);
}

function classifyError(error) {
  if (error instanceof ChatServiceError) return error;
  const status = error.response?.status;
  const detail = error.response?.data?.error;
  const message = detail?.message || '';
  const reason = Array.isArray(detail?.details) ? detail.details.find(item => item?.reason)?.reason : '';
  if (status === 429) {
    return new ChatServiceError('RATE_LIMITED', 429, 'Usage limit reached. Please try again later.', true);
  }
  if (/leaked|revoked/i.test(message)) {
    return new ChatServiceError('API_KEY_REVOKED', 503, 'The site owner needs to update the AI connection.');
  }
  if (status === 401 || status === 403 || /^API_KEY_/.test(reason) || /API.?key/i.test(message)) {
    return new ChatServiceError('API_KEY_INVALID', 503, 'The site owner needs to check the AI connection.');
  }
  if (status === 404 || /model.*(not found|no longer available|not supported)/i.test(message)) {
    return new ChatServiceError('MODEL_UNAVAILABLE', 503, 'The assistant needs a model configuration update.');
  }
  if ([408, 504].includes(status) || ['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'].includes(error.code)) {
    return new ChatServiceError('AI_TIMEOUT', 504, 'The assistant took too long to respond. Please try again.', true);
  }
  if (!status || status >= 500) {
    return new ChatServiceError('AI_UNAVAILABLE', 503, 'The AI service is unavailable. Please try again shortly.', true);
  }
  return new ChatServiceError('AI_REQUEST_FAILED', 502, 'The assistant could not process this question. Please rephrase it.');
}

function visibleAnswer(data) {
  const candidate = data?.candidates?.[0];
  if (data?.promptFeedback?.blockReason ||
      ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(candidate?.finishReason)) {
    throw new ChatServiceError('RESPONSE_BLOCKED', 422, 'Please rephrase your question.');
  }
  const parts = candidate?.content?.parts;
  const reply = Array.isArray(parts) ? parts
    .filter(part => !part?.thought && typeof part?.text === 'string')
    .map(part => part.text).join('\n').trim() : '';
  if (!reply) {
    throw new ChatServiceError('EMPTY_RESPONSE', 502, 'No answer came back. Please try again.', true);
  }
  return reply;
}

const FLASH_LITE = 'gemini-3.5-flash-lite';
const REQUEST_BUDGET_MS = 40000;
const PRIMARY_LIMIT_MS = 18000;
const COOLDOWN_MS = 60000;

function createGeminiService({ getConfig = getGeminiConfig, client = axios, log = logger, now = Date.now } = {}) {
  let active;
  function readConfig() {
    const { apiKey, model } = getConfig();
    // Each in-flight request keeps its own state if credentials change during a response.
    if (!active || active.apiKey !== apiKey || active.model !== model) {
      active = { apiKey, model, status: 'not_checked', blocked: null, pauseUntil: 0, lastResponseModel: null };
    }
    return active;
  }

  function getStatus() {
    const { apiKey, status, model, lastResponseModel } = readConfig();
    const apiKeyConfigured = configured(apiKey);
    return {
      apiKeyConfigured, aiStatus: apiKeyConfigured ? status : 'not_configured',
      ...(model === 'gemini-helium' ? { fallbackModel: FLASH_LITE } : {}),
      ...(lastResponseModel ? { lastResponseModel } : {}),
    };
  }

  async function getGeminiResponse(prompt, history = []) {
    const config = readConfig();
    const { apiKey, model } = config;
    if (!configured(apiKey)) {
      throw new ChatServiceError('API_KEY_MISSING', 503, 'The assistant is being set up. Please check back soon.');
    }
    if (config.blocked) throw config.blocked;
    const contents = history.slice(-10).map(({ role, text }) => ({ role, parts: [{ text }] }));
    contents.push({ role: 'user', parts: [{ text: prompt }] });
    // At most two serial calls share one deadline. Only Helium uses the standby model.
    const deadline = now() + REQUEST_BUDGET_MS;
    async function request(target, timeout) {
      const generationConfig = { maxOutputTokens: 4096 };
      if (target === 'gemini-helium') generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
      const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(target) + ':generateContent';
      const { data } = await client.post(url, {
        contents,
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        generationConfig,
      }, {
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        maxRedirects: 0,
        timeout,
        signal: AbortSignal.timeout(timeout),
      });
      const reply = visibleAnswer(data);
      config.lastResponseModel = target;
      config.status = 'ready';
      return reply;
    }

    try {
      if (model !== 'gemini-helium') return await request(model, REQUEST_BUDGET_MS);
      if (now() < config.pauseUntil) return await request(FLASH_LITE, REQUEST_BUDGET_MS);
      try {
        const reply = await request(model, PRIMARY_LIMIT_MS);
        config.pauseUntil = 0;
        return reply;
      } catch (error) {
        const safe = classifyError(error);
        const remaining = deadline - now();
        if (!['AI_UNAVAILABLE', 'AI_TIMEOUT'].includes(safe.code) || remaining < 1000 || config.blocked) {
          throw safe;
        }
        log.warn('Helium request failed: ' + safe.code + '. Trying Flash-Lite once.');
        const reply = await request(FLASH_LITE, Math.min(remaining, REQUEST_BUDGET_MS));
        // Pause Helium only after the alternative has actually answered.
        config.pauseUntil = now() + COOLDOWN_MS;
        return reply;
      }
    } catch (error) {
      const safe = classifyError(error);
      if (['API_KEY_REVOKED', 'API_KEY_INVALID'].includes(safe.code)) {
        config.blocked = safe;
        config.status = 'unavailable';
        log.error(safe.code + ': Check the server credential.');
      } else {
        if (safe.code !== 'RESPONSE_BLOCKED') config.status = 'degraded';
        log.warn('Gemini request failed: ' + safe.code);
      }
      throw safe;
    }
  }

  return { getGeminiResponse, getStatus };
}

module.exports = { ...createGeminiService(), createGeminiService, ChatServiceError };
