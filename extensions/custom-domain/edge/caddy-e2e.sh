#!/bin/sh
# Caddy with on-demand TLS in front of the live blog, on this machine, in Docker.
#
#   1. an installation for blog.example.test whose DNS check passed against a local DNS zone
#      (test/e2e/setup.ts; nobody's real DNS is touched), and the domain service with /ask on :8797
#   2. the generated Caddyfile (npm run edge -- caddy) with Caddy's internal CA instead of Let's Encrypt
#   3. Caddy in Docker on 127.0.0.1:8443: a certificate is issued on the first handshake for
#      blog.example.test only because /ask says 200; other.example.test gets no certificate
#   4. the blog through Caddy (curl --resolve), the HTTPS probe with Caddy's root CA
#   5. npm run disable -> /ask 404, regenerated Caddyfile + caddy reload -> 421
#
# Needs Docker (DOCKER_HOST is honoured) and network access to <channel>.seomeow.com.
# Output: out/caddy-e2e/. Usage: sh edge/caddy-e2e.sh [blog URL]
set -eu
cd "$(dirname "$0")/.."
BLOG=${1:-https://alexandr-palchikov.seomeow.com}
DOMAIN=blog.example.test
OUT=out/caddy-e2e
NAME=seomeow-cd-caddy-e2e
IMAGE=caddy:2.10.2-alpine
rm -rf "$OUT" && mkdir -p "$OUT/conf"
export SEOMEOW_CUSTOM_DOMAIN_STATE="$PWD/$OUT/state.json"
export SEOMEOW_CUSTOM_DOMAIN_BLOG="$BLOG"
TSX="npx --no-install tsx --conditions=source"
# How a container reaches this machine: host.lima.internal on colima, host.docker.internal elsewhere.
if [ -z "${SEOMEOW_E2E_HOST:-}" ]; then
  if docker run --rm "$IMAGE" getent hosts host.lima.internal >/dev/null 2>&1; then SEOMEOW_E2E_HOST=host.lima.internal; else SEOMEOW_E2E_HOST=host.docker.internal; fi
fi
ADD_HOST="--add-host host.docker.internal:host-gateway"
# The blog host has two A records and on 2026-12-01 one of them accepted TCP but never finished TLS
# from this network (and from the Docker VM). Caddy dials one address per request, so the container
# gets the first address that answers, like the edge would reach the blog over its internal network.
TARGET="$(printf '%s' "$BLOG" | sed -E 's#^https?://##; s#/.*$##')"
for ip in $(dig +short A "$TARGET" 2>/dev/null || true); do
  if curl -s -o /dev/null -m 6 --resolve "$TARGET:443:$ip" "https://$TARGET/api/v1/channel"; then ADD_HOST="$ADD_HOST --add-host $TARGET:$ip"; echo "upstream $TARGET pinned to $ip"; break; fi
done

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  [ -n "${SVC:-}" ] && kill "$SVC" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# The service must be reachable from the container ($SEOMEOW_E2E_HOST), so it listens on all interfaces for the test.
$TSX test/e2e/setup.ts --state "$SEOMEOW_CUSTOM_DOMAIN_STATE" --domain "$DOMAIN" --blog "$BLOG" --host 0.0.0.0 --port 8797 >"$OUT/service.log" 2>&1 &
SVC=$!
for i in $(seq 1 60); do curl -fsS http://127.0.0.1:8797/healthz >/dev/null 2>&1 && break; sleep 0.5; done
cat "$OUT/service.log"

$TSX src/cli.ts edge caddy --issuer internal --ask "http://$SEOMEOW_E2E_HOST:8797/ask" >"$OUT/conf/Caddyfile"
docker run -d --name "$NAME" $ADD_HOST -p 127.0.0.1:8443:443 \
  -v "$PWD/$OUT/conf:/etc/caddy" "$IMAGE" >/dev/null
for i in $(seq 1 60); do docker logs "$NAME" 2>&1 | grep -q "serving initial configuration" && break; sleep 0.5; done

echo "== 1. $DOMAIN through Caddy (certificate on demand)"
curl -sS -k --resolve "$DOMAIN:8443:127.0.0.1" "https://$DOMAIN:8443/" -o "$OUT/home.html" -D "$OUT/home.headers" -w "status %{http_code}, %{size_download} bytes\n" | tee "$OUT/result.txt"
grep -i -E "^(strict-transport-security|via|x-powered-by):" "$OUT/home.headers" | tee -a "$OUT/result.txt"
printf "title: %s\n" "$(grep -o '<title[^>]*>[^<]*</title>' "$OUT/home.html" | head -1)" | tee -a "$OUT/result.txt"
printf "canonical (still the subdomain, see README): %s\n" "$(grep -o '<link rel="canonical" href="[^"]*"' "$OUT/home.html" | head -1)" | tee -a "$OUT/result.txt"

echo "== 2. certificate Caddy issued for $DOMAIN" | tee -a "$OUT/result.txt"
docker cp "$NAME:/data/caddy/pki/authorities/local/root.crt" "$OUT/caddy-root.crt" >/dev/null
echo | openssl s_client -connect 127.0.0.1:8443 -servername "$DOMAIN" 2>/dev/null | openssl x509 -noout -subject -issuer -ext subjectAltName 2>/dev/null | tee -a "$OUT/result.txt"

echo "== 3. HTTPS probe with Caddy's root CA (a real certificate check)" | tee -a "$OUT/result.txt"
$TSX src/cli.ts probe --probe-origin https://127.0.0.1:8443 --probe-ca "$OUT/caddy-root.crt" | tee -a "$OUT/result.txt" || true

echo "== 4. other.example.test: not verified, so /ask says 404 and Caddy issues no certificate" | tee -a "$OUT/result.txt"
if curl -sS -k --resolve "other.example.test:8443:127.0.0.1" "https://other.example.test:8443/" -o /dev/null -w "status %{http_code}\n" >>"$OUT/result.txt" 2>"$OUT/other.err"; then
  echo "UNEXPECTED: other.example.test got an answer" | tee -a "$OUT/result.txt"; exit 1
else
  echo "refused: $(tr -d '\n' <"$OUT/other.err")" | tee -a "$OUT/result.txt"
fi

echo "== 5. off: /ask and the regenerated Caddyfile" | tee -a "$OUT/result.txt"
$TSX src/cli.ts disable | tee -a "$OUT/result.txt"
echo "ask $DOMAIN -> $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8797/ask?domain=$DOMAIN")" | tee -a "$OUT/result.txt"
$TSX src/cli.ts edge caddy --issuer internal --ask "http://$SEOMEOW_E2E_HOST:8797/ask" >"$OUT/conf/Caddyfile"
docker exec "$NAME" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1
curl -sS -k --resolve "$DOMAIN:8443:127.0.0.1" "https://$DOMAIN:8443/" -o "$OUT/after-disable.txt" -w "after disable: status %{http_code}\n" | tee -a "$OUT/result.txt"

echo "== caddy log (ask calls)" >>"$OUT/result.txt"
grep -E "ask|obtain|certificate" "$OUT/service.log" >>"$OUT/result.txt" || true
docker logs "$NAME" >"$OUT/caddy.log" 2>&1
echo "saved: $OUT"
