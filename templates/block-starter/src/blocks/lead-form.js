/**
 * "Оставить заявку": a form that posts to this service (never to the blog). In dev the leads go to
 * .data/leads.jsonl; in production to the store you configure (Cloudflare KV binding LEADS).
 * Without a store the form says so and keeps nothing. Leads are personal data: ask for consent,
 * keep them only as long as needed, and do not send them anywhere else.
 */
import { defineBlock } from "../lib/block.js"
import { html } from "../lib/html.js"

const TEXT = {
  ru: {
    title: "Обсудить проект с автором канала",
    lead: "Оставьте контакт, автор ответит в Telegram или на почту.",
    name: "Имя",
    contact: "Telegram или почта",
    message: "Коротко о задаче",
    consent: "Согласен на обработку имени и контакта, чтобы автор канала ответил на заявку",
    send: "Отправить заявку",
    ok: "Заявка отправлена. Автор канала ответит в ближайшее время.",
    unavailable: "Хранилище заявок не настроено: заявка не сохранена.",
    errors: { name: "Укажите имя (до 80 символов)", contact: "Укажите @username или почту", message: "До 1000 символов", consent: "Нужно согласие на обработку данных", rate: "Слишком много заявок, попробуйте через минуту" },
  },
  en: {
    title: "Talk to the channel author",
    lead: "Leave a contact, the author replies in Telegram or by email.",
    name: "Name",
    contact: "Telegram or email",
    message: "Your request in short",
    consent: "I agree that my name and contact are used to answer this request",
    send: "Send",
    ok: "Sent. The channel author will reply soon.",
    unavailable: "Lead storage is not configured: nothing was saved.",
    errors: { name: "Enter a name (up to 80 characters)", contact: "Enter a @username or an email", message: "Up to 1000 characters", consent: "Consent is required", rate: "Too many requests, try again in a minute" },
  },
}

const CONTACT = /^(?:@?[A-Za-z0-9_]{5,32}|[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[A-Za-z]{2,24})$/

/** Pure validation, shared by the server handler and the tests. */
export function validateLead(form) {
  const value = (k) => String(form.get(k) ?? "").trim()
  const lead = { name: value("name"), contact: value("contact"), message: value("message") }
  const errors = {}
  if (!lead.name || lead.name.length > 80) errors.name = true
  if (!CONTACT.test(lead.contact)) errors.contact = true
  if (lead.message.length > 1000) errors.message = true
  if (form.get("consent") !== "yes") errors.consent = true
  return { lead, errors, spam: value("website") !== "" }
}

export default defineBlock({
  id: "lead-form",
  title: { ru: "Форма заявки", en: "Lead form" },
  slots: ["post-bottom", "sidebar", "site-footer"],
  minHeight: 420,

  async submit({ form, store, channel, post }) {
    const { lead, errors, spam } = validateLead(form)
    if (spam) return { ok: true } // bots get the same answer and nothing is stored
    if (Object.keys(errors).length) return { errors, values: lead }
    if (!store) return { unavailable: true, values: lead }
    const saved = await store.add({ ...lead, channel, post: post ?? null, consent: "v1", at: new Date().toISOString() })
    if (saved === "rate") return { errors: { rate: true }, values: lead }
    return { ok: true }
  },

  render({ lang, state = {} }) {
    const t = TEXT[lang] ?? TEXT.ru
    if (state.ok) return html`<div class="sm-card lead-ok" role="status"><p class="sm-title">${t.ok}</p></div>`
    const v = state.values ?? {}
    const e = state.errors ?? {}
    const err = (k) => (e[k] ? html`<span class="lead-err" id="err-${k}">${t.errors[k]}</span>` : "")
    const inv = (k) => (e[k] ? html` aria-invalid="true" aria-describedby="err-${k}"` : "")
    return html`<form class="sm-card lead" method="post" action="" novalidate>
  <p class="sm-title">${t.title}</p>
  <p class="sm-muted">${t.lead}</p>
  ${state.unavailable ? html`<p class="lead-warn" role="alert">${t.unavailable}</p>` : ""}
  ${e.rate ? html`<p class="lead-warn" role="alert">${t.errors.rate}</p>` : ""}
  <label>${t.name}<input name="name" autocomplete="name" maxlength="80" required value="${v.name ?? ""}"${inv("name")}>${err("name")}</label>
  <label>${t.contact}<input name="contact" autocomplete="email" maxlength="256" required value="${v.contact ?? ""}"${inv("contact")}>${err("contact")}</label>
  <label>${t.message}<textarea name="message" rows="3" maxlength="1000"${inv("message")}>${v.message ?? ""}</textarea>${err("message")}</label>
  <label class="lead-hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
  <label class="lead-consent"><input type="checkbox" name="consent" value="yes"${inv("consent")}> <span>${t.consent}</span></label>${err("consent")}
  <button class="sm-btn" type="submit">${t.send}</button>
</form>`
  },

  css: `
.lead{display:flex;flex-direction:column;gap:12px}
.lead p{margin:0}
.lead label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:var(--heading)}
.lead input:not([type=checkbox]),.lead textarea{height:40px;padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:400 16px/1.4 inherit;font-family:inherit}
.lead textarea{height:auto;resize:vertical}
.lead [aria-invalid=true]{border-color:var(--err)}
.lead .lead-consent{flex-direction:row;align-items:flex-start;gap:8px;font-weight:400;color:var(--muted)}
.lead .lead-consent input{margin-top:3px;width:18px;height:18px;flex:none}
.lead-err{color:var(--err);font-weight:400;font-size:13px}
.lead-warn{padding:8px 12px;border-radius:8px;background:var(--err-soft);color:var(--err);font-size:14px}
.lead-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.lead .sm-btn{align-self:flex-start}
.lead-ok{background:var(--ok-soft);border-color:transparent}
.lead-ok .sm-title{color:var(--ok);margin:0}
`,
})
