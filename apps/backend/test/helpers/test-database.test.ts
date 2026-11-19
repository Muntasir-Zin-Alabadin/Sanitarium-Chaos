import { databaseUrl, newDatabaseName, parseAdminUrl } from './test-database';

describe('test database helpers', () => {
  it('accepts a loopback PostgreSQL URL and swaps only the database name', () => {
    const admin = parseAdminUrl('postgresql://postgres:postgres@localhost:5432/sanitarium_test');
    expect(databaseUrl(admin, 'sc_test_1_ab')).toBe(
      'postgresql://postgres:postgres@localhost:5432/sc_test_1_ab',
    );
  });

  it('refuses non-local hosts so tests never create or drop databases elsewhere', () => {
    const remoteUrl = 'postgresql://u:p@db.example.neon.tech/neondb'; // gitleaks:allow
    expect(() => parseAdminUrl(remoteUrl)).toThrow(/must point at a local PostgreSQL/);
  });

  it('refuses other schemes and malformed URLs', () => {
    expect(() => parseAdminUrl('mysql://localhost/db')).toThrow(/postgresql:\/\//);
    expect(() => parseAdminUrl('not a url')).toThrow(/not a valid URL/);
  });

  it('generates unique identifier-safe database names', () => {
    const a = newDatabaseName();
    const b = newDatabaseName();
    expect(a).toMatch(/^sc_test_[a-z0-9_]+$/);
    expect(a).not.toBe(b);
  });
});
