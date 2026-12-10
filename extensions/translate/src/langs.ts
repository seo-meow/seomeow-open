/**
 * The languages of the manifest (`settings.languages`), with what a page in that language needs:
 * the name for the prompt, the name readers see in the switcher, og:locale, text direction and the
 * "translated automatically" notice in that language.
 */
export interface LanguageInfo {
  /** English name, used in the model prompt. */
  english: string
  /** The language's own name, shown in the language switcher. */
  native: string
  ogLocale: string
  dir: "ltr" | "rtl"
  /** "Translated automatically. Original:" in this language. */
  notice: string
  /** "Other languages" in this language. */
  others: string
}

export const LANGUAGES: Record<string, LanguageInfo> = {
  en: { english: "English", native: "English", ogLocale: "en_US", dir: "ltr", notice: "Translated automatically. Original:", others: "Other languages" },
  de: { english: "German", native: "Deutsch", ogLocale: "de_DE", dir: "ltr", notice: "Automatisch übersetzt. Original:", others: "Andere Sprachen" },
  es: { english: "Spanish", native: "Español", ogLocale: "es_ES", dir: "ltr", notice: "Traducción automática. Original:", others: "Otros idiomas" },
  fr: { english: "French", native: "Français", ogLocale: "fr_FR", dir: "ltr", notice: "Traduction automatique. Original :", others: "Autres langues" },
  it: { english: "Italian", native: "Italiano", ogLocale: "it_IT", dir: "ltr", notice: "Traduzione automatica. Originale:", others: "Altre lingue" },
  pt: { english: "Portuguese", native: "Português", ogLocale: "pt_BR", dir: "ltr", notice: "Tradução automática. Original:", others: "Outros idiomas" },
  tr: { english: "Turkish", native: "Türkçe", ogLocale: "tr_TR", dir: "ltr", notice: "Otomatik çeviri. Orijinal:", others: "Diğer diller" },
  ar: { english: "Arabic", native: "العربية", ogLocale: "ar_AR", dir: "rtl", notice: "ترجمة آلية. النص الأصلي:", others: "لغات أخرى" },
  zh: { english: "Chinese (Simplified)", native: "中文", ogLocale: "zh_CN", dir: "ltr", notice: "自动翻译。原文：", others: "其他语言" },
  hi: { english: "Hindi", native: "हिन्दी", ogLocale: "hi_IN", dir: "ltr", notice: "स्वचालित अनुवाद। मूल:", others: "अन्य भाषाएँ" },
  kk: { english: "Kazakh", native: "Қазақша", ogLocale: "kk_KZ", dir: "ltr", notice: "Автоматты аударма. Түпнұсқа:", others: "Басқа тілдер" },
  uz: { english: "Uzbek (Latin script)", native: "Oʻzbekcha", ogLocale: "uz_UZ", dir: "ltr", notice: "Avtomatik tarjima. Asl matn:", others: "Boshqa tillar" },
  ru: { english: "Russian", native: "Русский", ogLocale: "ru_RU", dir: "ltr", notice: "Автоматический перевод. Оригинал:", others: "Другие языки" },
}

export function languageInfo(code: string): LanguageInfo {
  return LANGUAGES[code] ?? { english: code, native: code, ogLocale: code, dir: "ltr", notice: "Translated automatically. Original:", others: "Other languages" }
}

/**
 * `source_language: auto`: a guess from the script of recent posts. Cyrillic is taken as Russian,
 * Latin as English; the result says it was guessed so the owner can set the code explicitly
 * (Kazakh, Uzbek, German... share those scripts).
 */
export function detectLanguage(texts: string[]): { code: string; guessed: true; script: string } {
  const sample = texts.join(" ").slice(0, 20_000)
  const count = (re: RegExp) => (sample.match(re) ?? []).length
  const scores: [string, string, number][] = [
    ["ru", "Cyrillic", count(/\p{Script=Cyrillic}/gu)],
    ["en", "Latin", count(/\p{Script=Latin}/gu)],
    ["ar", "Arabic", count(/\p{Script=Arabic}/gu)],
    ["zh", "Han", count(/\p{Script=Han}/gu)],
    ["hi", "Devanagari", count(/\p{Script=Devanagari}/gu)],
  ]
  scores.sort((a, b) => b[2] - a[2])
  const [code, script] = scores[0]![2] > 0 ? scores[0]! : ["ru", "none"]
  return { code, guessed: true, script }
}
