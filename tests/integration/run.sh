#!/usr/bin/env bash
# Run real provider APIs in a private loopback namespace. Never load a .env file.
set -euo pipefail

if [[ $# == 0 ]]; then
  bash "$0" plunk
  bash "$0" listmonk
  exec bash "$0" mautic
fi
if [[ $# == 1 && $1 == mautic ]]; then
  exec bash "$(dirname "$0")/mautic.sh"
fi
if [[ $# != 1 || ( $1 != plunk && $1 != listmonk ) ]]; then
  echo 'Usage: npm run test:integration [-- plunk|listmonk|mautic]' >&2
  exit 2
fi
provider=$1
cd "$(dirname "$0")/../.."

# Multi-platform manifests. Keep the browser version aligned with package-lock.json.
postgres_image=postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325
redis_image=redis:7-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe
storage_image=versity/versitygw:v1.12.0@sha256:6c597c8e9f7aa4ea25ebc1c414349949d1b385a08eac84705e1ec2a876bb8158
listmonk_image=listmonk/listmonk:v6.2.0@sha256:f535d59e14991337a9f2d570273685378ae86b0d7698c3e00da444e3bc205286
plunk_image=ghcr.io/useplunk/plunk:0.21.0@sha256:bfcfc3536dc3d0a2dda9960da54f37d977e298d3e8edb603fd95b805e199fff2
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

wait_for() {
  local id=$1
  shift
  for ((i=0; i<60; i++)); do
    if docker exec "$id" "$@" >/dev/null 2>&1; then return; fi
    if [[ $(docker inspect -f '{{.State.Running}}' "$id") != true ]]; then break; fi
    sleep 1
  done
  echo "Failed waiting for $* on $provider" >&2
  docker logs --tail 20 "$id" >&2
  exit 1
}

echo "Starting isolated $provider integration"
password=$(openssl rand -hex 24)
start --network none --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_DB=workbench -e POSTGRES_PASSWORD="$password" \
  "$postgres_image" -c listen_addresses=127.0.0.1
pg=$last
# Join the PostgreSQL container's network namespace. It has only lo, no
# published ports, default route, or access to the host's network.
network="container:$pg"
wait_for "$pg" pg_isready -t 2 -h 127.0.0.1 -U postgres -d workbench

sql() {
  docker exec -i "$pg" psql -X -q -U postgres -d workbench -v ON_ERROR_STOP=1 "$@"
}

if [[ $provider == plunk ]]; then
  start --network "$network" "$redis_image" redis-server --bind 127.0.0.1 --save '' --appendonly no
  wait_for "$last" redis-cli ping
  secret=$(openssl rand -hex 24)
  start --network "$network" --tmpfs /data --entrypoint /usr/local/bin/versitygw \
    -e ROOT_ACCESS_KEY=workbench -e ROOT_SECRET_KEY="$secret" \
    "$storage_image" --port 127.0.0.1:19202 posix /data

  # Bypass the all-in-one supervisor. Run migrations and the API only,
  # without the queue worker, SMTP server, or any working SES credentials.
  database="postgresql://postgres:$password@127.0.0.1:5432/workbench"
  start --network "$network" --entrypoint sh \
    -e DATABASE_URL="$database" -e DIRECT_DATABASE_URL="$database" \
    -e REDIS_URL=redis://127.0.0.1:6379 -e PORT=19852 -e NODE_ENV=development \
    -e API_URI=http://127.0.0.1:19852 -e DASHBOARD_URI=http://127.0.0.1:19853 \
    -e LANDING_URI=http://127.0.0.1:19854 -e JWT_SECRET="$(openssl rand -hex 32)" \
    -e SMTP_ENABLED=false -e SMTP_DOMAIN=localhost -e CHECKPOINT_DISABLE=1 \
    -e AWS_SES_REGION=us-east-1 -e AWS_SES_ACCESS_KEY_ID=disabled -e AWS_SES_SECRET_ACCESS_KEY=disabled \
    -e AWS_ENDPOINT_URL=http://127.0.0.1:1 -e AWS_ENDPOINT_URL_SES=http://127.0.0.1:1 \
    -e AWS_MAX_ATTEMPTS=1 -e AWS_EC2_METADATA_DISABLED=true -e EMAIL_RATE_LIMIT_PER_SECOND=1 \
    -e S3_ACCESS_KEY_ID=workbench -e S3_ACCESS_KEY_SECRET="$secret" \
    -e S3_ENDPOINT=http://127.0.0.1:19202 -e S3_BUCKET=plunk-tests -e S3_FORCE_PATH_STYLE=true \
    -e S3_PUBLIC_URL=http://127.0.0.1:19202/plunk-tests \
    "$plunk_image" -ec './node_modules/.bin/prisma migrate deploy --schema packages/db/prisma/schema.prisma
      exec node apps/api/dist/app.js'
  api=$last
  wait_for "$api" curl -fsS --max-time 3 http://127.0.0.1:19852/health
  token=$(docker exec -i "$api" node - seed < tests/integration/plunk.cjs)
else
  config=(--network "$network" --entrypoint /listmonk/listmonk
    -e LISTMONK_app__address=127.0.0.1:19090 -e LISTMONK_db__user=postgres
    -e LISTMONK_db__password="$password" -e LISTMONK_db__database=workbench
    -e LISTMONK_db__host=127.0.0.1 -e LISTMONK_db__port=5432 -e LISTMONK_db__ssl_mode=disable
    -e LISTMONK_db__max_open=5 -e LISTMONK_db__max_idle=2 -e LISTMONK_db__max_lifetime=30s)
  docker run --quiet --rm "${config[@]}" "$listmonk_image" --install --yes --config ''
  token=$(openssl rand -hex 24)
  sql -v token="$token" < tests/integration/listmonk.sql
  sql -v templates=0 -v drafts=0 < tests/integration/verify-listmonk.sql
  start "${config[@]}" --tmpfs /listmonk/uploads:rw,noexec,nosuid,nodev,size=64m \
    "$listmonk_image" --config ''
  wait_for "$last" wget -T 3 -qO- http://127.0.0.1:19090/health
fi

# Copy the static gallery and two pure-JS dependencies, with no host mounts,
# Docker socket, checkout credentials, or ambient provider configuration.
start --network "$network" --init --shm-size=512m --workdir /workbench "$browser_image" sleep infinity
runner=$last
COPYFILE_DISABLE=1 tar --no-xattrs -cf - package.json index.html LICENSE-MIT gallery screenshots \
  scripts/*.mjs tests/integration/*.mjs node_modules/playwright-core node_modules/nodemailer |
  docker cp - "$runner:/workbench"

# Count all variants, the blank project and account messages before exercising
# either API. The browser also saves four templates and two marketing drafts.
counts=$(docker exec -i "$runner" node --input-type=module <<'JS'
import './gallery/catalog.js';
import './gallery/kit.js';
import './gallery/core.js';
import './gallery/delivery.js';
let templates = AccountKit.defaults.length + 4;
let drafts = 2;
for (const { id } of [...EmailCatalog, { id: 'blank' }]) {
  await import('./gallery/packs/' + id + '.js');
  const variants = EmailPacks[id].presets?.options.length ?? 1;
  templates += variants;
  if (!EmailDelivery.transactional(id)) drafts += variants;
}
console.log(templates, drafts);
JS
)
read -r templates drafts <<< "$counts"

docker exec -e TEST_KEY="$token" "$runner" node tests/integration/run.mjs "$provider"

if [[ $provider == plunk ]]; then
  docker exec -i "$api" node - verify "$templates" "$drafts" < tests/integration/plunk.cjs
else
  sql -v templates="$templates" -v drafts="$drafts" < tests/integration/verify-listmonk.sql
fi
