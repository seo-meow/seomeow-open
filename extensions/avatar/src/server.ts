/**
 * A private local chat page over the service: `npm run serve`, then http://127.0.0.1:8790.
 * Private by default: it listens on 127.0.0.1 only and answers only requests whose Host header is
 * that address (no other machine can reach it, and a web page cannot rebind a domain to it).
 * The page draws every answer with textContent, never as HTML: post texts and model answers are
 * untrusted. Off: every API call is 403 with the reason, nothing is fetched.
 */
import { existsSync, readFileSync } from "node:fs"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { join } from "node:path"

import { AvatarService, BlogError, ExtensionOffError, NotBuiltError } from "./service.js"
import { SettingsError } from "./state.js"

const MAX_BODY = 4096

function send(res: ServerResponse, status: number, body: string, type = "application/json; charset=utf-8"): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" })
  res.end(body)
}

const json = (res: ServerResponse, status: number, v: unknown) => send(res, status, JSON.stringify(v))

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > MAX_BODY) throw new SettingsError("request body too large")
    chunks.push(c as Buffer)
  }
  return Buffer.concat(chunks).toString("utf8")
}

export function chatPage(blog: string): string {
  const b = blog.replace(/[<>&"]/g, "")
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Аватар канала</title><style>
:root{--bg:#fff;--fg:#1d1d1f;--mut:#6b6b70;--line:#e5e5ea;--acc:#2f6fed;--card:#f6f6f8}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--fg:#f2f2f5;--mut:#a0a0a8;--line:#2c2c30;--acc:#7aa2ff;--card:#1d1d21}}
body{background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,sans-serif;max-width:760px;margin:0 auto;padding:24px 16px}
form{display:flex;gap:8px}input{flex:1;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg)}
button{font:inherit;padding:10px 16px;border:0;border-radius:8px;background:var(--acc);color:#fff;cursor:pointer}
.mut{color:var(--mut);font-size:14px}.ans{white-space:pre-wrap;background:var(--card);border-radius:10px;padding:14px;margin-top:16px}
ol{padding-left:20px}a{color:var(--acc)}
</style></head><body>
<h1>Аватар канала</h1>
<p class="mut">${b}. Приватно: страница открыта только на этом компьютере. Ответ строится только по постам канала, со ссылками на них. <a href="/report">Разбор канала</a></p>
<form id="f"><input id="q" maxlength="1000" placeholder="Вопрос о канале, например: как продвигать блог?" autofocus><button>Спросить</button></form>
<div id="out"></div>
<script>
const out=document.getElementById("out")
function el(t,txt,cls){const e=document.createElement(t);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e}
document.getElementById("f").addEventListener("submit",async(ev)=>{ev.preventDefault();const q=document.getElementById("q").value.trim();if(!q)return
out.replaceChildren(el("p","Ищу в постах...","mut"))
try{const r=await fetch("/api/ask",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({question:q})});const d=await r.json()
if(!r.ok){out.replaceChildren(el("p",d.error||("HTTP "+r.status),"ans"));return}
const box=el("div",undefined,"ans");box.append(el("div",d.answer))
const meta={model:"Ответ модели, проверен: источники из найденных постов, цитаты дословно.",retrieval:"Без ответа модели: самые подходящие посты.","no-match":"Совпадений нет."}[d.mode]||""
box.append(el("p",meta+" Провайдер: "+d.provider+(d.note?" ("+d.note+")":""),"mut"))
if(d.sources&&d.sources.length){const ol=el("ol");for(const s of d.sources){const li=el("li");const a=el("a",s.title);if(/^https?:\\/\\//.test(s.url))a.href=s.url;a.target="_blank";a.rel="noopener";li.append(a,el("span"," "+s.date,"mut"));ol.append(li)}box.append(el("p","Источники:"),ol)}
out.replaceChildren(box)}catch(e){out.replaceChildren(el("p","Ошибка: "+e.message,"ans"))}})
</script></body></html>`
}

export function startServer(service: AvatarService, opts: { blog: string; port: number; reportPath: string }): Promise<Server> {
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`])
  const server = createServer(async (req, res) => {
    try {
      if (!allowedHosts.has(req.headers.host ?? "")) return json(res, 421, { error: "this page answers only on 127.0.0.1" })
      const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname
      if (req.method === "GET" && path === "/") return send(res, 200, chatPage(opts.blog), "text/html; charset=utf-8")
      if (req.method === "GET" && path === "/report") {
        if (!existsSync(opts.reportPath)) return send(res, 404, "Разбора ещё нет: npm run report", "text/plain; charset=utf-8")
        return send(res, 200, readFileSync(opts.reportPath, "utf8"), "text/html; charset=utf-8")
      }
      if (req.method === "POST" && path === "/api/ask") {
        if (!/^application\/json/.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "JSON only" })
        let body: { question?: unknown; k?: unknown }
        try {
          body = JSON.parse(await readBody(req)) as typeof body
        } catch (e) {
          return json(res, 400, { error: e instanceof SettingsError ? e.message : "not JSON" })
        }
        if (typeof body.question !== "string") return json(res, 400, { error: "question: a string" })
        const k = typeof body.k === "number" && Number.isInteger(body.k) && body.k >= 1 && body.k <= 12 ? body.k : 8
        return json(res, 200, await service.ask(body.question, k))
      }
      return json(res, 404, { error: "not found" })
    } catch (e) {
      if (e instanceof ExtensionOffError || e instanceof NotBuiltError) return json(res, 403, { error: e.message })
      if (e instanceof SettingsError) return json(res, 400, { error: e.message })
      if (e instanceof BlogError) return json(res, 502, { error: e.message })
      return json(res, 500, { error: (e as Error).message })
    }
  })
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(opts.port, "127.0.0.1", () => resolve(server))
  })
}

export const defaultReportPath = (outDir: string) => join(outDir, "report.html")
