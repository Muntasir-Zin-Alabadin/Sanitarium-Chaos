import { ClassChip } from './ClassChip';
import { renderMarkup } from './__fixtures__/static-markup';

describe('ClassChip', () => {
  it('keeps the label on one line and never breaks mid-word', () => {
    const html = renderMarkup(
      <ClassChip
        display={{ tone: 'flatline', icon: '!', text: 'UNHANDLED SERVER ERROR OBSERVED' }}
      />,
    );
    expect(html).toContain('UNHANDLED SERVER ERROR OBSERVED');
    expect(html).toContain('white-space:nowrap');
    expect(html).not.toMatch(/overflow-wrap:\s*anywhere/);
    expect(html).not.toMatch(/word-break:\s*break-all/);
  });
});
