// Fixture: 4 violations in this file. This comment says real and is ignored.
const real = 1;

export function Page({ count }: { count: number }) {
  const title = `Mode: ${count} REAL run`;
  return (
    <section aria-label="Real result" title={title}>
      <p>This is a real patch.</p>
      <p>{'Not a real socket'}</p>
      <p>{real}</p>
    </section>
  );
}
