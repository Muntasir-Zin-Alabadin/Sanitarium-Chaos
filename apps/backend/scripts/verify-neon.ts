// Gate V-6 spike (task 0.3): proves Prisma 7 transaction behavior through the
// Neon pooled endpoint (DATABASE_URL). Run: pnpm --filter backend verify:neon
//
// Reads DATABASE_URL from apps/backend/.env via dotenv. Never prints it.
// Uses a uniquely named normal table (temp tables are session state and are
// not allowed through the pooler) and drops it in `finally`.
// Only transaction-scoped advisory locks are used (Req 4.4).
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Prisma } from '../src/generated/prisma/client';
import { createPrismaClient, TX_OPTIONS } from '../src/prisma/create-prisma-client';

type Client = ReturnType<typeof createPrismaClient>;
type Tx = Prisma.TransactionClient;

interface CheckResult {
  name: string;
  pass: boolean;
  ms: number;
  detail: string;
}

const HOLD_MS = 2_000;
const LOCK_KEY = 'sanitarium:verify';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Strips anything that looks like a connection string or credential from text. */
function redact(text: string): string {
  let out = text.replace(/postgres(ql)?:\/\/[^\s'"]+/gi, 'postgresql://[redacted]');
  for (const name of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
    const raw = process.env[name];
    if (!raw) continue;
    try {
      const url = new URL(raw);
      for (const part of [raw, url.password, url.username, url.hostname]) {
        if (part) out = out.split(part).join('[redacted]');
      }
    } catch {
      out = out.split(raw).join('[redacted]');
    }
  }
  return out;
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return redact(msg).replace(/\s+/g, ' ').slice(0, 400);
}

async function check(
  results: CheckResult[],
  name: string,
  fn: () => Promise<{ pass: boolean; detail: string }>,
): Promise<void> {
  const start = performance.now();
  let pass = false;
  let detail: string;
  try {
    ({ pass, detail } = await fn());
  } catch (err) {
    detail = `error: ${errorText(err)}`;
  }
  const ms = Math.round(performance.now() - start);
  results.push({ name, pass, ms, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  (${ms} ms)  ${detail}`);
}

/** Resolves once `signal` is called; used to start the second transaction only after the first holds its lock. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

async function checkConnectivity(prisma: Client) {
  const rows = await prisma.$queryRaw<{ version: string; num: number }[]>`
    SELECT version() AS version, current_setting('server_version_num')::int AS num`;
  const row = rows[0];
  if (!row) return { pass: false, detail: 'no row' };
  const major = Math.floor(row.num / 10_000);
  const short = row.version.split(' ').slice(0, 2).join(' ');
  return { pass: major >= 14, detail: `${short}, major ${major}` };
}

async function checkInteractiveTransaction(prisma: Client, table: string) {
  // Same backend and same transaction id across statements, and a thrown error rolls back.
  const ids = await prisma.$transaction(async (tx: Tx) => {
    const a = await tx.$queryRaw<{ pid: number; xid: string }[]>`
      SELECT pg_backend_pid() AS pid, txid_current()::text AS xid`;
    await sleep(200);
    const b = await tx.$queryRaw<{ pid: number; xid: string }[]>`
      SELECT pg_backend_pid() AS pid, txid_current()::text AS xid`;
    return { a: a[0], b: b[0] };
  }, TX_OPTIONS);
  const sameTx = !!ids.a && !!ids.b && ids.a.pid === ids.b.pid && ids.a.xid === ids.b.xid;

  let rolledBack = false;
  try {
    await prisma.$transaction(async (tx: Tx) => {
      await tx.$executeRawUnsafe(`INSERT INTO ${table} (id, n) VALUES (99, 0)`);
      throw new Error('intentional rollback');
    }, TX_OPTIONS);
  } catch (err) {
    if (err instanceof Error && err.message === 'intentional rollback') {
      const left = await prisma.$queryRawUnsafe<{ c: number }[]>(
        `SELECT count(*)::int AS c FROM ${table} WHERE id = 99`,
      );
      rolledBack = left[0]?.c === 0;
    }
  }
  return {
    pass: sameTx && rolledBack,
    detail: `maxWait ${TX_OPTIONS.maxWait} / timeout ${TX_OPTIONS.timeout}; same pid+txid across statements: ${sameTx}; rollback on throw: ${rolledBack}`,
  };
}

async function checkForUpdate(prisma: Client, table: string) {
  const t0 = performance.now();
  const aHolds = deferred();
  let aReleaseAt = 0;

  const txA = prisma.$transaction(async (tx: Tx) => {
    await tx.$queryRawUnsafe(`SELECT n FROM ${table} WHERE id = 1 FOR UPDATE`);
    aHolds.resolve();
    await sleep(HOLD_MS);
    await tx.$executeRawUnsafe(`UPDATE ${table} SET n = n + 1 WHERE id = 1`);
    aReleaseAt = performance.now() - t0;
  }, TX_OPTIONS);

  await aHolds.promise;
  const bStart = performance.now() - t0;
  const txB = prisma.$transaction(async (tx: Tx) => {
    const rows = await tx.$queryRawUnsafe<{ n: number }[]>(
      `SELECT n FROM ${table} WHERE id = 1 FOR UPDATE`,
    );
    return { n: rows[0]?.n, acquiredAt: performance.now() - t0 };
  }, TX_OPTIONS);

  const [, b] = await Promise.all([txA, txB]);
  const waited = Math.round(b.acquiredAt - bStart);
  const pass = b.acquiredAt >= aReleaseAt && waited >= HOLD_MS * 0.6 && b.n === 1;
  return {
    pass,
    detail: `A held row ${HOLD_MS} ms; B started at ${Math.round(bStart)} ms, blocked ${waited} ms, acquired at ${Math.round(b.acquiredAt)} ms (A finished its work at ${Math.round(aReleaseAt)} ms); B saw committed n=${b.n}`,
  };
}

async function checkAdvisoryXactLock(prisma: Client) {
  const t0 = performance.now();
  const aHolds = deferred();
  let aReleaseAt = 0;

  const txA = prisma.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LOCK_KEY}))`;
    aHolds.resolve();
    await sleep(HOLD_MS);
    aReleaseAt = performance.now() - t0;
  }, TX_OPTIONS);

  await aHolds.promise;
  // Non-blocking probe from another transaction while A holds the lock.
  const tryWhileHeld = await prisma.$transaction(async (tx: Tx) => {
    const r = await tx.$queryRaw<{ ok: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext(${LOCK_KEY})) AS ok`;
    return r[0]?.ok;
  }, TX_OPTIONS);

  const bStart = performance.now() - t0;
  const txB = prisma.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LOCK_KEY}))`;
    return performance.now() - t0;
  }, TX_OPTIONS);

  const [, bAcquiredAt] = await Promise.all([txA, txB]);
  const waited = Math.round(bAcquiredAt - bStart);

  // After both committed the lock must be free again (released at commit).
  const after = await prisma.$transaction(async (tx: Tx) => {
    const r = await tx.$queryRaw<{ ok: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext(${LOCK_KEY})) AS ok`;
    return r[0]?.ok;
  }, TX_OPTIONS);

  const pass = tryWhileHeld === false && bAcquiredAt >= aReleaseAt && waited > 0 && after === true;
  return {
    pass,
    detail: `try-lock while A held: ${tryWhileHeld}; B started at ${Math.round(bStart)} ms, blocked ${waited} ms, acquired at ${Math.round(bAcquiredAt)} ms (A finished at ${Math.round(aReleaseAt)} ms); try-lock after commit: ${after}`,
  };
}

async function checkGenRandomUuid(prisma: Client) {
  const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT gen_random_uuid()::text AS id`;
  const id = rows[0]?.id ?? '';
  const ok = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
  return { pass: ok, detail: ok ? 'returns a v4 UUID' : `unexpected value length ${id.length}` };
}

async function checkPreparedStatements(prisma: Client) {
  const SEQ = 20;
  const PER_TX = 10;
  const errors: string[] = [];
  let correct = 0;

  for (let i = 0; i < SEQ; i++) {
    try {
      const r = await prisma.$queryRaw<{ v: number; s: string }[]>`
        SELECT ${i}::int AS v, ${`p${i}`}::text AS s`;
      if (r[0]?.v === i && r[0]?.s === `p${i}`) correct++;
    } catch (err) {
      errors.push(errorText(err));
    }
  }

  const runTx = (offset: number) =>
    prisma.$transaction(async (tx: Tx) => {
      let ok = 0;
      for (let i = 0; i < PER_TX; i++) {
        const v = offset + i;
        const r = await tx.$queryRaw<{ v: number; s: string }[]>`
          SELECT ${v}::int AS v, ${`p${v}`}::text AS s`;
        if (r[0]?.v === v && r[0]?.s === `p${v}`) ok++;
      }
      return ok;
    }, TX_OPTIONS);

  try {
    const counts = await Promise.all([runTx(1000), runTx(2000)]);
    correct += counts.reduce((a, b) => a + b, 0);
  } catch (err) {
    errors.push(errorText(err));
  }

  const expected = SEQ + 2 * PER_TX;
  const preparedErr = errors.some((e) => /prepared statement/i.test(e));
  return {
    pass: errors.length === 0 && correct === expected,
    detail: `${correct}/${expected} correct (${SEQ} sequential + 2 concurrent tx x ${PER_TX}); "prepared statement" errors: ${preparedErr ? 'yes' : 'none'}${errors.length ? `; first error: ${errors[0]}` : ''}`,
  };
}

async function checkNow(prisma: Client) {
  const rows = await prisma.$queryRaw<{ now: Date; type: string }[]>`
    SELECT now() AS now, pg_typeof(now())::text AS type`;
  const row = rows[0];
  const isDate = row?.now instanceof Date && !Number.isNaN(row.now.getTime());
  const skew = isDate ? Math.round(row.now.getTime() - Date.now()) : NaN;
  return {
    pass: isDate && row?.type === 'timestamp with time zone',
    detail: `type ${row?.type}; returned as Date: ${isDate}; DB minus local clock ${skew} ms (info only)`,
  };
}

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set (expected in apps/backend/.env).');
    return 2;
  }
  const host = new URL(url).hostname;
  console.log(
    `Gate V-6: adapter @prisma/adapter-neon, Prisma ${Prisma.prismaVersion.client}, Node ${process.version}`,
  );
  console.log(`DATABASE_URL pooled host (-pooler suffix): ${host.includes('-pooler')}`);

  const prisma = createPrismaClient(url);
  const table = `verify_neon_${randomBytes(4).toString('hex')}`;
  const results: CheckResult[] = [];
  const total = performance.now();

  try {
    await check(results, '1 connectivity + version', () => checkConnectivity(prisma));
    if (!results[0]?.pass) return 1;

    // Normal (not temporary) scratch table through the pooled client.
    await prisma.$executeRawUnsafe(`CREATE TABLE ${table} (id int PRIMARY KEY, n int NOT NULL)`);
    await prisma.$executeRawUnsafe(`INSERT INTO ${table} (id, n) VALUES (1, 0)`);

    await check(results, '2 interactive $transaction', () =>
      checkInteractiveTransaction(prisma, table),
    );
    await check(results, '3 SELECT ... FOR UPDATE serialization', () =>
      checkForUpdate(prisma, table),
    );
    await check(results, '4 pg_advisory_xact_lock serialization', () =>
      checkAdvisoryXactLock(prisma),
    );
    await check(results, '5 gen_random_uuid()', () => checkGenRandomUuid(prisma));
    await check(results, '6 parameterized/prepared statements', () =>
      checkPreparedStatements(prisma),
    );
    await check(results, '7 now() timestamptz', () => checkNow(prisma));
  } catch (err) {
    console.error(`Setup error: ${errorText(err)}`);
  } finally {
    try {
      await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS ${table}`);
      console.log('Scratch table dropped.');
    } catch (err) {
      console.error(`Could not drop scratch table: ${errorText(err)}`);
    }
    await prisma.$disconnect();
  }

  const passed = results.filter((r) => r.pass).length;
  const allPass = results.length === 7 && passed === 7;
  console.log(
    `\n${allPass ? 'GATE V-6 PASS' : 'GATE V-6 FAIL'}: ${passed}/7 checks passed in ${Math.round(performance.now() - total)} ms`,
  );
  return allPass ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(`Fatal: ${errorText(err)}`);
    process.exitCode = 1;
  },
);
