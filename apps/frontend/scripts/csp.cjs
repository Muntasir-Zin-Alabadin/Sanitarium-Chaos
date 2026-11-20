// Content-Security-Policy for the static export (task 1.20, gate V-8, steering security.md).
//
// Next.js App Router static pages carry inline <script> tags (the RSC payload
// `self.__next_f.push(...)` and the Turbopack chunk list). A policy without 'unsafe-inline'
// blocks them unless each one is allowed by its SHA-256 hash. After `next build` this
// module hashes every inline script of every out/**/*.html file and writes the policy into
// a <meta http-equiv="Content-Security-Policy"> tag at the top of <head>, so the page works
// on any static host. A meta policy cannot set frame-ancestors; render.yaml sends that as a
// response header.
//
// CommonJS so `node scripts/apply-csp.cjs`, the export gate (.mjs) and Jest can all load it.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const META_PATTERN = /<meta http-equiv="Content-Security-Policy" content="[^"]*"\s*\/?>/gi;
const SCRIPT_PATTERN = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The API origin from NEXT_PUBLIC_API_BASE_URL: an https origin with no path, query or
 * trailing slash (http only for a loopback host). Throws otherwise.
 */
function apiOriginFrom(raw) {
  if (typeof raw !== 'string' || raw === '') {
    throw new Error('NEXT_PUBLIC_API_BASE_URL is required to build the CSP connect-src');
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('NEXT_PUBLIC_API_BASE_URL is not a URL');
  }
  const httpsOk = url.protocol === 'https:';
  const httpOk = url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if ((!httpsOk && !httpOk) || url.origin !== raw) {
    throw new Error('NEXT_PUBLIC_API_BASE_URL must be an https origin with no trailing slash');
  }
  return url.origin;
}

/** Bodies of the inline scripts (no src attribute), in document order, as written. */
function inlineScripts(html) {
  const bodies = [];
  for (const match of html.matchAll(SCRIPT_PATTERN)) {
    const attributes = match[1];
    if (/\bsrc\s*=/i.test(attributes)) continue;
    bodies.push(match[2]);
  }
  return bodies;
}

/** CSP source expression for one script body: 'sha256-<base64 of the UTF-8 bytes>'. */
function scriptHash(body) {
  // The HTML parser turns CR LF and lone CR into LF before the browser hashes the text.
  const text = body.replace(/\r\n?/g, '\n');
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

/** The page policy (meta). Directive order is fixed so the output is stable. */
function buildPolicy({ apiOrigin, hashes }) {
  const unique = [...new Set(hashes)].sort();
  return [
    "default-src 'self'",
    ["script-src 'self'", ...unique].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    `connect-src 'self' ${apiOrigin}`,
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

function escapeAttribute(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

/**
 * Returns the HTML with exactly one CSP meta tag, placed right after <meta charset> (or at
 * the start of <head>), so it comes before every script. An existing CSP meta is replaced.
 */
function injectPolicy(html, policy) {
  const tag = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(policy)}"/>`;
  const clean = html.replace(META_PATTERN, '');
  const charset = /<meta charset="[^"]*"\s*\/?>/i.exec(clean);
  const head = /<head\b[^>]*>/i.exec(clean);
  const anchor = charset ?? head;
  if (anchor === null) throw new Error('HTML file has no <head>');
  const at = anchor.index + anchor[0].length;
  const firstScript = clean.search(/<script\b/i);
  if (firstScript !== -1 && firstScript < at) {
    throw new Error('a <script> appears before the CSP meta position');
  }
  return `${clean.slice(0, at)}${tag}${clean.slice(at)}`;
}

/** Policy for one HTML document: its own inline script hashes plus the API origin. */
function policyForHtml(html, apiOrigin) {
  return buildPolicy({ apiOrigin, hashes: inlineScripts(html).map(scriptHash) });
}

function htmlFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...htmlFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.html')) files.push(full);
  }
  return files;
}

/** Writes the CSP meta into every out/**\/*.html. Returns [{ file, inlineScripts }]. */
function applyCspToDir(outDir, apiOrigin) {
  const files = htmlFiles(outDir);
  if (files.length === 0) throw new Error(`no HTML files under ${outDir}`);
  return files.map((file) => {
    const html = fs.readFileSync(file, 'utf8');
    const policy = policyForHtml(html, apiOrigin);
    fs.writeFileSync(file, injectPolicy(html, policy));
    return { file, inlineScripts: inlineScripts(html).length };
  });
}

module.exports = {
  apiOriginFrom,
  applyCspToDir,
  buildPolicy,
  htmlFiles,
  injectPolicy,
  inlineScripts,
  policyForHtml,
  scriptHash,
};
