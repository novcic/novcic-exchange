#!/bin/bash
# Installed root-owned on nk.ax. Only accepts image digests, never a compose file or shell input.
set -euo pipefail
umask 077
cd /opt/novcic/demo
exec 9>release.lock
flock -w 120 9
read -r revision api matching custody web
[[ $revision =~ ^[0-9a-f]{40}$ ]]
for digest in "$api" "$matching" "$custody" "$web"; do [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]; done
export DOCKER_CONFIG=$(mktemp -d)
trap 'rm -f "$DOCKER_CONFIG/config.json"; rmdir "$DOCKER_CONFIG" || true' EXIT
docker login ghcr.io -u kolya5544 --password-stdin
printf 'services:\n' > candidate.yaml
for service in api matching custody web; do
  image="ghcr.io/novcic/novcic-exchange-$service@${!service}"
  docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
  printf '  %s:\n    image: %s\n' "$service" "$image" >> candidate.yaml
done
function activate() {
  docker compose -p novcic-demo --env-file .env.next -f compose.next.yaml -f deploy/runtime.yaml -f "$1" up -d --no-deps --no-build --wait --wait-timeout 120 matching custody api web &&
    curl --fail --retry 5 --retry-all-errors http://127.0.0.1:18181/api/health &&
    curl --fail http://127.0.0.1:18181/api/network >/dev/null
}
if ! cmp -s candidate.yaml live.yaml; then
  docker exec novcic-demo-db-1 pg_dump -U novcic -Fc novcic > pre-release.dump.tmp
  mv pre-release.dump.tmp pre-release.dump
fi
if ! activate candidate.yaml; then
  if test -s live.yaml; then activate live.yaml; fi
  exit 1
fi
if test -s live.yaml && ! cmp -s candidate.yaml live.yaml; then cp live.yaml previous.yaml; fi
mv candidate.yaml live.yaml
echo "$revision" > revision
