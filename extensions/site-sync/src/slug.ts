/**
 * Which post slugs the service sends. A slug becomes a file or folder name on the receiving site
 * (posts/<slug>.json, blog/<slug>/), so it must never be `.`, `..` or a path: it starts with a
 * letter or digit, has only letters, digits, `.`, `_` and `-`, at most 200 characters, and no `..`.
 * The bundled receivers (receivers/*) apply the same rule on their side.
 */
export const SAFE_SLUG_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/

export function isSafeSlug(slug: unknown): slug is string {
  return typeof slug === "string" && SAFE_SLUG_RE.test(slug)
}
