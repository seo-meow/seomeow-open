/**
 * schema.org JobPosting for a vacancy page (Google for Jobs). Built only from the fields the post
 * gave: no field is filled in to please Google. What Google needs and the post does not say is
 * listed by `googleGaps`, so the owner sees why a vacancy will not show in Google's job search.
 * A stale vacancy keeps its JobPosting with validThrough in the past (Google's rule for expired
 * postings: a past validThrough, or no markup) and its page carries noindex; a vacancy the post
 * itself closes gets no JobPosting at all.
 */
import { displayTitle, formatRu, salaryText } from "./jobs.js"
import type { Job } from "./types.js"

export interface PortalInfo {
  channelName: string
  /** The blog: https://<channel>.seomeow.com */
  blog: string
  /** Where the portal lives: absolute URLs of its pages are built on it. */
  publicBase: string
}

const trim = (s: string) => s.replace(/\/+$/, "")
export const jobPath = (id: string) => `vacancy/${encodeURIComponent(id)}/`
export const jobUrl = (p: PortalInfo, id: string) => `${trim(p.publicBase)}/${jobPath(id)}`

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

/** The description Google shows: HTML from the description and the lists, all from the post. */
export function htmlDescription(j: Job): string {
  const list = (title: string, items: { value: string }[]) => (items.length ? `<p><strong>${title}</strong></p><ul>${items.map((i) => `<li>${esc(i.value)}</li>`).join("")}</ul>` : "")
  return `<p>${esc(j.description.text)}</p>${list("Обязанности", j.responsibilities)}${list("Требования", j.requirements)}${list("Условия", j.conditions)}`
}

const EMPLOYMENT = { FULL_TIME: "FULL_TIME", PART_TIME: "PART_TIME", CONTRACTOR: "CONTRACTOR", INTERN: "INTERN", TEMPORARY: "TEMPORARY" } as const

export function jobPostingLd(j: Job, p: PortalInfo): Record<string, unknown> | null {
  if (j.status === "closed") return null
  const ld: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: displayTitle(j),
    description: htmlDescription(j),
    datePosted: j.posted_at.value,
    validThrough: j.valid_through.value,
    url: jobUrl(p, j.id),
    identifier: { "@type": "PropertyValue", name: p.channelName, value: j.id },
    directApply: false,
  }
  if (j.company) ld.hiringOrganization = { "@type": "Organization", name: j.company.value }
  if (j.city) {
    ld.jobLocation = { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: j.city.value, ...(j.country ? { addressCountry: j.country.value } : {}) } }
  }
  if (j.format?.value === "REMOTE") {
    ld.jobLocationType = "TELECOMMUTE"
    if (j.country && !j.city) ld.applicantLocationRequirements = { "@type": "Country", name: j.country.value }
  }
  if (j.employment) ld.employmentType = EMPLOYMENT[j.employment.value]
  const s = j.salary?.value
  if (s?.currency && (s.min !== undefined || s.max !== undefined)) {
    const value: Record<string, unknown> = { "@type": "QuantitativeValue", unitText: s.period }
    if (s.min !== undefined && s.max !== undefined && s.min === s.max) value.value = s.min
    else {
      if (s.min !== undefined) value.minValue = s.min
      if (s.max !== undefined) value.maxValue = s.max
    }
    ld.baseSalary = { "@type": "MonetaryAmount", currency: s.currency, value }
  }
  if (j.level) ld.experienceRequirements = j.level.value
  else if (j.experience && j.experience.value > 0) ld.experienceRequirements = { "@type": "OccupationalExperienceRequirements", monthsOfExperience: j.experience.value * 12 }
  if (j.requirements.length) ld.qualifications = j.requirements.map((r) => r.value).join("; ")
  if (j.responsibilities.length) ld.responsibilities = j.responsibilities.map((r) => r.value).join("; ")
  if (j.conditions.length) ld.jobBenefits = j.conditions.map((r) => r.value).join("; ")
  return ld
}

/** What Google for Jobs requires and this vacancy does not have (empty = eligible as far as the markup goes). */
export function googleGaps(j: Job): string[] {
  if (j.status !== "open") return [j.status === "closed" ? "вакансия закрыта" : "срок вакансии вышел"]
  const gaps: string[] = []
  if (!j.title) gaps.push("должность")
  if (!j.company) gaps.push("компания (hiringOrganization)")
  const remote = j.format?.value === "REMOTE"
  if (!j.city && !(remote && j.country)) gaps.push(remote ? "страна для удалённой работы (applicantLocationRequirements)" : "город (jobLocation)")
  return gaps
}

/** JSON for a <script> tag: "<" escaped so a value cannot close the tag. */
export function ldScript(ld: Record<string, unknown>): string {
  return `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`
}

/** A one-line summary for lists and llms.txt. */
export function oneLine(j: Job): string {
  return [j.company?.value, j.city?.value, j.format ? formatRu(j.format.value) : "", j.salary ? salaryText(j.salary.value) : ""].filter(Boolean).join(", ")
}
