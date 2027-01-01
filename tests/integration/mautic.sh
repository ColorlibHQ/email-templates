#!/usr/bin/env bash
# Disposable Mautic API on a shared loopback interface. Never load a .env file.
set -euo pipefail
cd "$(dirname "$0")/../.."

mariadb_image=mariadb:11.4@sha256:a106fece95d9c406df814614fb6c7922df0687a04b38810c794223e12758eca0
mautic_image=mautic/mautic:7.2.4-apache@sha256:b163d05f9e87abff2696a948d23197699acaac0593a1a5cd9ca02ca872a2cb99
browser_image=mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27

containers=()
cleanup() {
  if (( ${#containers[@]} )); then
    docker rm --force --volumes "${containers[@]}" >/dev/null
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

start() {
  last=$(docker run --quiet --detach --no-healthcheck "$@")
  containers+=("$last")
}

echo 'Starting isolated Mautic integration'
db_password=$(openssl rand -hex 24)
password=$(openssl rand -hex 24)
url=http://127.0.0.1
start --network none --tmpfs /var/lib/mysql -e MARIADB_DATABASE=workbench \
  -e MARIADB_USER=workbench -e MARIADB_PASSWORD="$db_password" \
  -e MARIADB_ROOT_PASSWORD="$(openssl rand -hex 24)" "$mariadb_image" --bind-address=127.0.0.1
db=$last
network="container:$db"
sql() {
  docker exec -i "$db" sh -ec 'MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb -h 127.0.0.1 -u workbench --batch --skip-column-names workbench'
}
for ((i=0; i<60; i++)); do
  if sql <<< 'SELECT 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
sql <<< 'SELECT 1' >/dev/null

# Override the entrypoint. No cron, worker, supervisor or SMTP daemon.
start --network "$network" --entrypoint sh --workdir /var/www/html \
  -e MAUTIC_MAILER_DSN=null://null -e MAUTIC_MESSENGER_DSN_EMAIL=sync:// "$mautic_image" -ec '
    echo "Listen 127.0.0.1:80" > /etc/apache2/ports.conf
    echo "ServerName 127.0.0.1" >> /etc/apache2/apache2.conf
    echo "sendmail_path = /bin/false" > /usr/local/etc/php/conf.d/no-mail.ini
    exec apache2-foreground'
api=$last
docker exec -i --user www-data -e DB_PASSWORD="$db_password" -e ADMIN_PASSWORD="$password" \
  -e SITE_URL="$url" "$api" sh -es <<'SH'
php -r '
  $parameters = [
    "db_host" => "127.0.0.1", "db_port" => 3306, "db_name" => "workbench",
    "db_user" => "workbench", "db_password" => getenv("DB_PASSWORD"),
    "api_enabled" => true, "api_enable_basic_auth" => true, "cookie_secure" => false,
    "mailer_dsn" => "null://null", "mailer_from_email" => "studio@example.test",
  ];
  file_put_contents("config/local.php", "<?php\n\$parameters = ".var_export($parameters, true).";\n");'
php bin/console mautic:install --no-interaction --force --db_driver=pdo_mysql \
  --admin_username=workbench --admin_email=fixture@example.test --admin_password="$ADMIN_PASSWORD" "$SITE_URL"
php bin/console cache:clear --no-warmup
php -r '
  require "config/local.php";
  if ($parameters["mailer_dsn"] !== "null://null" || !is_writable("docroot/media/images")) exit(1);'
curl -fsS --max-time 60 -u "workbench:$ADMIN_PASSWORD" "$SITE_URL/api/emails" |
  php -r 'exit((json_decode(stream_get_contents(STDIN), true)["emails"] ?? null) === [] ? 0 : 1);'
SH

verify() {
  local count
  count=$(sql < tests/integration/mautic.sql)
  if [[ "$count" != "$1" ]]; then
    echo "Expected $1 Mautic templates, found $count" >&2
    exit 1
  fi
}
verify 0

# Copy only the gallery, test scripts and pure-JS dependencies, with no host mounts.
start --network "$network" --init --shm-size=512m --workdir /workbench "$browser_image" sleep infinity
runner=$last
COPYFILE_DISABLE=1 tar --no-xattrs -cf - package.json index.html LICENSE-MIT gallery screenshots \
  scripts/*.mjs tests/integration/*.mjs node_modules/playwright-core node_modules/nodemailer |
  docker cp - "$runner:/workbench"

# Count each variant, the blank project, all account messages and five browser saves.
expected=$(docker exec -i "$runner" node --input-type=module <<'JS'
import './gallery/catalog.js';
import './gallery/kit.js';
let templates = AccountKit.defaults.length + 5;
for (const { id } of [...EmailCatalog, { id: 'blank' }]) {
  await import('./gallery/packs/' + id + '.js');
  templates += EmailPacks[id].presets?.options.length ?? 1;
}
console.log(templates);
JS
)
docker exec -e MAUTIC_URL="$url" -e MAUTIC_USER=workbench -e MAUTIC_PASSWORD="$password" \
  "$runner" node tests/integration/mautic.mjs
verify "$expected"
echo "Verified $expected unpublished Mautic templates, no contacts, campaigns, schedules or sends"
