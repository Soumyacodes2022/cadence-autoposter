/**
 * LinkedIn's `commentary` field uses "little text format", where these
 * characters are syntax. Unescaped, they can mangle or truncate a post.
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format
 */
const RESERVED = /[\\|{}@[\]()<>#*_~]/g;
const HASHTAG = /(#[\p{L}\p{N}_]+)/gu;

export function escapeCommentary(text: string): string {
  // split() with a capture group puts hashtags at the odd indexes; those stay
  // untouched so they remain clickable.
  return text
    .split(HASHTAG)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(RESERVED, "\\$&")))
    .join("");
}
