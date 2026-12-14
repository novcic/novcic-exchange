#!/bin/bash
set -euo pipefail
umask 077
case "$1" in
 demo) web=18181; rpc=18545; db=15431; faucet=false; secure=true; export PROM_PORT=19091 GRAFANA_PORT=13001 ;;
 load) web=18182; rpc=18546; db=15432; faucet=true; secure=false; export PROM_PORT=19090 GRAFANA_PORT=13000 ;;
 *) exit 2 ;;
esac
export NOVCIC_PROJECT=novcic-$1 RPC_PORT=$rpc WEB_PORT=$web DB_PORT=$db
export NOVCIC_RUNTIME=1 SECURE_COOKIE=$secure LOAD_FAUCET=$faucet IMAGE_PREFIX=novcic-$1
if ! test -s .env.next; then
  DB_PASSWORD=$(openssl rand -hex 24)
  GRAFANA_PASSWORD=$(openssl rand -hex 24)
  export DB_PASSWORD GRAFANA_PASSWORD
elif ! grep -qx "IMAGE_PREFIX=novcic-$1" .env.next; then
  echo "Deployment directory does not match the requested environment" >&2
  exit 1
fi
node chain/setup.mjs bootstrap
