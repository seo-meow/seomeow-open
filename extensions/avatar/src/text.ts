/**
 * Words for search and analysis, with no dependencies and no model: lower case, "ё" as "е", letters
 * and digits only, Russian and English stop words out, and a crude stem so "блог", "блога" and
 * "блогу" meet, and so do "продвигать" and "продвижение" (words longer than 5 letters keep their
 * first 5; shorter ones lose one final vowel, "й", "ь" or "s"). Crude on purpose: it is
 * deterministic, explainable and good enough to find the right posts for a question; a real
 * stemmer or embeddings are a contributor task (docs/extensions/avatar.md).
 */

const RU_STOP =
  "а без более бы был была были было быть в вам вас ваш весь во вот все всё всего всех вы где да даже для до его ее её ей ему если есть еще ещё же за здесь и из или им их к как какая какие какой кто ли либо мне мной мы на над нам нас наш не него нее неё нет ни них но ну о об однако он она они оно от очень по под при про с со так также такой там те тем то того тоже той только том ты у уже хотя чего чей чем что чтобы чье чья эта эти это этого этой этом этот я мой моя мои меня мне сам сама само сами себя себе свой своя свои своё будет будут может можно нужно надо когда тогда потом сейчас тут вообще просто ещё раз два три один одна одно который которая которые которое этих тех всем всеми каждый тебе тебя тобой твой твоя твои твое собой"
const EN_STOP =
  "a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its just me more most my no nor not now of off on once only or other our ours out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours"

const STOP = new Set(
  `${RU_STOP} ${EN_STOP}`
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => normalize(w)),
)

export function normalize(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е")
}

/** Words of a text: letters and digits, at least 2 characters, stop words out. */
export function words(s: string): string[] {
  const out: string[] = []
  for (const m of normalize(s).matchAll(/[\p{L}\p{N}]+/gu)) {
    const w = m[0]
    if (w.length < 2 || STOP.has(w) || /^\d+$/.test(w)) continue
    out.push(w)
  }
  return out
}

/** Every word of a text, stop words included (for tone counters). */
export function allWords(s: string): string[] {
  return [...normalize(s).matchAll(/[\p{L}]+/gu)].map((m) => m[0])
}

export function stem(w: string): string {
  if (w.length > 5) return w.slice(0, 5)
  if (w.length >= 4 && /[аеиоуыэюяйьs]$/.test(w)) return w.slice(0, -1)
  return w
}

/** Stems of a text, in order (repeats kept: they are term frequencies). */
export function terms(s: string): string[] {
  return words(s).map(stem)
}

export function isStopQuestion(q: string): boolean {
  return terms(q).length === 0
}

/** Sentences of a post: split on . ! ? and line breaks; empty ones dropped. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

export function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim()
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t
}
