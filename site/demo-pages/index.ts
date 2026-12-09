/**
 * The "See an example" pages built from saved public data of the Alexandr_Palchikov blog, one
 * builder per extension. Each one writes demo/<id>/ (index.html, kit.js, saved pictures).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { buildAdsEridDemo } from "./ads-erid.js"
import { buildAiAltDemo } from "./ai-alt.js"
import { buildAudio2textDemo } from "./audio2text.js"
import { buildCustomDomainDemo } from "./custom-domain.js"
import { buildIndexNowDemo } from "./indexnow.js"
import { KIT_DIR } from "./kit.js"
import { buildRssDemo } from "./rss.js"
import { buildSiteSyncDemo } from "./site-sync.js"
import { buildTranslateDemo } from "./translate.js"

type Builder = (outDir: string, ext: ExtensionManifest) => void

export const DEMO_PAGES: Record<string, Builder> = {
  translate: buildTranslateDemo,
  rss: buildRssDemo,
  "ai-alt": buildAiAltDemo,
  "ads-erid": buildAdsEridDemo,
  indexnow: buildIndexNowDemo,
  "site-sync": buildSiteSyncDemo,
  audio2text: buildAudio2textDemo,
  "custom-domain": buildCustomDomainDemo,
}

export function buildDemoPages(demoDir: string): string[] {
  const index = JSON.parse(readFileSync(join(KIT_DIR, "..", "..", "registry", "index.json"), "utf8")) as { extensions: ExtensionManifest[] }
  const built: string[] = []
  for (const [id, build] of Object.entries(DEMO_PAGES)) {
    const ext = index.extensions.find((e) => e.id === id)
    if (!ext) throw new Error(`demo page ${id}: no such extension in registry/index.json`)
    build(join(demoDir, id), ext)
    built.push(id)
  }
  return built
}
