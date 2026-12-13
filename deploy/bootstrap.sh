#!/bin/bash
set -euo pipefail
umask 077
case "$1" in
 demo) web=18181; rpc=18545; db=15431; faucet=false; secure=true ;;
 load) web=18182; rpc=18546; db=15432; faucet=true; secure=false ;;
 *) exit 2 ;;
esac
export NOVCIC_PROJECT=novcic-$1 RPC_PORT=$rpc WEB_PORT=$web DB_PORT=$db
if ! test -f .env.next; then
  export DB_PASSWORD=$(openssl rand -hex 24)
  node chain/setup.mjs bootstrap
  cat >>.env.next <<EOF
DB_PASSWORD=$DB_PASSWORD
WEB_PORT=$web
RPC_PORT=$rpc
DB_PORT=$db
SECURE_COOKIE=$secure
LOAD_FAUCET=$faucet
IMAGE_PREFIX=novcic-$1
EOF
else
  node chain/setup.mjs bootstrap
fi
