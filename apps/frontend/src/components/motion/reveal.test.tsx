import { renderMarkup } from '@/components/examination/__fixtures__/static-markup';
import { REVEAL_DURATION_S, Reveal } from './Reveal';

// Step and panel transitions (task 5.10, Req 28.6).

describe('Reveal', () => {
  it('renders its children inside one reveal wrapper', () => {
    const html = renderMarkup(
      <Reveal revealKey={3} testId="r">
        <p>Step summary</p>
      </Reveal>,
    );
    expect(html).toContain('data-reveal=""');
    expect(html).toContain('<p>Step summary</p>');
  });

  it('is a single transition well below one cycle per second', () => {
    // One fade per change, never repeated: at most one visible change per second.
    expect(REVEAL_DURATION_S).toBeLessThanOrEqual(1);
  });
});
