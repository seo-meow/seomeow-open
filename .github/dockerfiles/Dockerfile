# Marketplace showcase: static files behind nginx (non-root, port 8080).
#
# The image only packages files built before `docker build` (the release workflow does it,
# and RELEASE.md shows the same commands for a local build):
#   npm ci && npm run site:build && npm run build -w @seomeow/embed
# The site is built outside Docker on purpose: the "recently added" shelf reads the git history
# of the manifests, and .git is not part of the build context.
#
# Layout inside the image:
#   /                     site/dist (index.html, app.js, tokens.css, styles.css, registry.json, meta.json, llms.txt, fonts/, assets/,
#                         docs/<slug>.html + docs.js, manifests/<id>.yaml, schema/extension.schema.json)
#   /registry/index.json  the catalog for tools and agents (CORS *)
#   /registry/extension.schema.json
#   /embed/iframe.html    iframe page of the embed widget, with /embed/seomeow-embed.js next to it
#   /healthz              200 "ok"
FROM nginxinc/nginx-unprivileged:1.28-alpine

ARG RELEASE=dev
LABEL org.opencontainers.image.title="seomeow-extensions-site" \
      org.opencontainers.image.source="https://github.com/seo-meow/seomeow-open" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${RELEASE}"

COPY .github/dockerfiles/nginx.conf /etc/nginx/conf.d/default.conf
COPY site/dist/ /usr/share/nginx/html/
COPY registry/index.json /usr/share/nginx/html/registry/index.json
COPY registry/schema/extension.schema.json /usr/share/nginx/html/registry/extension.schema.json
COPY packages/embed/dist/iframe.html packages/embed/dist/seomeow-embed.js /usr/share/nginx/html/embed/

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
