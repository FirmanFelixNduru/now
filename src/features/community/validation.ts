// Pure text rules. Contract: docs/contracts/F3-1.md, section 3.2.
import type { PostMedia } from './data';

export const TEXT_MAX = 500;

// Code points, like Postgres char_length.
export function textLength(text: string): number {
  return Array.from(text.trim()).length;
}

export function validatePost({
  text,
  media,
}: {
  text: string;
  media: PostMedia | null;
}): 'empty' | 'too_long' | null {
  const length = textLength(text);
  if (length === 0 && !media) return 'empty';
  return length > TEXT_MAX ? 'too_long' : null;
}

export function validateReply(text: string): 'empty' | 'too_long' | null {
  return validatePost({ text, media: null });
}
