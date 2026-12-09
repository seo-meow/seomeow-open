/**
 * demo/custom-domain/: the Alexandr_Palchikov blog on a domain of its own. One run of the
 * custom-domain service against the live blog with the test domain blog.example.test (see
 * data/custom-domain/snapshot.json): the DNS records it asked for, its checks, the edge configs it
 * generated, and the blog's home page opened through its proxy on that domain (a saved picture).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, tabPanel, tabs, writeDemo } from "./kit.js"

const DIR = join(DATA_DIR, "custom-domain")

export function buildCustomDomainDemo(outDir: string, ext: ExtensionManifest): void {
  const s = JSON.parse(readFileSync(join(DIR, "snapshot.json"), "utf8")) as {
    blog: string
    domain: string
    savedAt: string
    records: { cname: string; txt: string }
    steps: { what: string; result: string; detail: string }[]
  }
  const ru: Record<string, string> = {
    "DNS: CNAME blog.example.test -> alexandr-palchikov.seomeow.com": "DNS-запись найдена",
    "Proxy of the service with Host blog.example.test": "Блог отвечает на домене",
    "HTTPS through SeoMeow's edge": "Сертификат на краю SeoMeow",
  }
  const steps = s.steps
    .map((st) => `<li><span class="badge${st.result === "ok" ? "" : " warn"}">${st.result === "ok" ? "Готово" : "Пока нет"}</span> ${escValue(ru[st.what] ?? st.what)}</li>`)
    .join("")
  const configs: [string, string, string][] = [
    ["caddy", "Caddy", "Caddyfile"],
    ["nginx", "nginx", "nginx.conf"],
    ["traefik", "Traefik", "traefik.json"],
  ]
  const body = `<div class="cd"><figure class="browser"><div class="bar"><span class="lock" aria-hidden="true"></span><code>https://${escValue(s.domain)}/</code></div><img src="img/blog-on-domain.jpg" width="1280" height="570" alt="Главная страница блога Aleksandr Palchikov, открытая на домене ${escValue(s.domain)}"></figure><section class="panel side"><h2>Одна запись в DNS</h2><pre>${escValue(s.records.cname)}</pre><ul class="steps">${steps}</ul><p class="hint">Пока край SeoMeow не выдаёт сертификаты для своих доменов, домен работает за твоим сервером с готовым конфигом.</p><details><summary>Конфиг сервера</summary>${tabs(configs.map(([k, n]) => [k, n]), "cfg", "Сервер")}${configs.map(([k, , f], i) => tabPanel("cfg", k, i === 0, `<pre>${escValue(readFileSync(join(DIR, f), "utf8"))}</pre>`)).join("")}</details></section></div>`
  writeDemo(
    outDir,
    {
      ext,
      eyebrow: `${ext.name} · Бета`,
      h1: "Твой блог на твоём домене",
      body,
      css: ".cd{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:var(--space-6);align-items:start}.browser{margin:0;border:1px solid var(--color-border);border-radius:var(--radius-lg);overflow:hidden}.browser img{display:block;width:100%}.bar{display:flex;align-items:center;gap:var(--space-2);padding:var(--space-2) var(--space-3);background:var(--color-bg-subtle);border-bottom:1px solid var(--color-border)}.bar code{font-size:var(--text-sm);color:var(--color-text)}.lock{width:10px;height:12px;border:2px solid var(--color-success);border-radius:2px;flex:none}.steps{list-style:none;padding:0;margin:var(--space-4) 0;display:grid;gap:var(--space-2)}.side pre{margin:0}details summary{cursor:pointer;font-weight:var(--weight-semibold);margin:var(--space-3) 0}details pre{max-height:420px;overflow:auto;font-size:var(--text-xs)}@media (max-width:760px){.cd{grid-template-columns:minmax(0,1fr)}}",
      sources: [
        { label: "Блог Alexandr_Palchikov", href: s.blog, text: `главная открыта через прокси сервиса ${ruDate(s.savedAt)}, снимок обрезан` },
        { label: `Сервис custom-domain: запись DNS, проверки и конфиги из одного запуска на тестовом домене ${s.domain}`, text: "DNS проверен в локальной зоне: тестовым доменом никто не владеет" },
      ],
    },
    [{ from: join(DIR, "blog-on-domain.jpg"), to: "img/blog-on-domain.jpg" }],
  )
}
