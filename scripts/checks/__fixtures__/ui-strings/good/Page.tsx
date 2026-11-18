// Fixture: 0 violations. Comments may say real; identifiers such as isReal are fine.
const isReal = false;
const real = 'simulated';

export function Page({ count }: { count: number }) {
  const title = `Mode: ${count} simulated run`;
  return (
    <section aria-label="Simulated result" title={title} data-real={isReal}>
      <p>Simulated patch; no developer source file is edited.</p>
      <p>{'Realistic, surreal, and really simulated.'}</p>
      <p>{real}</p>
    </section>
  );
}
