// Safe Markdown-subset parser for GitHub release notes (no HTML or WebView).
// Contract: docs/contracts/F8-2-app-update.md §3.2.

export const MAX_RELEASE_NOTES_LENGTH = 2000;

export interface ReleaseNoteSpan {
  text: string;
  bold: boolean;
}

export type ReleaseNoteBlock =
  | { type: 'heading'; level: 1 | 2 | 3; spans: ReleaseNoteSpan[] }
  | { type: 'bullet'; spans: ReleaseNoteSpan[] }
  | { type: 'paragraph'; spans: ReleaseNoteSpan[] };

const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const BULLET_RE = /^[-*+]\s+(.+)$/;

function parseInlineSpans(rawLine: string): ReleaseNoteSpan[] {
  const cleaned = rawLine.replace(/`/g, '');
  const spans: ReleaseNoteSpan[] = [];
  let cursor = 0;

  while (cursor < cleaned.length) {
    const startBold = cleaned.indexOf('**', cursor);
    if (startBold === -1) {
      const tail = cleaned.slice(cursor);
      if (tail) spans.push({ text: tail, bold: false });
      break;
    }

    const endBold = cleaned.indexOf('**', startBold + 2);
    if (endBold === -1) {
      const tail = cleaned.slice(cursor);
      if (tail) spans.push({ text: tail, bold: false });
      break;
    }

    if (startBold > cursor) {
      spans.push({ text: cleaned.slice(cursor, startBold), bold: false });
    }
    const boldText = cleaned.slice(startBold + 2, endBold);
    if (boldText) {
      spans.push({ text: boldText, bold: true });
    }
    cursor = endBold + 2;
  }

  return spans.length > 0 ? spans : [{ text: cleaned, bold: false }];
}

export function truncateReleaseNotes(rawBody: string | null | undefined): string {
  if (typeof rawBody !== 'string') return '';
  const normalized = rawBody.replace(/\r\n/g, '\n').trim();
  if (normalized.length <= MAX_RELEASE_NOTES_LENGTH) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_RELEASE_NOTES_LENGTH - 1).trimEnd()}…`;
}

export function parseReleaseNotes(rawBody: string | null | undefined): ReleaseNoteBlock[] {
  const truncated = truncateReleaseNotes(rawBody);
  if (!truncated) return [];

  const blocks: ReleaseNoteBlock[] = [];
  const lines = truncated.split('\n');

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, spans: parseInlineSpans(headingMatch[2].trim()) });
      continue;
    }

    const bulletMatch = BULLET_RE.exec(trimmed);
    if (bulletMatch) {
      blocks.push({ type: 'bullet', spans: parseInlineSpans(bulletMatch[1].trim()) });
      continue;
    }

    blocks.push({ type: 'paragraph', spans: parseInlineSpans(trimmed) });
  }

  return blocks;
}
