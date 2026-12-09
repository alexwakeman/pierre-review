// The request handler for ensemble.ac.
//
//   /                  the prerendered landing (apps/landing/dist)
//   /demo, /demo/...   302 to / (the static demo is gone; old links land on the home page)
//   /getting-started   301 to the docs' Install and run page (the page was folded into the
//                      docs), with its old aliases /for-developers and /features
//   /teams             301 to /ensemble-review; /how-we-measure 301 to its section of
//                      /bots (MOVED). ⚠ /reporting is a page again and /everything-else is
//                      served as a copy of it, never redirected (see MOVED)
//   /api/health        liveness, for Railway's health check
//   /api/contact/...   the contact form (contact.ts)
//   /api/licence/activate  a Polar licence key in, a signed Ensemble licence key out (licence.ts)
//
// Plain node:http, no framework: the whole surface is three routes and one folder.
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import {
  TicketSigner,
  buildContactMessage,
  normalizeContactWebhookUrl,
  postContactToSlack,
  validateContactBody,
} from './contact.js';
import { FixedWindowLimiter, clientIp } from './rate-limit.js';
import { activateWithPolar, type PolarConfig } from './licence.js';
import type { KeyObject } from 'node:crypto';
import { applySecurity, isCrossSiteWrite } from './security.js';
import { cachePolicyFor, fileAt, safeJoin, sendFile } from './static.js';

/**
 * Retired landing pages whose content now lives elsewhere: path → where it lives now.
 * A 301: these pages are gone for good. Mirrors MOVED in apps/landing src/App.tsx.
 *
 * ⚠ NEVER ADD '/everything-else' OR '/reporting' HERE. From 2026-11 to 2026-12 /reporting
 * 301'd to /everything-else#reporting, and a browser keeps a 301 for good. /reporting is a
 * page again, and the landing build writes /everything-else as a COPY of it (prerender.mjs
 * ALIASES), so a browser that still follows the old redirect lands on the right words. A
 * redirect from /everything-else back to /reporting would loop for every such browser.
 */
export const MOVED: Readonly<Record<string, string>> = {
  '/teams': '/ensemble-review',
  '/how-we-measure': '/bots#how-we-measure',
  '/getting-started': '/docs/getting-started/install-and-run',
  '/for-developers': '/docs/getting-started/install-and-run',
  '/features': '/docs/getting-started/install-and-run',
};

export interface Logger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface SiteOptions {
  /** The built landing site (dist of apps/landing). */
  landingDir: string;
  /** CONTACT_SLACK_WEBHOOK_URL. Empty ⇒ the form reports itself unavailable. */
  contactWebhookUrl: string;
  /** CONTACT_TICKET_SECRET. Null ⇒ a per-process random key. */
  ticketSecret: string | null;
  /** SITE_URL, e.g. https://ensemble.ac. Enables the www → apex redirect. */
  canonicalOrigin: string | null;
  /** REDIRECT_HOSTS: other hosts 301'd to canonicalOrigin (the old domain). */
  redirectHosts?: readonly string[];
  /** HSTS_MAX_AGE seconds; 0 disables. */
  hstsMaxAge: number;
  /** TRUST_PROXY_HOPS: proxies in front of us that append to X-Forwarded-For. */
  trustProxyHops: number;
  logger: Logger;
  /**
   * Licence activation. Null (either half missing) ⇒ /api/licence/activate answers 503: the
   * signing key (LICENCE_SIGNING_KEY) and Polar (POLAR_ACCESS_TOKEN, POLAR_ORGANIZATION_ID,
   * POLAR_BENEFIT_SEATS) are both needed.
   */
  licence?: { signer: { key: KeyObject; kid: string }; polar: PolarConfig } | null;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** Contact submissions per IP per hour. Only POST /api/contact counts against it. */
export const CONTACT_LIMIT = 5;
/**
 * Ticket mints per IP per hour. Looser than CONTACT_LIMIT: a ticket is fetched on every
 * page load of /contact and costs nothing, and sending still needs the POST, which is
 * the tight bucket. Sharing one bucket meant five reloads locked the form for an hour.
 */
export const TICKET_LIMIT = 60;
/** Licence activations per IP per hour: a buyer needs one; a few retries are normal. */
export const ACTIVATE_LIMIT = 10;
const HOUR = 60 * 60 * 1000;
/** A contact message is at most a few kB; anything larger is not one. */
const MAX_BODY_BYTES = 16 * 1024;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const out = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(out));
  res.end(out);
}

function sendText(res: ServerResponse, status: number, text: string, type = 'text/plain; charset=utf-8'): void {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', Buffer.byteLength(text));
  res.end(text);
}

/** Read a request body up to `limit` bytes; null when it is larger. */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume();
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      if (over) return;
      size += c.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createSiteHandler(opts: SiteOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const now = opts.now ?? Date.now;
  const signer = new TicketSigner(opts.ticketSecret);
  const contactConfigured = normalizeContactWebhookUrl(opts.contactWebhookUrl) != null;
  const contactLimiter = new FixedWindowLimiter(CONTACT_LIMIT, HOUR);
  const ticketLimiter = new FixedWindowLimiter(TICKET_LIMIT, HOUR);
  const activateLimiter = new FixedWindowLimiter(ACTIVATE_LIMIT, HOUR);
  const log = opts.logger;

  function limited(req: IncomingMessage, res: ServerResponse, limiter: FixedWindowLimiter): boolean {
    const ip = clientIp(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxyHops);
    const retryAfter = limiter.consume(ip, now());
    if (retryAfter == null) return false;
    res.setHeader('Retry-After', String(retryAfter));
    sendJson(res, 429, {
      error: 'Too Many Requests',
      message: 'That is a few messages in a short time. Try again in a little while.',
    });
    return true;
  }

  async function handleContact(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (isCrossSiteWrite(req)) {
      log.warn({ origin: req.headers.origin }, 'contact form: cross-site request blocked');
      sendJson(res, 403, { error: 'Forbidden', message: 'Cross-origin request blocked.' });
      return;
    }
    if (limited(req, res, contactLimiter)) return;
    if (!contactConfigured) {
      sendJson(res, 503, {
        error: 'contact_unavailable',
        message: 'The contact form is not available right now.',
      });
      return;
    }
    const type = String(req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') {
      sendJson(res, 415, { error: 'Unsupported Media Type', message: 'Send the form as JSON.' });
      return;
    }
    const raw = await readBody(req, MAX_BODY_BYTES);
    if (raw == null) {
      sendJson(res, 413, { error: 'Payload Too Large', message: 'That message is too long to send.' });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf-8'));
    } catch {
      sendJson(res, 400, {
        error: 'Bad Request',
        message: 'That form did not arrive in one piece. Reload the page and try again.',
      });
      return;
    }
    const checked = validateContactBody(parsed);
    if (!checked.ok) {
      sendJson(res, 400, { error: 'Bad Request', message: checked.message });
      return;
    }
    const body = checked.body;
    const ip = clientIp(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxyHops);

    // Layer 1, the honeypot. Answered with the SUCCESS shape on purpose: a bot told it
    // failed learns which field to leave alone next time. A person never reaches this.
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      log.info({ ip }, 'contact form: honeypot filled, dropped');
      sendJson(res, 200, { ok: true });
      return;
    }

    // Layer 2, the signed fill time.
    const verdict = signer.verify(body.ticket, now());
    if (verdict !== 'ok') {
      log.warn({ ip, verdict }, 'contact form: ticket rejected');
      sendJson(res, 400, {
        error: verdict === 'expired' ? 'ticket_expired' : 'ticket_invalid',
        message:
          verdict === 'expired'
            ? 'This form has been open for a while. Reload the page and send it again.'
            : 'We could not verify that form. Reload the page and try again.',
      });
      return;
    }

    try {
      await postContactToSlack(
        opts.contactWebhookUrl,
        buildContactMessage({
          name: body.name.trim(),
          email: body.email.trim(),
          topic: body.topic ?? 'other',
          message: body.message.trim(),
        }),
        opts.fetchImpl,
      );
    } catch (err) {
      // The submitter's words only exist in this request, so a failure here loses
      // them. Log enough to reconstruct the message by hand, and tell the visitor
      // plainly that it did not send.
      log.error(
        {
          err: err instanceof Error ? err.message : String(err),
          from: body.name,
          email: body.email,
          topic: body.topic,
          message: body.message,
        },
        'contact form: delivery FAILED — the message is in this log line and nowhere else',
      );
      sendJson(res, 502, {
        error: 'delivery_failed',
        message: 'That did not send. Please try again in a minute.',
      });
      return;
    }

    log.info({ topic: body.topic ?? 'other' }, 'contact form: delivered');
    sendJson(res, 200, { ok: true });
  }

  async function handleActivate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (isCrossSiteWrite(req)) {
      sendJson(res, 403, { error: 'Forbidden', message: 'Cross-origin request blocked.' });
      return;
    }
    if (limited(req, res, activateLimiter)) return;
    if (!opts.licence) {
      sendJson(res, 503, { error: 'licence_unavailable', message: 'Licence activation is not available yet. Use the contact form.' });
      return;
    }
    const type = String(req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') {
      sendJson(res, 415, { error: 'Unsupported Media Type', message: 'Send the form as JSON.' });
      return;
    }
    const raw = await readBody(req, 4 * 1024);
    let body: { polarKey?: unknown; organisation?: unknown } = {};
    try {
      body = raw == null ? {} : (JSON.parse(raw.toString('utf-8')) as typeof body);
    } catch {
      body = {};
    }
    const polarKey = typeof body.polarKey === 'string' ? body.polarKey.trim() : '';
    const organisation = typeof body.organisation === 'string' ? body.organisation.trim() : '';
    if (polarKey === '' || polarKey.length > 200 || organisation === '' || organisation.length > 120) {
      sendJson(res, 400, { error: 'Bad Request', message: 'Enter the licence key from Polar and your organisation’s name.' });
      return;
    }
    const result = await activateWithPolar({
      polarKey,
      organisation,
      polar: opts.licence.polar,
      signer: opts.licence.signer,
      nowMs: now(),
      fetchImpl: opts.fetchImpl,
    });
    if (!result.ok) {
      log.warn({ error: result.error }, 'licence activation refused');
      sendJson(res, result.status, { error: result.error, message: result.message });
      return;
    }
    log.info({ seats: result.seats, expires: result.expires }, 'licence activated');
    sendJson(res, 200, { key: result.key, organisation: result.org, seats: result.seats, expires: result.expires });
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? 'GET';
    if (path === '/api/health') {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
      sendJson(res, 200, { ok: true });
      return;
    }
    if (path === '/api/contact/ticket') {
      if (method !== 'GET') return methodNotAllowed(res, 'GET');
      if (limited(req, res, ticketLimiter)) return;
      // With no webhook configured it 503s here, so the page can say so BEFORE someone
      // writes two hundred words into a form with nowhere to send them.
      if (!contactConfigured) {
        sendJson(res, 503, { error: 'contact_unavailable' });
        return;
      }
      sendJson(res, 200, { ticket: signer.issue(now()) });
      return;
    }
    if (path === '/api/contact') {
      if (method !== 'POST') return methodNotAllowed(res, 'POST');
      await handleContact(req, res);
      return;
    }
    if (path === '/api/licence/activate') {
      if (method !== 'POST') return methodNotAllowed(res, 'POST');
      await handleActivate(req, res);
      return;
    }
    sendJson(res, 404, { error: 'Not Found' });
  }

  function methodNotAllowed(res: ServerResponse, allow: string): void {
    res.setHeader('Allow', allow);
    sendJson(res, 405, { error: 'Method Not Allowed' });
  }

  async function serveLanding(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const root = opts.landingDir;
    // A route is a folder with an index.html (prerender.mjs writes them that way); a
    // file is itself. Trailing slashes resolve to the same page.
    const direct = safeJoin(root, path);
    const candidates = [direct, direct && join(direct, 'index.html')];
    for (const file of candidates) {
      const st = fileAt(file ?? null);
      if (file && st) {
        await sendFile(req, res, file, st, { cache: cachePolicyFor(path, file) });
        return;
      }
    }
    const notFound = join(root, '404.html');
    const st = fileAt(notFound);
    if (st) {
      await sendFile(req, res, notFound, st, { status: 404, cache: 'html' });
      return;
    }
    sendText(res, 404, 'Not found');
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? '/';
    const path = url.split('?')[0] ?? '/';
    if (applySecurity(req, res, path, { canonicalOrigin: opts.canonicalOrigin, redirectHosts: opts.redirectHosts, hstsMaxAge: opts.hstsMaxAge })) {
      return;
    }

    if (path === '/api' || path.startsWith('/api/')) {
      await handleApi(req, res, path);
      return;
    }

    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      methodNotAllowed(res, 'GET, HEAD');
      return;
    }

    if (path === '/demo' || path.startsWith('/demo/')) {
      // The static demo was removed. A 302, not a 301: browsers cache a 301 forever, and
      // the path may be used again.
      res.statusCode = 302;
      res.setHeader('Location', '/');
      res.end();
      return;
    }
    // An own-property lookup only: a path such as /constructor must not match Object.prototype.
    const trimmed = path.length > 1 ? path.replace(/\/+$/, '') : path;
    const moved = Object.hasOwn(MOVED, trimmed) ? MOVED[trimmed] : undefined;
    if (moved) {
      // Keep the query string (campaign tags); the fragment never reaches the server.
      const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
      res.statusCode = 301;
      // A target with a fragment (#reporting) takes the query BEFORE the fragment.
      const hash = moved.indexOf('#');
      const location = hash < 0 ? `${moved}${query}` : `${moved.slice(0, hash)}${query}${moved.slice(hash)}`;
      res.setHeader('Location', location);
      res.end();
      return;
    }
    await serveLanding(req, res, path);
  }

  return (req, res) => {
    handle(req, res).catch((err: unknown) => {
      log.error({ err: err instanceof Error ? err.message : String(err), url: req.url }, 'request failed');
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal Server Error' });
      else res.destroy();
    });
  };
}

/** Whether a directory looks like a built site (has an index.html). */
export function hasIndex(dir: string): boolean {
  return existsSync(join(dir, 'index.html'));
}
