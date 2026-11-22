import { WHISPER_ATMOSPHERE, deriveWhispers, type WhisperFinding } from './whispers';

const finding = (over: Partial<WhisperFinding> & Pick<WhisperFinding, 'id'>): WhisperFinding => ({
  testCaseId: `tc-${over.id}`,
  failureClass: 'UNEXPECTED_CRASH',
  isPrimary: false,
  resetEpoch: 0,
  actual: { status: 500 },
  ...over,
});

describe('deriveWhispers', () => {
  it('templates each class, primary first, and ends with the ambient line', () => {
    const whispers = deriveWhispers({
      currentResetEpoch: 0,
      findings: [
        finding({ id: 'a', failureClass: 'IMPROPER_VALIDATION', actual: { status: 200 } }),
        finding({ id: 'b', isPrimary: true }),
        finding({ id: 'c', failureClass: 'POTENTIAL_SECURITY_ISSUE', actual: { status: 200 } }),
        finding({ id: 'd', failureClass: 'SUSPICIOUS_ACCEPTANCE', actual: { status: 201 } }),
        finding({ id: 'e', failureClass: 'VALID_REJECTION', actual: { status: 400 } }),
      ],
      testCases: [
        { id: 'tc-a', name: 'Wrong type' },
        { id: 'tc-b', name: 'Negative amount' },
        { id: 'tc-c', name: 'Injection' },
      ],
    });
    expect(whispers.map((w) => w.text)).toEqual([
      'Telemetry lost: "Negative amount" returned 500. Unhandled server error observed.',
      'The chart does not add up: "Wrong type" returned 200. Improper validation.',
      'Something answered back: "Injection" returned 200. Potential security issue.',
      'The door was left open: "an unnamed test" returned 201. Suspicious acceptance.',
      WHISPER_ATMOSPHERE,
    ]);
    expect(whispers.map((w) => w.tag)).toEqual([
      'FROM_FINDINGS',
      'FROM_FINDINGS',
      'FROM_FINDINGS',
      'FROM_FINDINGS',
      'ATMOSPHERE',
    ]);
    expect(whispers.at(-1)?.findingId).toBeNull();
    for (const w of whispers) {
      expect(w.text).not.toMatch(/\breal\b/i);
      expect(w.text).not.toMatch(/\bsecure\b/i);
    }
  });

  it('gives findings before the current reset epoch no whisper', () => {
    const whispers = deriveWhispers({
      currentResetEpoch: 1,
      findings: [finding({ id: 'old', isPrimary: true, resetEpoch: 0 })],
      testCases: [],
    });
    expect(whispers).toEqual([
      { key: 'atmosphere', tag: 'ATMOSPHERE', text: WHISPER_ATMOSPHERE, findingId: null },
    ]);
  });
});
