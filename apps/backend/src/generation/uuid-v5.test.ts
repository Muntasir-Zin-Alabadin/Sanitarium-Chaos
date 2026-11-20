import { uuidV5 } from './uuid-v5';

// RFC 4122 predefined namespaces (Appendix C).
const NAMESPACE_DNS = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const NAMESPACE_URL = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

describe('uuidV5', () => {
  it('matches published version 5 vectors', () => {
    // Python documentation: uuid.uuid5(uuid.NAMESPACE_DNS, 'python.org').
    expect(uuidV5('python.org', NAMESPACE_DNS)).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
    // Widely published vector for the DNS namespace.
    expect(uuidV5('www.example.com', NAMESPACE_DNS)).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
  });

  it('sets version 5 and the RFC 4122 variant, and depends on the namespace', () => {
    const id = uuidV5('a', NAMESPACE_URL);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id).not.toBe(uuidV5('a', NAMESPACE_DNS));
    expect(uuidV5('a', NAMESPACE_URL)).toBe(id);
  });

  it('rejects a namespace that is not a UUID', () => {
    expect(() => uuidV5('a', 'not-a-uuid')).toThrow('namespace must be a UUID');
  });
});
