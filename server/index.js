'use strict';

/*
 * Yomu web server
 *
 * - Serves the single-page frontend from /public
 * - Proxies a small, explicit part of the Suwayomi API:
 *     POST /api/graphql     (all data operations)
 *     GET  /api/v1/...      (images: covers, pages, extension icons)
 *   Suwayomi itself never needs to be reachable from outside.
 * - Optional password protection (APP_PASSWORD) with an HttpOnly session cookie.
 */

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const express = require('express');

const PORT = Number(process.env.PORT) || 8080;
const SUWAYOMI_URL = new URL(process.env.SUWAYOMI_URL || 'http://localhost:4567');
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const SESSION_DAYS = Number(process.env.SESSION_DAYS) || 30;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
// Optional credentials if Suwayomi itself has basic auth enabled
const SUWAYOMI_USER = process.env.SUWAYOMI_USER || '';
const SUWAYOMI_PASS = process.env.SUWAYOMI_PASS || '';

const COOKIE_NAME = 'yomu_session';
const upstreamAgent = SUWAYOMI_URL.protocol === 'https:' ? https : http;
const upstreamAuth = SUWAYOMI_USER
  ? 'Basic ' + Buffer.from(`${SUWAYOMI_USER}:${SUWAYOMI_PASS}`).toString('base64')
  : null;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

function sign(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('base64url');
}

function createSessionToken() {
  const expires = Date.now() + SESSION_DAYS * 864e5;
  const payload = `${expires}.${crypto.randomBytes(12).toString('base64url')}`;
  return `${payload}.${sign(payload)}`;
}

function isValidSession(token) {
  if (!token) return false;
  const idx = token.lastIndexOf('.');
  if (idx < 0) return false;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = sign(payload);
  if (sig.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  const expires = Number(payload.split('.')[0]);
  return Number.isFinite(expires) && expires > Date.now();
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function isAuthed(req) {
  return !APP_PASSWORD || isValidSession(readCookie(req, COOKIE_NAME));
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Very small brute-force protection: max 10 failed attempts per IP per 15 minutes.
const failedLogins = new Map();
function tooManyAttempts(ip) {
  const entry = failedLogins.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.first > 15 * 60e3) {
    failedLogins.delete(ip);
    return false;
  }
  return entry.count >= 10;
}
function recordFailure(ip) {
  const entry = failedLogins.get(ip);
  if (!entry || Date.now() - entry.first > 15 * 60e3) failedLogins.set(ip, { first: Date.now(), count: 1 });
  else entry.count += 1;
}

app.get('/auth/status', (req, res) => {
  res.json({ required: Boolean(APP_PASSWORD), authenticated: isAuthed(req) });
});

app.post('/auth/login', express.json({ limit: '4kb' }), (req, res) => {
  if (!APP_PASSWORD) return res.json({ ok: true });
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (tooManyAttempts(ip)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';
  if (!safeEqual(password, APP_PASSWORD)) {
    recordFailure(ip);
    return res.status(401).json({ error: 'Wrong password.' });
  }
  failedLogins.delete(ip);
  const cookie = [
    `${COOKIE_NAME}=${encodeURIComponent(createSessionToken())}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 86400}`,
  ];
  if (COOKIE_SECURE) cookie.push('Secure');
  res.setHeader('Set-Cookie', cookie.join('; '));
  res.json({ ok: true });
});

app.post('/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Suwayomi proxy                                                      */
/* ------------------------------------------------------------------ */

function requireAuth(req, res, next) {
  if (isAuthed(req)) return next();
  res.status(401).json({ error: 'unauthorized' });
}

function proxy(req, res, upstreamPath) {
  const headers = {
    accept: req.headers.accept || '*/*',
    'user-agent': 'Yomu',
  };
  if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
  if (req.headers['content-length']) headers['content-length'] = req.headers['content-length'];
  if (req.headers['if-none-match']) headers['if-none-match'] = req.headers['if-none-match'];
  if (req.headers['if-modified-since']) headers['if-modified-since'] = req.headers['if-modified-since'];
  if (upstreamAuth) headers.authorization = upstreamAuth;

  const upstreamReq = upstreamAgent.request(
    {
      protocol: SUWAYOMI_URL.protocol,
      hostname: SUWAYOMI_URL.hostname,
      port: SUWAYOMI_URL.port,
      method: req.method,
      path: upstreamPath,
      headers,
      timeout: 120e3,
    },
    (upstreamRes) => {
      const passHeaders = ['content-type', 'content-length', 'etag', 'last-modified', 'cache-control'];
      const out = {};
      for (const h of passHeaders) if (upstreamRes.headers[h]) out[h] = upstreamRes.headers[h];
      // Images are immutable per URL in practice; let the browser cache them.
      if (req.method === 'GET' && !out['cache-control'] && /^image\//.test(out['content-type'] || '')) {
        out['cache-control'] = 'private, max-age=86400';
      }
      res.writeHead(upstreamRes.statusCode || 502, out);
      upstreamRes.pipe(res);
    },
  );

  upstreamReq.on('timeout', () => upstreamReq.destroy(new Error('Upstream timeout')));
  upstreamReq.on('error', (err) => {
    if (res.headersSent) return res.destroy();
    res.status(502).json({ error: 'Suwayomi server is not reachable', detail: err.message });
  });
  req.on('aborted', () => upstreamReq.destroy());

  if (req.method === 'POST') req.pipe(upstreamReq);
  else upstreamReq.end();
}

app.post('/api/graphql', requireAuth, (req, res) => proxy(req, res, '/api/graphql'));

// Only read-only GETs below /api/v1 (thumbnails, chapter pages, extension icons).
app.get('/api/v1/*', requireAuth, (req, res) => {
  const original = req.originalUrl;
  if (original.includes('..') || /%2e/i.test(original)) return res.status(400).end();
  proxy(req, res, original);
});

app.all('/api/*', (req, res) => res.status(404).json({ error: 'not found' }));

/* ------------------------------------------------------------------ */
/* Frontend                                                            */
/* ------------------------------------------------------------------ */

const publicDir = path.join(__dirname, '..', 'public');
app.use(
  express.static(publicDir, {
    index: false,
    setHeaders(res, filePath) {
      if (/\.(woff2|svg|png)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
      else res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);

// SPA fallback (hash routing is used, but keep deep links working)
app.get('*', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Yomu listening on http://0.0.0.0:${PORT}`);
  console.log(`Suwayomi upstream: ${SUWAYOMI_URL.origin}`);
  console.log(`Password protection: ${APP_PASSWORD ? 'enabled' : 'disabled'}`);
});
