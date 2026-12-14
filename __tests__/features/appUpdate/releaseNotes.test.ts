import {
  MAX_RELEASE_NOTES_LENGTH,
  parseReleaseNotes,
  truncateReleaseNotes,
} from '../../../src/features/appUpdate/releaseNotes';

describe('appUpdate releaseNotes', () => {
  it('parses headings, bullets, bold spans, and strips backticks', () => {
    const input = [
      '## Pembaruan `v1.0.1`',
      '- Perbaikan **notifikasi** di Android',
      '* Optimasi `sync` data',
      '+ Tambahan **keamanan**',
      'Catatan **rilis** biasa.',
    ].join('\n');

    expect(parseReleaseNotes(input)).toEqual([
      { type: 'heading', level: 2, spans: [{ text: 'Pembaruan v1.0.1', bold: false }] },
      {
        type: 'bullet',
        spans: [
          { text: 'Perbaikan ', bold: false },
          { text: 'notifikasi', bold: true },
          { text: ' di Android', bold: false },
        ],
      },
      { type: 'bullet', spans: [{ text: 'Optimasi sync data', bold: false }] },
      {
        type: 'bullet',
        spans: [
          { text: 'Tambahan ', bold: false },
          { text: 'keamanan', bold: true },
        ],
      },
      {
        type: 'paragraph',
        spans: [
          { text: 'Catatan ', bold: false },
          { text: 'rilis', bold: true },
          { text: ' biasa.', bold: false },
        ],
      },
    ]);
  });

  it('truncates long release notes to MAX_RELEASE_NOTES_LENGTH and handles empty values', () => {
    expect(parseReleaseNotes(null)).toEqual([]);
    expect(parseReleaseNotes('   ')).toEqual([]);

    const longText = 'A'.repeat(MAX_RELEASE_NOTES_LENGTH + 250);
    const truncated = truncateReleaseNotes(longText);
    expect(truncated.length).toBeLessThanOrEqual(MAX_RELEASE_NOTES_LENGTH);
    expect(truncated.endsWith('…')).toBe(true);
  });
});
