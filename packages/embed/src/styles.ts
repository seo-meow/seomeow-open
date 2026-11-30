/** Shadow DOM styles. Override from the page with CSS custom properties on `seomeow-feed`. */
export const STYLES = `
:host{--sm-bg:var(--seomeow-bg,#fff);--sm-fg:var(--seomeow-fg,#16181d);--sm-muted:var(--seomeow-muted,#5f6673);--sm-border:var(--seomeow-border,#e3e6eb);--sm-accent:var(--seomeow-accent,#1d6fb8);--sm-accent-fg:var(--seomeow-accent-fg,#fff);--sm-radius:var(--seomeow-radius,12px);display:block;font-family:var(--seomeow-font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);color:var(--sm-fg);line-height:1.45}
:host([theme=dark]){--sm-bg:var(--seomeow-bg,#17191e);--sm-fg:var(--seomeow-fg,#eceef2);--sm-muted:var(--seomeow-muted,#a0a7b4);--sm-border:var(--seomeow-border,#2c3038);--sm-accent:var(--seomeow-accent,#4ea4e6);--sm-accent-fg:var(--seomeow-accent-fg,#0b1220)}
@media (prefers-color-scheme:dark){:host([theme=auto]){--sm-bg:var(--seomeow-bg,#17191e);--sm-fg:var(--seomeow-fg,#eceef2);--sm-muted:var(--seomeow-muted,#a0a7b4);--sm-border:var(--seomeow-border,#2c3038);--sm-accent:var(--seomeow-accent,#4ea4e6);--sm-accent-fg:var(--seomeow-accent-fg,#0b1220)}}
*{box-sizing:border-box}
.feed{background:var(--sm-bg);border:1px solid var(--sm-border);border-radius:var(--sm-radius);padding:16px}
.head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.avatar{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none}
.who{display:flex;flex-direction:column;min-width:0;flex:1 1 160px}
.name{font-weight:600;color:inherit;text-decoration:none;overflow-wrap:anywhere}
.meta,.date{color:var(--sm-muted);font-size:.85em}
.subscribe{background:var(--sm-accent);color:var(--sm-accent-fg);border-radius:999px;padding:6px 14px;font-size:.9em;font-weight:600;text-decoration:none;white-space:nowrap}
.list{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.card{display:flex;gap:12px;border-top:1px solid var(--sm-border);padding-top:12px}
.cover{width:96px;height:72px;object-fit:cover;border-radius:calc(var(--sm-radius) - 4px);flex:none;background:var(--sm-border)}
.body{min-width:0}
.title{font-size:1em;margin:2px 0 4px;font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.link{color:inherit;text-decoration:none}
.link:hover,.name:hover,.all:hover{text-decoration:underline}
.desc{margin:0;color:var(--sm-muted);font-size:.92em;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.foot{margin-top:12px;border-top:1px solid var(--sm-border);padding-top:10px}
.all{color:var(--sm-accent);text-decoration:none;font-weight:600;font-size:.92em}
.status{margin:0;padding:12px;color:var(--sm-muted);background:var(--sm-bg);border:1px solid var(--sm-border);border-radius:var(--sm-radius)}
a:focus-visible{outline:2px solid var(--sm-accent);outline-offset:2px;border-radius:4px}
@media (max-width:420px){.cover{width:72px;height:56px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`
