#!/bin/sh
# The generated Traefik dynamic config (npm run edge -- traefik) in a real Traefik v3, in Docker,
# in front of the live blog. SeoMeow's edge is Traefik, so this checks the config the team would load:
# the router for the verified domain, Host rewritten to <channel>.seomeow.com (passHostHeader: false),
# HSTS without includeSubDomains, /dashboard sent to the subdomain, an unknown host gets 404.
# Traefik reads the config from the domain service (HTTP provider, GET /edge/traefik every 2 s), so
# turning the installation off removes the router without touching Traefik.
#
# Not covered here: the certificate. The config names certResolver "letsencrypt", which only the real
# edge has; locally Traefik answers with its default certificate, so curl runs with -k.
# Output: out/traefik-e2e/. Usage: sh edge/traefik-e2e.sh [blog URL]
set -eu
cd "$(dirname "$0")/.."
BLOG=${1:-https://alexandr-palchikov.seomeow.com}
DOMAIN=blog.example.test
OUT=out/traefik-e2e
NAME=seomeow-cd-traefik-e2e
IMAGE=traefik:v3.5.3
rm -rf "$OUT" && mkdir -p "$OUT"
export SEOMEOW_CUSTOM_DOMAIN_STATE="$PWD/$OUT/state.json"
export SEOMEOW_CUSTOM_DOMAIN_BLOG="$BLOG"
TSX="npx --no-install tsx --conditions=source"
if [ -z "${SEOMEOW_E2E_HOST:-}" ]; then
  if docker run --rm alpine:3.20 getent hosts host.lima.internal >/dev/null 2>&1; then SEOMEOW_E2E_HOST=host.lima.internal; else SEOMEOW_E2E_HOST=host.docker.internal; fi
fi
cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  [ -n "${SVC:-}" ] && kill "$SVC" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

TARGET="$(printf '%s' "$BLOG" | sed -E 's#^https?://##; s#/.*$##')"
ADD_HOST="--add-host host.docker.internal:host-gateway"
for ip in $(dig +short A "$TARGET" 2>/dev/null || true); do
  if curl -s -o /dev/null -m 6 --resolve "$TARGET:443:$ip" "https://$TARGET/api/v1/channel"; then ADD_HOST="$ADD_HOST --add-host $TARGET:$ip"; echo "upstream $TARGET pinned to $ip"; break; fi
done

$TSX test/e2e/setup.ts --state "$SEOMEOW_CUSTOM_DOMAIN_STATE" --domain "$DOMAIN" --blog "$BLOG" --host 0.0.0.0 --port 8798 >"$OUT/service.log" 2>&1 &
SVC=$!
for i in $(seq 1 60); do curl -fsS http://127.0.0.1:8798/healthz >/dev/null 2>&1 && break; sleep 0.5; done
cat "$OUT/service.log"
curl -fsS http://127.0.0.1:8798/edge/traefik >"$OUT/dynamic.live.json"

docker run -d --name "$NAME" $ADD_HOST -p 127.0.0.1:9443:443 "$IMAGE" \
  --entrypoints.websecure.address=:443 --providers.http.endpoint="http://$SEOMEOW_E2E_HOST:8798/edge/traefik" --providers.http.pollInterval=2s --log.level=INFO >/dev/null
for i in $(seq 1 60); do curl -sk -o /dev/null --resolve "$DOMAIN:9443:127.0.0.1" "https://$DOMAIN:9443/" && break; sleep 0.5; done

echo "== 1. $DOMAIN through Traefik" | tee "$OUT/result.txt"
curl -sS -k --resolve "$DOMAIN:9443:127.0.0.1" "https://$DOMAIN:9443/" -o "$OUT/home.html" -D "$OUT/home.headers" -w "status %{http_code}, %{size_download} bytes\n" | tee -a "$OUT/result.txt"
grep -i -E "^(strict-transport-security|via|x-powered-by):" "$OUT/home.headers" | tee -a "$OUT/result.txt"
printf "title: %s\n" "$(grep -o '<title[^>]*>[^<]*</title>' "$OUT/home.html" | head -1)" | tee -a "$OUT/result.txt"
echo "== 2. /api/v1/channel (the backend found the channel, so Host was rewritten)" | tee -a "$OUT/result.txt"
curl -sS -k --resolve "$DOMAIN:9443:127.0.0.1" "https://$DOMAIN:9443/api/v1/channel" | grep -o '"baseLink":"[^"]*"' | tee -a "$OUT/result.txt"
echo "== 3. /dashboard/extensions" | tee -a "$OUT/result.txt"
curl -sS -k --resolve "$DOMAIN:9443:127.0.0.1" "https://$DOMAIN:9443/dashboard/extensions" -o /dev/null -w "status %{http_code} -> %{redirect_url}\n" | tee -a "$OUT/result.txt"
echo "== 4. other.example.test" | tee -a "$OUT/result.txt"
curl -sS -k --resolve "other.example.test:9443:127.0.0.1" "https://other.example.test:9443/" -o /dev/null -w "status %{http_code}\n" | tee -a "$OUT/result.txt"
echo "== 5. off: the service drops the router, Traefik picks it up on the next poll" | tee -a "$OUT/result.txt"
$TSX src/cli.ts disable | tee -a "$OUT/result.txt"
for i in $(seq 1 30); do [ "$(curl -sk -o /dev/null -w '%{http_code}' --resolve "$DOMAIN:9443:127.0.0.1" "https://$DOMAIN:9443/")" = 404 ] && break; sleep 0.5; done
curl -sS -k --resolve "$DOMAIN:9443:127.0.0.1" "https://$DOMAIN:9443/" -o /dev/null -w "after disable: status %{http_code}\n" | tee -a "$OUT/result.txt"
docker logs "$NAME" >"$OUT/traefik.log" 2>&1
echo "saved: $OUT"
