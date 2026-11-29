import path from 'node:path';
import multer from 'multer';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt']);
const ALLOWED_MIME_PREFIXES = ['image/', 'application/pdf', 'text/plain'];

/**
 * Sets defensive HTTP security headers on every response.
 */
export function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none';"
  );
  next();
}

/**
 * Creates a bounded in-memory sliding-window rate limiter middleware.
 */
export function createRateLimiter({ windowMs = 60_000, max = 30, message = 'Too many requests. Please try again shortly.' } = {}) {
  const hits = new Map();

  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) hits.delete(key);
      else hits.set(key, recent);
    }
  }, Math.max(windowMs, 30_000));
  timer.unref?.();

  return (req, res, next) => {
    if (process.env.VERIOFFER_DISABLE_RATE_LIMIT === '1') return next();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(key) || []).filter((t) => t > cutoff);

    if (recent.length >= max) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: message });
    }

    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

/**
 * Configures Multer memory storage with strict extension & MIME allowlisting.
 */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    const extOk = ALLOWED_EXTENSIONS.has(ext);
    const mimeOk = ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)) || mime === 'application/octet-stream';
    if (!extOk || !mimeOk) {
      return cb(new Error('Unsupported file type. Allowed formats: PDF, PNG, JPG, WEBP, or TXT.'));
    }
    cb(null, true);
  },
});

/**
 * Resolves a vault filename and enforces containment within VAULT_PATH.
 */
export function safeVaultPath(vaultRoot, storedFilename) {
  const base = path.basename(String(storedFilename || ''));
  const resolvedRoot = path.resolve(vaultRoot);
  const target = path.resolve(resolvedRoot, base);
  if (!target.startsWith(resolvedRoot + path.sep)) {
    throw new Error('Invalid vault file reference.');
  }
  return target;
}

/**
 * Sanitizes a download filename to prevent header injection in Content-Disposition.
 */
export function sanitizeFilename(filename, fallback = 'document.txt') {
  const clean = String(filename || fallback)
    .replace(/[\r\n"\\/]/g, '_')
    .replace(/[^\x20-\x7E]/g, '_')
    .trim();
  return clean || fallback;
}

/**
 * Parses bounded pagination parameters (?limit=25&offset=0).
 */
export function parsePagination(query, defaultLimit = 100, maxLimit = 200) {
  const rawLimit = Number(query?.limit);
  const rawOffset = Number(query?.offset);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), maxLimit) : defaultLimit;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
  return { limit, offset };
}

/**
 * Centralized Express error handler.
 */
export function errorHandler(err, _req, res, _next) {
  if (!err) return res.status(500).json({ error: 'Unexpected server error.' });
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds the 5 MB limit.' : err.message,
    });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON request body.' });
  }
  const status = err.status || (String(err.message).includes('Unsupported file type') ? 400 : 500);
  res.status(status).json({ error: err.message || 'Internal server error.' });
}
