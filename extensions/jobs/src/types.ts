/** The data model of a vacancy: every field says where it came from. */

/**
 * post        found in the post text by the rules (the quote is a line of the post)
 * model       given by the model and kept only because its quote was found in the post
 * post_date   the post's publication date
 * settings    the portal's settings (valid_days)
 */
export type Source = "post" | "model" | "post_date" | "settings"

export interface Field<T> {
  value: T
  source: Source
  /** The words of the post this value stands on (empty for post_date and settings). */
  quote?: string
}

export type WorkFormat = "REMOTE" | "HYBRID" | "OFFICE"
export type Employment = "FULL_TIME" | "PART_TIME" | "CONTRACTOR" | "INTERN" | "TEMPORARY"
export type Period = "HOUR" | "DAY" | "MONTH" | "YEAR"

export interface Salary {
  min?: number
  max?: number
  /** ISO 4217 (USDT stays USDT); absent when the post gives numbers without a currency. */
  currency?: string
  period: Period
  /** true: before tax ("gross"), false: after tax ("на руки"), absent: not said. */
  gross?: boolean
}

export interface Apply {
  kind: "url" | "email" | "telegram"
  href: string
  label: string
}

export type JobStatus = "open" | "closed" | "stale"

export interface Job {
  /** The post slug, with -2, -3 for the second and third vacancy of a digest post. */
  id: string
  post: { slug: string; url: string; title: string; created_at: string }
  title?: Field<string>
  /** The employer described when its name is not given ("в крупную FMCG-группу"). */
  employer_note?: Field<string>
  company?: Field<string>
  city?: Field<string>
  /** ISO 3166-1 alpha-2 of the city, or of the country the post names for remote work. */
  country?: Field<string>
  format?: Field<WorkFormat>
  employment?: Field<Employment>
  level?: Field<string>
  salary?: Field<Salary>
  /** "по договорённости": the post says so and gives no numbers. */
  salary_note?: Field<string>
  /** At least this many years of experience, as the post says (0: no experience needed). */
  experience?: Field<number>
  about: Field<string>[]
  requirements: Field<string>[]
  responsibilities: Field<string>[]
  conditions: Field<string>[]
  apply?: Field<Apply>
  closed?: Field<true>
  tags: string[]
  posted_at: Field<string>
  valid_through: Field<string>
  status: JobStatus
  description: { text: string; source: "model" | "template" }
  extractor: string
  /** What the model gave that was dropped (no quote in the post, numbers not in the post...). */
  warnings: string[]
  /** The text of the part of the post this vacancy was taken from. */
  source_text: string
}
