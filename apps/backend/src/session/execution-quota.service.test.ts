import { ExecutionReservation, QuotaOverrunError } from './execution-quota.service';

describe('ExecutionReservation', () => {
  const reservation = (amount: number) =>
    new ExecutionReservation('00000000-0000-4000-8000-000000000000', amount, new Date(0));

  it('counts started executions and reports the unused part', () => {
    const r = reservation(11);
    for (let i = 0; i < 10; i += 1) r.recordExecution();
    expect([r.used, r.unused]).toEqual([10, 1]);
  });

  it('refuses to record more executions than reserved', () => {
    const r = reservation(2);
    r.recordExecution();
    r.recordExecution();
    expect(() => r.recordExecution()).toThrow(QuotaOverrunError);
    expect(r.unused).toBe(0);
  });

  it('discardUsage makes the whole reservation refundable', () => {
    const r = reservation(11);
    r.recordExecution();
    r.discardUsage();
    expect(r.unused).toBe(11);
  });

  it('settles once', () => {
    const r = reservation(1);
    expect(r.markSettled()).toBe(true);
    expect(r.markSettled()).toBe(false);
  });
});
