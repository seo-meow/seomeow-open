/**
 * Personal contacts out of public demos. The marketplace shows vacancy sites built from saved copies
 * of real channels, and the posts carry recruiters' phone numbers, e-mails and Telegram names. The
 * saved copies and the showcase build mask them:
 *
 *   phone      every digit but the first and the last two: "+7 900 000 00 95" -> "+7 ••• ••• •• 95"
 *   e-mail     the name but its first letter, the domain stays: "ivan@gmail.com" -> "i•••@gmail.com"
 *   @name      the name but its first letter, in text and in t.me links: "@ivanov" -> "@i•••"; bots
 *              (…bot) and the names passed in `keep` (the channel itself) stay
 *
 * The parsers (text.ts, telegram.ts) read a masked e-mail or @name as a contact still, so a post's
 * structure (a contact line ends a list, a link is a signal of a vacancy) does not change.
 */

export const MASK = "•"

const EMAIL = /([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g
/** A run that may be a phone number; which runs are, decides isPhone. */
const PHONE_RUN = /(?<![\w•+])\+?\(?\d[\d \t \-.()]{7,22}\d(?![\w•])/g
const MENTION = /(?<![\w./•])@([A-Za-z0-9_]{4,64})(?![A-Za-z0-9_•])/g
const TME = /\b((?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?)([A-Za-z0-9_]{4,64})(?![A-Za-z0-9_•])/gi
/** t.me paths that are not names. */
const TME_PATHS = new Set(["joinchat", "addlist", "share", "proxy", "socks", "iv", "addstickers", "addemoji", "setlanguage"])

const MOBILE_OR_CITY_RU = /^\(?[78][\s -]*\(?\d{3}\)?[\s -]*\d{3}[\s -]*\d{2}[\s -]*\d{2}$/
const BARE_MOBILE_RU = /^\(?9\d{2}\)?[\s -]*\d{3}[\s -]*\d{2}[\s -]*\d{2}$/

/** "+..." with 10-15 digits, a Russian number with 8/7 in front, or a bare Russian mobile (9xx). Salaries are not. */
export function isPhone(run: string): boolean {
  const digits = run.replace(/\D/g, "").length
  if (run.startsWith("+")) return digits >= 10 && digits <= 15
  return MOBILE_OR_CITY_RU.test(run) || BARE_MOBILE_RU.test(run)
}

function maskPhone(run: string): string {
  const total = run.replace(/\D/g, "").length
  let i = 0
  return run.replace(/\d/g, (d) => {
    i++
    return i === 1 || i > total - 2 ? d : MASK
  })
}

const maskName = (name: string) => `${name[0]}${MASK.repeat(3)}`

/** The text with phones, e-mails and personal Telegram names masked. `keep`: names that stay (lower case). */
export function maskContacts(text: string, keep: ReadonlySet<string> = new Set()): string {
  const kept = (name: string) => keep.has(name.toLowerCase()) || /bot$/i.test(name) || TME_PATHS.has(name.toLowerCase())
  return text
    .replace(EMAIL, (_m, local: string, domain: string) => `${maskName(local)}@${domain}`)
    .replace(PHONE_RUN, (run) => (isPhone(run) ? maskPhone(run) : run))
    .replace(TME, (m, pre: string, name: string) => (kept(name) ? m : `${pre}${maskName(name)}`))
    .replace(MENTION, (m, name: string) => (kept(name) ? m : `@${maskName(name)}`))
}

/** Every string inside a JSON-like value masked (objects and arrays copied). */
export function maskDeep<T>(value: T, keep: ReadonlySet<string> = new Set()): T {
  if (typeof value === "string") return maskContacts(value, keep) as T
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, keep)) as T
  if (value && typeof value === "object" && !(value instanceof Uint8Array)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = maskDeep(v, keep)
    return out as T
  }
  return value
}

/** What a public demo must not contain, for the checks: unmasked phones and e-mails. */
export const LEAK = {
  /** A Russian mobile number in any common spelling. */
  mobileRu: /(?:\+7|(?<!\d)8|(?<!\d)7)[\s \-()]*9\d{2}[\s \-()]*\d{3}[\s -]*\d{2}[\s -]*\d{2}(?!\d)/g,
  /** Any international number written with "+" (10-15 digits). */
  phone: /\+\d[\d  \-()]{8,20}\d(?!\d)/g,
  /** An e-mail at a free mail service (a person's own address). */
  personalEmail: /[A-Za-z0-9._%+-]+@(?:gmail|googlemail|mail|inbox|list|bk|internet|yandex|ya|rambler|icloud|me|outlook|hotmail|live|yahoo|proton|protonmail|gmx|ukr|tut)\.[a-z.]{2,6}\b/gi,
  /** Any e-mail whose name is not masked. */
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
}

/** Counts of unmasked contacts in a text (phones counted once per spelling). */
export function leaks(text: string): { mobileRu: number; phone: number; personalEmail: number; email: number } {
  const n = (re: RegExp, f: (s: string) => boolean = () => true) => new Set((text.match(re) ?? []).filter(f)).size
  return { mobileRu: n(LEAK.mobileRu), phone: n(LEAK.phone, (s) => s.replace(/\D/g, "").length >= 10), personalEmail: n(LEAK.personalEmail), email: n(LEAK.email) }
}
