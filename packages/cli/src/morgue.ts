// The morgue: crashing payloads saved to `.sanitarium-morgue.json` so they can
// be replayed later with `--replay-crash`. File IO sits behind a tiny injectable
// interface so the examine flow stays testable without touching the disk.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { validateUrl } from './args.js';

export const MORGUE_FILE = '.sanitarium-morgue.json';

/** The morgue file is untrusted input: cap its size and entry count on read. */
export const MAX_MORGUE_BYTES = 1_000_000;
export const MAX_MORGUE_ENTRIES = 200;
const ALLOWED_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/** One saved crashing payload. Headers are never saved (they may carry credentials). */
export interface MorgueEntry {
  readonly category: string;
  readonly method: string;
  readonly url: string;
  readonly body: Record<string, unknown>;
  readonly status: number;
  readonly savedAt: string;
}

/** Minimal file access. `readText` returns null when the file does not exist. */
export interface MorgueFs {
  readText(path: string): string | null;
  writeText(path: string, text: string): void;
}

/** Where the morgue lives: a directory plus the file access to use. */
export interface MorgueStore {
  readonly fs: MorgueFs;
  readonly dir: string;
  /** Full path override (e.g. `replay --morgue <path>`). Default: `<dir>/.sanitarium-morgue.json`. */
  readonly file?: string;
}

function morguePath(store: MorgueStore): string {
  return store.file ?? join(store.dir, MORGUE_FILE);
}

/** The Node file system implementation used by the bin. */
export const nodeMorgueFs: MorgueFs = {
  readText(path) {
    try {
      return readFileSync(path, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  },
  writeText(path, text) {
    writeFileSync(path, text, 'utf8');
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Keep only well-formed entries; the file is user-editable and so untrusted. */
function toEntry(value: unknown): MorgueEntry | null {
  if (!isRecord(value)) return null;
  const pick = (key: string): unknown => (Object.hasOwn(value, key) ? value[key] : undefined);
  const category = pick('category');
  const method = pick('method');
  const url = pick('url');
  const body = pick('body');
  const status = pick('status');
  const savedAt = pick('savedAt');
  if (
    typeof category !== 'string' ||
    typeof method !== 'string' ||
    typeof url !== 'string' ||
    !isRecord(body) ||
    typeof status !== 'number' ||
    typeof savedAt !== 'string'
  ) {
    return null;
  }
  if (!ALLOWED_METHODS.has(method)) return null;
  try {
    validateUrl(url);
  } catch {
    return null;
  }
  return { category, method, url, body, status, savedAt };
}

/** Read the morgue. A missing or unparsable file is an empty morgue. */
export function readMorgue(store: MorgueStore): MorgueEntry[] {
  const text = store.fs.readText(morguePath(store));
  if (text === null || Buffer.byteLength(text, 'utf8') > MAX_MORGUE_BYTES) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .slice(0, MAX_MORGUE_ENTRIES)
    .map(toEntry)
    .filter((e): e is MorgueEntry => e !== null);
}

/** Write the morgue as a pretty-printed JSON array. */
export function writeMorgue(store: MorgueStore, entries: readonly MorgueEntry[]): void {
  store.fs.writeText(morguePath(store), `${JSON.stringify(entries, null, 2)}\n`);
}

/** Merge new entries into the existing ones, deduped by category + url (newest wins). */
export function mergeMorgue(
  existing: readonly MorgueEntry[],
  incoming: readonly MorgueEntry[],
): MorgueEntry[] {
  const byKey = new Map<string, MorgueEntry>();
  for (const entry of [...existing, ...incoming]) {
    byKey.set(`${entry.category}\u0000${entry.url}`, entry);
  }
  return [...byKey.values()];
}
