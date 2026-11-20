import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Unit tests of the CSP post-build step (scripts/csp.cjs, task 1.20). The export gate
// checks the built pages in Chromium; these cover the pure pieces.

interface CspModule {
  apiOriginFrom(raw: string | undefined): string;
  inlineScripts(html: string): string[];
  scriptHash(body: string): string;
  buildPolicy(input: { apiOrigin: string; hashes: string[] }): string;
  injectPolicy(html: string, policy: string): string;
  policyForHtml(html: string, apiOrigin: string): string;
  applyCspToDir(outDir: string, apiOrigin: string): { file: string; inlineScripts: number }[];
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const csp: CspModule = require('../../../scripts/csp.cjs');

const API = 'https://sanitarium-api.onrender.com';
const RSC = 'self.__next_f.push([1,"0:\\"$\\"\\n"])';
const PAGE =
  '<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/>' +
  '<script src="/_next/static/chunks/a.js" async=""></script>' +
  '<script id="_R_">(globalThis.TURBOPACK=[]).push(1)</script>' +
  '</head><body><div>x</div>' +
  `<script>(self.__next_f=self.__next_f||[]).push([0])</script><script>${RSC}</script>` +
  '</body></html>';

const expectedHash = (text: string) =>
  `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

describe('CSP post-build step', () => {
  it('finds only inline scripts, in order, and hashes their exact text', () => {
    const bodies = csp.inlineScripts(PAGE);
    expect(bodies).toEqual([
      '(globalThis.TURBOPACK=[]).push(1)',
      '(self.__next_f=self.__next_f||[]).push([0])',
      RSC,
    ]);
    expect(csp.scriptHash(RSC)).toBe(expectedHash(RSC));
    // The browser hashes the text after CR LF became LF.
    expect(csp.scriptHash('a\r\nb')).toBe(expectedHash('a\nb'));
  });

  it('builds the specified policy with script hashes and the API origin', () => {
    const policy = csp.policyForHtml(PAGE, API);
    const directives = policy.split('; ');
    expect(directives).toEqual([
      "default-src 'self'",
      expect.stringMatching(/^script-src 'self'( 'sha256-[A-Za-z0-9+/]+=*'){3}$/),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      `connect-src 'self' ${API}`,
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ]);
    expect(policy).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline|frame-ancestors/);
    for (const body of csp.inlineScripts(PAGE)) expect(policy).toContain(expectedHash(body));
  });

  it('writes one meta tag after <meta charset>, before every script, and replaces an old one', () => {
    const once = csp.injectPolicy(PAGE, "default-src 'self'");
    const twice = csp.injectPolicy(once, "default-src 'none'");
    const metas = twice.match(/http-equiv="Content-Security-Policy"/g) ?? [];
    expect(metas).toHaveLength(1);
    expect(twice).toContain(
      '<meta charSet="utf-8"/><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"/>',
    );
    expect(twice.indexOf('Content-Security-Policy')).toBeLessThan(twice.indexOf('<script'));
    expect(() => csp.injectPolicy('<p>no head</p>', 'x')).toThrow(/no <head>/);
  });

  it('accepts only an https origin (http for loopback) without a trailing slash', () => {
    expect(csp.apiOriginFrom(API)).toBe(API);
    expect(csp.apiOriginFrom('http://localhost:4000')).toBe('http://localhost:4000');
    for (const bad of [
      undefined,
      '',
      `${API}/`,
      `${API}/api`,
      'http://sanitarium-api.onrender.com',
      'not a url',
      `${API}'; script-src *`,
    ]) {
      expect(() => csp.apiOriginFrom(bad)).toThrow();
    }
  });

  it('rewrites every HTML file under out/ and leaves other files alone', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'csp-'));
    mkdirSync(path.join(dir, 'help'));
    writeFileSync(path.join(dir, 'index.html'), PAGE);
    writeFileSync(path.join(dir, 'help', 'index.html'), PAGE);
    writeFileSync(path.join(dir, 'index.txt'), RSC);
    const written = csp.applyCspToDir(dir, API);
    expect(written.map((w) => w.inlineScripts)).toEqual([3, 3]);
    for (const rel of ['index.html', path.join('help', 'index.html')]) {
      const html = readFileSync(path.join(dir, rel), 'utf8');
      expect(html).toContain(`connect-src 'self' ${API}`);
    }
    expect(readFileSync(path.join(dir, 'index.txt'), 'utf8')).toBe(RSC);
  });
});
