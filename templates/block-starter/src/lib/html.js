/** HTML helpers for blocks. Every value that reaches HTML goes through esc() or the html`` tag. */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }

/** Escapes text for HTML element content and quoted attribute values. */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c])
}

/** Marks a string as already safe HTML (output of html`` or a trusted constant). */
export class SafeHtml {
  constructor(value) {
    this.value = String(value)
  }
  toString() {
    return this.value
  }
}

export function raw(value) {
  return new SafeHtml(value)
}

function part(value) {
  if (value instanceof SafeHtml) return value.value
  if (Array.isArray(value)) return value.map(part).join("")
  if (value === null || value === undefined || value === false) return ""
  return esc(value)
}

/** Tagged template: interpolated values are escaped unless they are SafeHtml (or arrays of it). */
export function html(strings, ...values) {
  let out = strings[0]
  values.forEach((value, i) => {
    out += part(value) + strings[i + 1]
  })
  return new SafeHtml(out)
}

/** Only https: links (and mailto:) reach an href; everything else becomes "#". */
export function safeHref(url) {
  try {
    const parsed = new URL(String(url))
    return parsed.protocol === "https:" || parsed.protocol === "mailto:" ? parsed.toString() : "#"
  } catch {
    return "#"
  }
}

/** Only https: (and data:image/ for fixtures) image sources. */
export function safeSrc(url) {
  const value = String(url ?? "")
  if (/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);/i.test(value)) return value
  try {
    return new URL(value).protocol === "https:" ? value : ""
  } catch {
    return ""
  }
}

/** Russian plural: plural(5, "подписчик", "подписчика", "подписчиков"). */
export function plural(n, one, few, many) {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}
