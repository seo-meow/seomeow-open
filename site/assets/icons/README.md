# Extension icons

> **What:** one line-icon system for every extension in the catalog. The marketplace, the dashboard and the MCP server reuse these files through the manifest `icon:` field.

Rules:

- 24×24 viewBox, stroke 1.75, round caps and joins, 2px corner radius, no fills except tiny dots.
- Monochrome: `stroke="currentColor"` with `color="#3b82f6"` (SeoMeow blue) as the default, so the file looks right on its own and CSS can recolour it (the site draws it through a CSS mask on a tinted tile, which also gives the dark theme).
- One idea per icon, no text, no brand marks.
- File name = extension id: `site/assets/icons/<id>.svg`, referenced as `icon: site/assets/icons/<id>.svg`.
- No icon? The site shows a monogram tile in the same style.

| | | | | | |
|---|---|---|---|---|---|
| <img src="ads-erid.svg" width="28" alt=""><br>`ads-erid` | <img src="ai-alt.svg" width="28" alt=""><br>`ai-alt` | <img src="audio2text.svg" width="28" alt=""><br>`audio2text` | <img src="avatar.svg" width="28" alt=""><br>`avatar` | <img src="book.svg" width="28" alt=""><br>`book` | <img src="comments.svg" width="28" alt=""><br>`comments` |
| <img src="custom-domain.svg" width="28" alt=""><br>`custom-domain` | <img src="embed.svg" width="28" alt=""><br>`embed` | <img src="indexnow.svg" width="28" alt=""><br>`indexnow` | <img src="is-ai-ready.svg" width="28" alt=""><br>`is-ai-ready` | <img src="llms-txt.svg" width="28" alt=""><br>`llms-txt` | <img src="max-export.svg" width="28" alt=""><br>`max-export` |
| <img src="rss.svg" width="28" alt=""><br>`rss` | <img src="site-sync.svg" width="28" alt=""><br>`site-sync` | <img src="sitemap.svg" width="28" alt=""><br>`sitemap` | <img src="translate.svg" width="28" alt=""><br>`translate` | <img src="youtube-transcript.svg" width="28" alt=""><br>`youtube-transcript` |
