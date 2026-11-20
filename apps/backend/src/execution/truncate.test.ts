import { truncateUtf8 } from './truncate';

describe('truncateUtf8', () => {
  it('keeps text within the limit unchanged and unflagged', () => {
    expect(truncateUtf8('abc', 3)).toEqual({ text: 'abc', truncated: false });
    expect(truncateUtf8('', 0)).toEqual({ text: '', truncated: false });
  });

  it('cuts ASCII at the byte limit and flags it', () => {
    expect(truncateUtf8('x'.repeat(8200), 8192)).toEqual({
      text: 'x'.repeat(8192),
      truncated: true,
    });
  });

  it('never splits a multi-byte code point', () => {
    // 'é' is 2 bytes, '😀' is 4 bytes (a surrogate pair).
    expect(truncateUtf8('aé', 2)).toEqual({ text: 'a', truncated: true });
    expect(truncateUtf8('a😀b', 4)).toEqual({ text: 'a', truncated: true });
    expect(truncateUtf8('a😀b', 5)).toEqual({ text: 'a😀', truncated: true });
    const cut = truncateUtf8('€'.repeat(2000), 4096).text; // 3 bytes each
    expect(Buffer.byteLength(cut, 'utf8')).toBe(4095);
  });
});
