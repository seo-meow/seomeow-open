#!/bin/sh
# End-to-end check of the WordPress receiver on a real WordPress in Docker:
# MariaDB + WordPress 6 (PHP 8.3) + WP-CLI, the plugin mounted and activated, then the site-sync
# service delivers the offline demo blog (test/fixtures) to /wp-json/seomeow/v1/webhook and the
# script checks the WordPress posts with WP-CLI. Needs Docker; nothing leaves this machine except
# image pulls. Usage (from extensions/site-sync): npm run test:wordpress
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
EXT=$(cd "$HERE/../../.." && pwd)
PORT=${SEOMEOW_WP_PORT:-8088}
NET=seomeow-ss-wp
SECRET="whsec_wp_e2e_$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
OUT=${SEOMEOW_WP_OUT:-$EXT/out/wordpress}
mkdir -p "$OUT"

# Docker Desktop and colima share only some host folders with their VM (colima: $HOME by default, not
# /tmp or /private/tmp). A checkout outside $HOME would mount as an empty folder and WordPress would
# say "plugin could not be found", so the plugin is copied under $HOME first in that case.
PLUGIN="$EXT/receivers/wordpress/seomeow-site-sync"
case "$PLUGIN" in
  "$HOME"/*) ;;
  *)
    COPY=${SEOMEOW_WP_PLUGIN_COPY:-$HOME/.cache/seomeow-site-sync-wp}
    rm -rf "$COPY" && mkdir -p "$COPY" && cp -R "$PLUGIN" "$COPY/"
    echo "checkout is outside \$HOME: plugin copied to $COPY for the Docker mount"
    PLUGIN="$COPY/seomeow-site-sync"
    ;;
esac

cleanup() { docker rm -f ss-wp ss-db >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker network create $NET >/dev/null
docker run -d --name ss-db --network $NET -e MARIADB_ROOT_PASSWORD=root -e MARIADB_DATABASE=wp -e MARIADB_USER=wp -e MARIADB_PASSWORD=wp mariadb:11 >/dev/null
DBENV="-e WORDPRESS_DB_HOST=ss-db -e WORDPRESS_DB_USER=wp -e WORDPRESS_DB_PASSWORD=wp -e WORDPRESS_DB_NAME=wp"
EXTRA="define('SEOMEOW_SITE_SYNC_SECRET', '$SECRET');"
# shellcheck disable=SC2086
docker run -d --name ss-wp --network $NET -p 127.0.0.1:$PORT:80 $DBENV -e WORDPRESS_CONFIG_EXTRA="$EXTRA" \
  -v "$PLUGIN:/var/www/html/wp-content/plugins/seomeow-site-sync:ro" \
  wordpress:6-php8.3-apache >/dev/null

# shellcheck disable=SC2086
wp() { docker run --rm --network $NET --volumes-from ss-wp --user 33:33 -e HOME=/tmp $DBENV -e WORDPRESS_CONFIG_EXTRA="$EXTRA" wordpress:cli-php8.3 wp "$@"; }
i=0
until wp db query "SELECT 1" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 60 ] && { echo "WordPress did not start"; exit 1; }; sleep 2; done
wp core install --url="http://127.0.0.1:$PORT" --title="site-sync e2e" --admin_user=admin --admin_password=admin --admin_email=admin@example.com --skip-email >/dev/null
wp rewrite structure '/%postname%/' >/dev/null
if ! wp plugin activate seomeow-site-sync; then
  echo "FAILED: the plugin is not visible inside the container. Docker must be able to mount $PLUGIN"
  echo "(colima and Docker Desktop share \$HOME by default; set SEOMEOW_WP_PLUGIN_COPY to a shared folder)"
  exit 1
fi
docker exec ss-wp php -l /var/www/html/wp-content/plugins/seomeow-site-sync/seomeow-site-sync.php

cd "$EXT"
if ! SEOMEOW_WP_URL="http://127.0.0.1:$PORT" SEOMEOW_SITE_SYNC_SECRET="$SECRET" npx tsx --conditions=source receivers/wordpress/test/e2e.ts > "$OUT/e2e.log" 2>&1; then
  cat "$OUT/e2e.log"; echo "FAILED: WordPress e2e"; exit 1
fi
cat "$OUT/e2e.log"
wp post list --post_type=post --post_status=any --fields=ID,post_name,post_title,post_status --format=table | tee "$OUT/wp-posts.txt"
wp post list --post_type=post --post_status=any --meta_key=_seomeow_post_id --format=count | awk '{print "posts with _seomeow_post_id: " $0}' | tee -a "$OUT/wp-posts.txt"
echo "OK: WordPress receiver end to end; logs in $OUT"
