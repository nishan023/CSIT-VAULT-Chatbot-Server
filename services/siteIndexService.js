const axios = require('axios');
const { logger } = require('../utils/logger');

const DEFAULT_SITE_ORIGIN = 'https://www.dhakalnishan.com.np';
const DEFAULT_ALLOWED_HOSTS = ['www.dhakalnishan.com.np', 'dhakalnishan.com.np'];
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_STALE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_RETRY_COOLDOWN_MS = 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 4500;
const DEFAULT_MAX_PAGES_PER_FEED = 10;
const FEED_PAGE_SIZE = 150;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const COVERAGE_TYPE = 'public_posts_and_pages';

const BLOCKED_PATH_RE = /^\/(?:search|b|feeds|comment|admin|wp-admin|preview)(?:\/|$|\?)/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\ufeff]/g;

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  middot: '-',
  copy: '(c)',
  reg: '(r)',
};

const STOP_WORDS = new Set([
  'a', 'about', 'all', 'an', 'and', 'any', 'are', 'at', 'be', 'by', 'can',
  'could', 'do', 'does', 'find', 'for', 'from', 'get', 'give', 'have', 'help',
  'how', 'i', 'in', 'info', 'information', 'is', 'it', 'link', 'links', 'list',
  'locate', 'look', 'looking', 'me', 'my', 'need', 'of', 'on', 'or', 'page',
  'pages', 'please', 'post', 'posts', 'provide', 'related', 'resource',
  'resources', 'see', 'show', 'site', 'some', 'tell', 'that', 'the', 'this',
  'to', 'tu', 'vault', 'want', 'what', 'where', 'which', 'with', 'you', 'your',
  'bsc', 'csit', 'iost', 'blog', 'website', 'subject', 'subjects', 'course',
  'courses', 'material', 'materials', 'available', 'exist', 'there', 'here',
]);

const GENERIC_RESULT_WORDS = new Set([
  'note', 'lab', 'report', 'source', 'code', 'semester', 'sem', 'academic',
  'faculty', 'study', 'science', 'computer', 'technology', 'syllabus',
  'question', 'exam', 'practical', 'guide', 'overview', 'download', 'pdf',
]);

const GREETING_RE = /^(?:hi+|hello+|hey+|good\s+(?:morning|afternoon|evening)|namaste|thanks?(?:\s+you)?|thank\s*u|ty|ok(?:ay)?|cool|great|nice|bye|goodbye|see\s+ya|who\s+are\s+you|how\s+are\s+you)[\s!.?,]*$/i;

const SEMESTER_WORD_MAP = {
  first: '1st',
  second: '2nd',
  third: '3rd',
  fourth: '4th',
  fifth: '5th',
  sixth: '6th',
  seventh: '7th',
  eighth: '8th',
  '1st': '1st',
  '2nd': '2nd',
  '3rd': '3rd',
  '4th': '4th',
  '5th': '5th',
  '6th': '6th',
  '7th': '7th',
  '8th': '8th',
  '1': '1st',
  '2': '2nd',
  '3': '3rd',
  '4': '4th',
  '5': '5th',
  '6': '6th',
  '7': '7th',
  '8': '8th',
};

const ABBREVIATION_MAP = {
  crypto: ['cryptography'],
  daa: ['design', 'analysis', 'algorithm'],
  sad: ['system', 'analysis', 'design'],
  dbms: ['database', 'management', 'system'],
  dsa: ['data', 'structure', 'algorithm'],
  toc: ['theory', 'computation'],
  os: ['operating', 'system'],
  cn: ['computer', 'network'],
  cg: ['computer', 'graphic'],
  ca: ['computer', 'architecture'],
  nm: ['numerical', 'method'],
  ai: ['artificial', 'intelligence'],
  cdc: ['compiler', 'design', 'construction'],
  se: ['software', 'engineering'],
  wt: ['web', 'technology'],
  oop: ['oop', 'object', 'oriented', 'programming'],
  dl: ['digital', 'logic'],
  iit: ['introduction', 'information', 'technology'],
  stat: ['statistic'],
  stats: ['statistic'],
  math: ['mathematic'],
  maths: ['mathematic'],
  egov: ['governance'],
};

const UTILITY_PATH_TOKENS = [
  { re: /^\/p\/(?:3-test|3-test_12|test)\.html$/i, allowTokens: [] },
  { re: /^\/p\/privacy-policy\.html$/i, allowTokens: ['privacy', 'policy'] },
  { re: /^\/p\/terms-and-condition\.html$/i, allowTokens: ['term', 'condition'] },
  { re: /^\/p\/disclaimer\.html$/i, allowTokens: ['disclaimer'] },
  { re: /^\/p\/sitemap\.html$/i, allowTokens: ['sitemap'] },
  { re: /^\/p\/colleges\.html$/i, allowTokens: ['college'] },
  { re: /^\/p\/social-medias\.html$/i, allowTokens: ['social', 'media', 'github', 'linkedin', 'connect', 'follow'] },
  { re: /^\/p\/about-us\.html$/i, allowTokens: ['about', 'nishan', 'author', 'founder'] },
  { re: /^\/p\/contact-us\.html$/i, allowTokens: ['contact', 'email', 'reach'] },
];

function decodeEntities(text) {
  if (!text) return '';
  return String(text).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = parseInt(lower.slice(2), 16);
      if (code === 0x2013 || code === 0x2014) return '-';
      if (Number.isInteger(code) && code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
        return String.fromCodePoint(code);
      }
      return ' ';
    }
    if (lower.startsWith('#')) {
      const code = parseInt(lower.slice(1), 10);
      if (code === 0x2013 || code === 0x2014) return '-';
      if (Number.isInteger(code) && code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
        return String.fromCodePoint(code);
      }
      return ' ';
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : match;
  });
}

function sanitizePlainText(value, maxLength = 3000) {
  if (typeof value !== 'string') return '';
  const cleaned = decodeEntities(value)
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength).trim() : cleaned;
}

function truncateText(text, maxLength) {
  if (!text || text.length <= maxLength) return text || '';
  const slice = text.slice(0, maxLength - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxLength * 0.65) ? slice.slice(0, lastSpace) : slice;
  return cut.replace(/[.,;:\-\s]+$/, '') + '...';
}

function normalizeSiteUrl(rawUrl, { canonicalOrigin = DEFAULT_SITE_ORIGIN, allowedHosts = DEFAULT_ALLOWED_HOSTS } = {}) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) return null;
  if (parsed.port !== '') return null;

  const host = parsed.hostname.toLowerCase();
  const allowed = new Set(allowedHosts.map(item => String(item).toLowerCase()));
  if (!allowed.has(host)) return null;

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

  const canonical = new URL(canonicalOrigin);
  parsed.protocol = canonical.protocol;
  parsed.host = canonical.host;
  parsed.search = '';
  parsed.hash = '';

  if (BLOCKED_PATH_RE.test(parsed.pathname)) return null;

  return parsed.href;
}

function extractMetaDescription(html) {
  if (typeof html !== 'string' || !html) return '';
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const nameMatch = tag.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const name = (nameMatch?.[1] || nameMatch?.[2] || nameMatch?.[3] || '').trim().toLowerCase();
    if (name !== 'description') continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (contentMatch) {
      return sanitizePlainText(contentMatch[1] || contentMatch[2] || '', 400);
    }
  }
  return '';
}

function extractCleanText(html, maxLength = 3000) {
  if (typeof html !== 'string' || !html) return '';
  let text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head|title|noscript|svg|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(?:p|div|li|ul|ol|tr|td|th|br|hr|h[1-6]|section|article|header|footer|table|tbody|thead)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  return sanitizePlainText(text, maxLength);
}

function extractSameSiteLinks(html, opts) {
  if (typeof html !== 'string' || !html) return [];
  const links = new Set();
  const re = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    const candidate = decodeEntities((match[1] || match[2] || '').trim());
    if (!candidate) continue;
    let absolute = candidate;
    if (candidate.startsWith('/')) {
      absolute = (opts.canonicalOrigin || DEFAULT_SITE_ORIGIN) + candidate;
    }
    const normalized = normalizeSiteUrl(absolute, opts);
    if (normalized && /\/p\/[^/]+\.html$/i.test(normalized)) {
      links.add(normalized);
    }
  }
  return [...links];
}

function normalizeSemesterLabel(raw) {
  if (typeof raw !== 'string') return '';
  const match = raw.trim().match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|[1-8](?:st|nd|rd|th))\s+sem(?:ester)?\b/i);
  if (!match) return '';
  const ord = SEMESTER_WORD_MAP[match[1].toLowerCase()];
  return ord ? `${ord} Semester` : '';
}

function cleanResourceLabels(bodyText) {
  if (!bodyText) return [];
  const segments = bodyText
    .split(/\bclick\s+here\b/gi)
    .map(part => part.replace(/\b(?:download|view|open|link)\b/gi, '').replace(/[:|\-.,]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(part => part.length >= 2 && part.length <= 42);
  const seen = new Set();
  const out = [];
  for (const seg of segments) {
    const key = seg.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(seg.replace(/\bLAB\b/g, 'Lab'));
    if (out.length >= 4) break;
  }
  return out;
}

function buildExcerpt({ title, metaDescription, bodyText, semester, kind }) {
  const cleanMeta = sanitizePlainText(metaDescription || '', 300);
  if (cleanMeta.length >= 25 && !/click here/i.test(cleanMeta)) {
    return truncateText(cleanMeta, 220);
  }

  const strippedCta = sanitizePlainText(
    (bodyText || '').replace(/\bclick\s+here\b/gi, ' ').replace(/\s+/g, ' '),
    1500
  );

  const isMostlyLinks = strippedCta.length < 48 || /\bclick\s+here\b/i.test((bodyText || '').slice(0, 120)) && strippedCta.split(' ').length <= 12;
  if (isMostlyLinks) {
    const labels = cleanResourceLabels(bodyText);
    const semPart = semester ? ` (${semester})` : '';
    const kindWord = kind === 'post' ? 'post' : 'resource page';
    if (labels.length > 0) {
      const joined = labels.length === 1
        ? labels[0]
        : labels.slice(0, -1).join(', ') + ' and ' + labels[labels.length - 1];
      return truncateText(`${title}${semPart} ${kindWord} on The CSIT Vault with links for ${joined}.`, 220);
    }
    return truncateText(`${title}${semPart} ${kindWord} on The CSIT Vault.`, 220);
  }

  return truncateText(strippedCta, 220);
}

function cleanTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return '';
  // Strip any HTML markup if hostile feeds inject tags into the title field.
  const withoutTags = rawTitle.replace(/<[^>]*>/g, ' ');
  return sanitizePlainText(withoutTags, 160);
}

function normalizeLabels(categories) {
  if (!Array.isArray(categories)) return [];
  const seen = new Set();
  const labels = [];
  for (const cat of categories) {
    const raw = typeof cat === 'string' ? cat : cat?.term;
    if (typeof raw !== 'string') continue;
    const cleaned = sanitizePlainText(raw.replace(/<[^>]*>/g, ' '), 48);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    labels.push(cleaned);
    if (labels.length >= 6) break;
  }
  return labels;
}

function normalizeIsoDate(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function parseBloggerFeed(feedJson, kind = 'post', opts = {}) {
  const entries = feedJson?.feed?.entry;
  if (!Array.isArray(entries)) return { items: [], totalResults: 0 };

  const rawTotal = Number(feedJson?.feed?.openSearch$totalResults?.$t);
  const totalResults = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : entries.length;
  const items = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const links = Array.isArray(entry.link) ? entry.link : [];
    const altLink = links.find(link => link && link.rel === 'alternate' && typeof link.href === 'string');
    const url = normalizeSiteUrl(altLink?.href, opts);
    if (!url) continue;

    const title = cleanTitle(entry.title?.$t || '');
    if (!title) continue;

    const rawHtml = typeof entry.content?.$t === 'string'
      ? entry.content.$t
      : typeof entry.summary?.$t === 'string'
        ? entry.summary.$t
        : '';

    const labels = normalizeLabels(entry.category);
    const metaDescription = extractMetaDescription(rawHtml);
    const bodyText = extractCleanText(rawHtml, 3000);
    const publishedAt = normalizeIsoDate(entry.published?.$t || entry.updated?.$t);
    const semesterFromSelf = labels.map(normalizeSemesterLabel).find(Boolean) || normalizeSemesterLabel(title);
    const sameSiteLinks = kind === 'page' ? extractSameSiteLinks(rawHtml, opts) : [];

    items.push({
      url,
      title,
      kind: kind === 'page' ? 'page' : 'post',
      labels,
      semester: semesterFromSelf || '',
      publishedAt,
      metaDescription,
      bodyText,
      excerpt: buildExcerpt({ title, metaDescription, bodyText, semester: semesterFromSelf, kind }),
      sameSiteLinks,
      fromSitemap: false,
    });
  }

  return { items, totalResults };
}

function slugToTitle(urlStr) {
  try {
    const pathname = decodeURIComponent(new URL(urlStr).pathname);
    const base = pathname.split('/').filter(Boolean).pop() || '';
    const slug = base.replace(/\.html?$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!slug) return '';
    return slug.replace(/\b\w/g, ch => ch.toUpperCase());
  } catch {
    return '';
  }
}

function parseSitemapXml(xmlText, opts = {}) {
  if (typeof xmlText !== 'string' || !xmlText) return [];
  const items = [];
  const urlBlocks = xmlText.match(/<url\b[^>]*>[\s\S]*?<\/url>/gi) || [];
  for (const block of urlBlocks) {
    const locMatch = block.match(/<loc>\s*([^<]+?)\s*<\/loc>/i);
    if (!locMatch) continue;
    const url = normalizeSiteUrl(decodeEntities(locMatch[1]), opts);
    if (!url) continue;
    const lastmodMatch = block.match(/<lastmod>\s*([^<]+?)\s*<\/lastmod>/i);
    const publishedAt = lastmodMatch ? normalizeIsoDate(decodeEntities(lastmodMatch[1])) : null;
    const kind = /\/p\/[^/]+\.html$/i.test(url) ? 'page' : 'post';
    const title = cleanTitle(slugToTitle(url));
    if (!title) continue;
    const semester = normalizeSemesterLabel(title);
    items.push({
      url,
      title,
      kind,
      labels: [],
      semester,
      publishedAt,
      metaDescription: '',
      bodyText: '',
      excerpt: `${title} on The CSIT Vault (${kind === 'post' ? 'public post' : 'public page'}).`,
      sameSiteLinks: [],
      fromSitemap: true,
    });
  }
  return items;
}

function enrichAndDedupe(rawItems) {
  // Prefer richer entries when canonical URLs collide (e.g., feed entry over sitemap entry).
  const byUrl = new Map();
  for (const item of rawItems) {
    if (!item || !item.url || !item.title) continue;
    const existing = byUrl.get(item.url);
    if (!existing) {
      byUrl.set(item.url, item);
      continue;
    }
    const existingScore = (existing.fromSitemap ? 0 : 10) + (existing.bodyText?.length || 0) + (existing.labels?.length || 0) * 10;
    const nextScore = (item.fromSitemap ? 0 : 10) + (item.bodyText?.length || 0) + (item.labels?.length || 0) * 10;
    if (nextScore > existingScore) {
      byUrl.set(item.url, item);
    }
  }

  const items = [...byUrl.values()];
  // Derive semester for static subject pages from semester hub page links (data-driven).
  const semesterByUrl = new Map();
  for (const item of items) {
    if (item.kind !== 'page') continue;
    const semMatch = item.title.match(/^(first|second|third|fourth|fifth|sixth|seventh|eighth|[1-8](?:st|nd|rd|th))\s+semester$/i);
    if (!semMatch) continue;
    const semLabel = normalizeSemesterLabel(item.title);
    if (!semLabel) continue;
    for (const linked of item.sameSiteLinks || []) {
      if (!semesterByUrl.has(linked)) semesterByUrl.set(linked, semLabel);
    }
  }

  return items.map(item => {
    const derivedSemester = item.semester || semesterByUrl.get(item.url) || '';
    const excerpt = item.fromSitemap
      ? item.excerpt
      : buildExcerpt({
          title: item.title,
          metaDescription: item.metaDescription,
          bodyText: item.bodyText,
          semester: derivedSemester,
          kind: item.kind,
        });
    let pathname = '';
    try {
      pathname = decodeURIComponent(new URL(item.url).pathname).toLowerCase();
    } catch {
      pathname = '';
    }
    return {
      url: item.url,
      title: item.title,
      kind: item.kind,
      labels: item.labels || [],
      semester: derivedSemester,
      publishedAt: item.publishedAt || null,
      excerpt,
      searchText: item.bodyText || '',
      pathname,
    };
  });
}

function stemToken(token) {
  if (!token) return '';
  if (token.length <= 3) return token;
  if (Object.prototype.hasOwnProperty.call(ABBREVIATION_MAP, token)) return token;
  if (token.endsWith('ies') && token.length > 4) return token.slice(0, -3) + 'y';
  if (token.endsWith('ing') && token.length > 6) return token.slice(0, -3);
  if (token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('is') && !token.endsWith('os') && token !== 'analysis') {
    return token.slice(0, -1);
  }
  return token;
}

function normalizeWords(text) {
  if (!text) return '';
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseQuery(rawQuery) {
  const cleaned = normalizeWords(rawQuery);
  if (!cleaned) return null;
  const rawTokens = cleaned.split(' ').filter(Boolean);
  const meaningful = [];
  const allStems = [];

  for (const raw of rawTokens) {
    const semOrd = SEMESTER_WORD_MAP[raw];
    if (semOrd && raw.match(/^(?:first|second|third|fourth|fifth|sixth|seventh|eighth|[1-8](?:st|nd|rd|th))$/)) {
      meaningful.push(semOrd);
      allStems.push(semOrd);
      continue;
    }
    if (STOP_WORDS.has(raw)) continue;
    const stem = Object.prototype.hasOwnProperty.call(ABBREVIATION_MAP, raw) ? raw : stemToken(raw);
    allStems.push(stem);
    if (!GENERIC_RESULT_WORDS.has(stem)) {
      meaningful.push(stem);
    }
  }

  const aliasGroups = [];
  for (const token of meaningful) {
    const aliases = ABBREVIATION_MAP[token];
    if (aliases) {
      aliasGroups.push(aliases.map(stemToken));
    }
  }

  const phrase = meaningful.join(' ');
  const wantsNotes = allStems.includes('note');
  const wantsLab = allStems.includes('lab') || allStems.includes('report');
  const wantsSemesterOnly = meaningful.length > 0 && meaningful.every(t => /^[1-8](?:st|nd|rd|th)$/.test(t));

  return {
    cleaned,
    rawTokens,
    allStems: [...new Set(allStems)],
    meaningful: [...new Set(meaningful)],
    aliasGroups,
    phrase,
    wantsNotes,
    wantsLab,
    wantsSemesterOnly,
  };
}

function scoreItem(item, query) {
  const titleNorm = normalizeWords(item.title);
  const titleStems = new Set(titleNorm.split(' ').filter(Boolean).map(stemToken));
  const labelNorms = item.labels.map(normalizeWords).filter(Boolean);
  const labelStems = new Set(labelNorms.flatMap(l => l.split(' ')).filter(Boolean).map(stemToken));
  const slugNorm = normalizeWords(item.pathname.replace(/\.html?$/i, '').replace(/\/\d{4}\/\d{2}\//, ' ').replace(/^\/p\//, ' '));
  const slugStems = new Set(slugNorm.split(' ').filter(Boolean).map(stemToken));
  const semNorm = normalizeWords(item.semester);
  const bodyNorm = normalizeWords(item.searchText);
  const bodyStems = new Set(bodyNorm.split(' ').filter(Boolean).map(stemToken));

  let score = 0;
  let strongMatches = 0;
  let bodyMatches = 0;
  let exactTitle = false;

  // Check utility/test page gating first.
  for (const rule of UTILITY_PATH_TOKENS) {
    if (!rule.re.test(item.pathname)) continue;
    const allowed = rule.allowTokens.some(tok => query.meaningful.includes(stemToken(tok)));
    if (!allowed) return 0;
  }

  if (query.phrase) {
    if (titleNorm === query.phrase) {
      score += (query.wantsNotes || query.wantsLab) ? 95 : 210;
      exactTitle = true;
      strongMatches++;
    } else if (titleNorm.includes(query.phrase) && query.phrase.length >= 3) {
      score += 85;
      strongMatches++;
    }
    if (labelNorms.some(lbl => lbl === query.phrase)) {
      score += 70;
      strongMatches++;
    }
  }

  // Exact semester query support (e.g., "5th semester" or "fifth semester").
  if (query.wantsSemesterOnly && semNorm) {
    const semToken = query.meaningful[0];
    if (semNorm.startsWith(semToken)) {
      const isSemHub = /^(?:first|second|third|fourth|fifth|sixth|seventh|eighth|[1-8](?:st|nd|rd|th))\s+semester$/i.test(titleNorm);
      score += isSemHub ? 220 : titleNorm.includes('semester') ? 45 : 30;
      strongMatches++;
    } else {
      return 0;
    }
  }

  for (const token of query.meaningful) {
    if (token.length < 2) continue;
    let matchedInItem = false;

    if (titleStems.has(token) || (token.length >= 5 && titleNorm.includes(token))) {
      score += 36;
      strongMatches++;
      matchedInItem = true;
    }
    if (labelStems.has(token) || (token.length >= 5 && labelNorms.some(l => l.includes(token)))) {
      score += 24;
      strongMatches++;
      matchedInItem = true;
    }
    if (slugStems.has(token) || (token.length >= 5 && slugNorm.includes(token))) {
      score += 20;
      strongMatches++;
      matchedInItem = true;
    }
    if (!matchedInItem && (bodyStems.has(token) || (token.length >= 5 && bodyNorm.includes(token)))) {
      score += 6;
      bodyMatches++;
    }
  }

  // Abbreviation expansion matches ONLY when all expanded subject words appear together.
  const combinedStems = new Set([...titleStems, ...labelStems, ...slugStems]);
  for (const group of query.aliasGroups || []) {
    if (group.length > 0 && group.every(word => combinedStems.has(word))) {
      score += 95;
      strongMatches++;
    }
  }

  // Require at least one meaningful match in title/labels/slug, or strong multi-token body match.
  if (strongMatches === 0 && bodyMatches < 2) return 0;

  // For specific subject/topic queries, require high coverage when multiple distinct meaningful words exist.
  if (query.meaningful.length >= 2 && strongMatches === 0 && bodyMatches < query.meaningful.length) {
    return 0;
  }

  // Intent boosts when visitor explicitly asks for notes or lab reports.
  if (query.wantsNotes && (titleStems.has('note') || labelStems.has('note') || bodyStems.has('note'))) {
    score += 18;
  }
  if (query.wantsLab && (titleStems.has('lab') || titleStems.has('report') || labelStems.has('lab') || labelStems.has('report'))) {
    score += 18;
  }

  // Slight tie-break preference for direct subject/post items over generic semester hubs.
  if (exactTitle) score += 10;
  if (item.kind === 'post' && (query.wantsNotes || query.wantsLab)) score += 6;
  if (/semester$/i.test(titleNorm) && !query.wantsSemesterOnly) score -= 12;

  return score;
}

function toPublicResult(item) {
  return {
    title: item.title,
    url: item.url,
    excerpt: item.excerpt,
    kind: item.kind,
    semester: item.semester || null,
    labels: item.labels,
    publishedAt: item.publishedAt,
  };
}

function createSiteIndexService({
  client = axios,
  log = logger,
  now = Date.now,
  siteOrigin = DEFAULT_SITE_ORIGIN,
  allowedHosts = DEFAULT_ALLOWED_HOSTS,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  staleTtlMs = DEFAULT_STALE_TTL_MS,
  retryCooldownMs = DEFAULT_RETRY_COOLDOWN_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  maxPagesPerFeed = DEFAULT_MAX_PAGES_PER_FEED,
} = {}) {
  const urlOpts = { canonicalOrigin: siteOrigin, allowedHosts };
  let cache = {
    items: [],
    postCount: 0,
    pageCount: 0,
    lastUpdated: 0,
    retryAfter: 0,
    status: 'not_loaded',
  };
  let refreshPromise = null;

  async function fetchJson(url) {
    const { data } = await client.get(url, {
      timeout: requestTimeoutMs,
      maxRedirects: 0,
      maxContentLength: MAX_FEED_BYTES,
      signal: AbortSignal.timeout(requestTimeoutMs),
      headers: { Accept: 'application/json' },
    });
    return data;
  }

  async function fetchText(url) {
    const { data } = await client.get(url, {
      timeout: requestTimeoutMs,
      maxRedirects: 0,
      maxContentLength: MAX_FEED_BYTES,
      signal: AbortSignal.timeout(requestTimeoutMs),
      responseType: 'text',
      headers: { Accept: 'application/xml, text/xml, */*' },
    });
    return typeof data === 'string' ? data : '';
  }

  async function fetchPaginatedFeed(feedName, kind) {
    const collected = [];
    for (let page = 0; page < maxPagesPerFeed; page++) {
      const startIndex = page * FEED_PAGE_SIZE + 1;
      const url = `${siteOrigin}/feeds/${feedName}/default?alt=json&max-results=${FEED_PAGE_SIZE}&start-index=${startIndex}`;
      const json = await fetchJson(url);
      const { items, totalResults } = parseBloggerFeed(json, kind, urlOpts);
      collected.push(...items);
      if (items.length < FEED_PAGE_SIZE || startIndex + items.length - 1 >= totalResults) {
        break;
      }
    }
    return collected;
  }

  async function fetchSitemapFallback(sitemapPath) {
    const xml = await fetchText(`${siteOrigin}/${sitemapPath}`);
    return parseSitemapXml(xml, urlOpts);
  }

  async function refreshIndex() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        const [postsResult, pagesResult] = await Promise.allSettled([
          fetchPaginatedFeed('posts', 'post'),
          fetchPaginatedFeed('pages', 'page'),
        ]);

        let posts = postsResult.status === 'fulfilled' ? postsResult.value : [];
        let pages = pagesResult.status === 'fulfilled' ? pagesResult.value : [];

        // If a JSON feed failed, fall back to its matching public sitemap XML.
        if (postsResult.status === 'rejected') {
          try {
            posts = await fetchSitemapFallback('sitemap.xml');
          } catch {
            posts = [];
          }
        }
        if (pagesResult.status === 'rejected') {
          try {
            pages = await fetchSitemapFallback('sitemap-pages.xml');
          } catch {
            pages = [];
          }
        }

        const merged = enrichAndDedupe([...posts, ...pages]);
        if (merged.length === 0) {
          throw new Error('EMPTY_SITE_INDEX');
        }

        cache = {
          items: merged,
          postCount: merged.filter(item => item.kind === 'post').length,
          pageCount: merged.filter(item => item.kind === 'page').length,
          lastUpdated: now(),
          retryAfter: 0,
          status: 'ready',
        };
        return true;
      } catch (err) {
        log.warn('Site index refresh failed: ' + (err?.code || err?.message || 'unknown_error'));
        const age = cache.lastUpdated ? now() - cache.lastUpdated : Infinity;
        cache = {
          ...cache,
          retryAfter: now() + retryCooldownMs,
          status: cache.items.length > 0 && age < staleTtlMs ? 'stale' : 'unavailable',
        };
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  async function ensureItems() {
    const current = now();
    const hasItems = cache.items.length > 0;
    const age = cache.lastUpdated ? current - cache.lastUpdated : Infinity;

    if (hasItems && age < cacheTtlMs) {
      return cache.items;
    }

    if (hasItems && age < staleTtlMs) {
      if (current >= cache.retryAfter && !refreshPromise) {
        // Refresh in background without blocking the user's answer.
        refreshIndex().catch(() => {});
      }
      return cache.items;
    }

    if (current < cache.retryAfter) {
      return hasItems && age < staleTtlMs ? cache.items : null;
    }

    const ok = await refreshIndex();
    if (ok) return cache.items;
    return cache.items.length > 0 && now() - cache.lastUpdated < staleTtlMs ? cache.items : null;
  }

  async function search(rawQuery, { maxResults = 5 } = {}) {
    const empty = status => ({ status, coverage: COVERAGE_TYPE, results: [] });
    if (typeof rawQuery !== 'string' || !rawQuery.trim()) return empty('skipped');
    if (GREETING_RE.test(rawQuery.trim())) return empty('skipped');

    const parsed = parseQuery(rawQuery);
    if (!parsed || parsed.meaningful.length === 0) return empty('skipped');

    const items = await ensureItems();
    if (!items || items.length === 0) return empty('unavailable');

    const limit = Math.max(1, Math.min(10, Number(maxResults) || 5));
    const scored = [];
    for (const item of items) {
      const score = scoreItem(item, parsed);
      if (score >= 20) {
        scored.push({ item, score });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const dateA = a.item.publishedAt ? Date.parse(a.item.publishedAt) : 0;
      const dateB = b.item.publishedAt ? Date.parse(b.item.publishedAt) : 0;
      if (dateB !== dateA) return dateB - dateA;
      return a.item.title.length - b.item.title.length;
    });

    const seen = new Set();
    const results = [];
    for (const { item } of scored) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      results.push(toPublicResult(item));
      if (results.length >= limit) break;
    }

    return {
      status: results.length > 0 ? 'matched' : 'no_match',
      coverage: COVERAGE_TYPE,
      results,
    };
  }

  function getIndexStatus() {
    return {
      status: cache.status,
      coverage: COVERAGE_TYPE,
      itemCount: cache.items.length,
      postCount: cache.postCount,
      pageCount: cache.pageCount,
      lastUpdated: cache.lastUpdated ? new Date(cache.lastUpdated).toISOString() : null,
    };
  }

  return { search, refreshIndex, getIndexStatus };
}

const defaultService = createSiteIndexService();

module.exports = {
  ...defaultService,
  createSiteIndexService,
  normalizeSiteUrl,
  extractCleanText,
  parseBloggerFeed,
  parseSitemapXml,
  buildExcerpt,
  COVERAGE_TYPE,
};
