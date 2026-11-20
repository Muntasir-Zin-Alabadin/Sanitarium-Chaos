import { GenSource } from './enums';
import { labelForGenSource } from './gen-source';

describe('labelForGenSource', () => {
  it('maps each source to its exact Req 8.5 label', () => {
    expect(labelForGenSource('AI_GENERATED')).toBe('AI GENERATED');
    expect(labelForGenSource('DETERMINISTIC_FALLBACK')).toBe('DETERMINISTIC FALLBACK');
    expect(GenSource.options.map(labelForGenSource)).toHaveLength(2);
  });
});
