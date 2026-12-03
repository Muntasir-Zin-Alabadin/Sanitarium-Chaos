import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { FacilityHeaderView } from '@/components/facility/FacilityHeader';
import {
  FIELD_KIT_COMMANDS,
  FIELD_KIT_HEADER_LABEL,
  FIELD_KIT_TITLE,
  FieldKitContent,
} from './FieldKit';

// Field Kit modal (local CLI). The modal opens from the header button and shows both
// commands. Static-markup render (no DOM library), like the other frontend component tests.

/** Visible text of static markup: style blocks and tags removed, entities decoded. */
function textOf(markup: string): string {
  const noStyle = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return unescapeHtmlText(noStyle.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

describe('FieldKit', () => {
  it('puts a Field Kit trigger button in the sticky header', () => {
    const html = renderMarkup(
      <FacilityHeaderView sound={{ enabled: true, onToggle: () => undefined }} />,
    );
    expect(html).toMatch(/<button [^>]*data-testid="field-kit-open"/);
    expect(textOf(html)).toContain(FIELD_KIT_HEADER_LABEL);
  });

  it('shows the title and both copyable commands in the opened modal body', () => {
    const html = renderMarkup(<FieldKitContent />);
    const text = textOf(html);
    // Both commands render as text in a CRT code block.
    for (const { key, command } of FIELD_KIT_COMMANDS) {
      expect(html).toContain(`data-testid="field-kit-command-${key}"`);
      expect(html).toContain(`data-testid="field-kit-copy-${key}"`);
      expect(text).toContain(command);
    }
    expect(text).toContain('npx sanitarium-cli replay');
    expect(text).toContain('.sanitarium-morgue.json');
    expect(text).toContain('downloads the runner the first time');
    expect(text).toContain('--body \'{"example":"payload"}\'');
    // The dialog title string the header button opens.
    expect(FIELD_KIT_TITLE).toBe('FIELD KIT: LOCAL CLI');
  });
});
