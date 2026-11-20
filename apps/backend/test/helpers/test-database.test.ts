import {
  databaseUrl,
  isMigrateConnectionError,
  newDatabaseName,
  parseAdminUrl,
} from './test-database';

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

  it('retries migrate only for connection-class output, like scripts/migrate-retry.mjs', () => {
    expect(isMigrateConnectionError("Error: P1001: Can't reach database server at localhost")).toBe(
      true,
    );
    expect(isMigrateConnectionError('connect ECONNRESET 127.0.0.1:15432')).toBe(true);
    expect(isMigrateConnectionError('Error: P3009 migrate found failed migrations')).toBe(false);
    expect(isMigrateConnectionError('ERROR: syntax error at or near "TABL"')).toBe(false);
  });

  it('generates unique identifier-safe database names', () => {
    const a = newDatabaseName();
    const b = newDatabaseName();
    expect(a).toMatch(/^sc_test_[a-z0-9_]+$/);
    expect(a).not.toBe(b);
  });
});
