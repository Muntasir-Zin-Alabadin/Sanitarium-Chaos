// UTF-8 byte truncation for stored response bodies and stack traces (Req 7.5; design 11:
// body 8 KB, stack 4 KB). The cut never splits a code point.
import { utf8ByteLength } from '@sanitarium/contracts';

export interface Truncated {
  readonly text: string;
  readonly truncated: boolean;
}

/** The longest prefix of `text` whose UTF-8 size is at most `maxBytes`. */
export function truncateUtf8(text: string, maxBytes: number): Truncated {
  if (utf8ByteLength(text) <= maxBytes) return { text, truncated: false };
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    const size = codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (bytes + size > maxBytes) break;
    bytes += size;
    end += char.length;
  }
  return { text: text.slice(0, end), truncated: true };
}
