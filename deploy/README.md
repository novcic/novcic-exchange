# nk.ax demo operations

Use the dev branch for the hosted demo. GitHub Actions checks the audited contract, whitespace, .NET build and database tests, TypeScript build, ESLint, Chromium smoke tests, production dependencies and key patterns. Pull requests run verification only. Passing dev pushes publish four GHCR images and activate their immutable digests over SSH.

## Server setup

Use a trusted Ubuntu host with Docker Compose v2, nginx, Node 22, npm, OpenSSL and an existing TLS certificate matching the server block. Review the hostnames and certificate paths in novcic.conf. Keep /opt/novcic/demo and /opt/novcic/load separate, root-owned and private. Extract the reviewed checkout into each, excluding state and secrets. Run the following inside each directory, substituting load for demo in both commands for the isolated project.

```sh
npm ci --prefix chain
bash deploy/bootstrap.sh demo
docker compose --env-file .env.next -p novcic-demo -f compose.next.yaml -f deploy/runtime.yaml -f deploy/monitor.yaml up -d --build --wait
```

The first bootstrap creates private settings, database credentials and chain identity. Subsequent runs verify the generation, genesis and token bytecode. Back up .env.next, chain/state, the Anvil volume and Postgres together. Never regenerate credentials to repair missing state. Preserve user balances and the custody encryption key. All assets are demo tokens on a local chain.

| Service | Public demo loopback | Private load loopback |
| --- | ---: | ---: |
| Web | 18181 | 18182 |
| Chain | 18545 | 18546 |
| PostgreSQL | 15431 | 15432 |
| Grafana | 13001 | 13000 |
| Prometheus | 19091 | 19090 |

Only nginx forwards HTTPS traffic to the demo web port. Keep the load faucet, monitoring, RPC and database inaccessible from the internet. Forward private ports with SSH for operators. Grafana uses the generated admin password in the corresponding settings file. Prometheus scrapes host, API and matching metrics independently of [the test client](https://github.com/novcic/novcic-loadtest/tree/dev). Its local time series are retained for up to seven days or 2 GB.

## Deployment control

Create a dedicated SSH key. Install its public half as deploy/deploy_key.pub on the server only. From that directory run bash install.sh after inspecting the files. This configures a dedicated user with a forced command and narrowly scoped sudo rule, installs the root-owned release entry point and checks nginx. Restrict the GitHub demo environment to dev. Store the private key in NOVCIC_DEPLOY_KEY and a separately verified nk.ax host key line in NOVCIC_KNOWN_HOSTS. The short-lived workflow token only needs package read access during activation.

The release command serializes activations, accepts one commit hash and four digests, pulls fixed package names and snapshots PostgreSQL before changed deployments. It reuses healthy unchanged containers, checks readiness and network identity, and retries the prior application images on activation failure. The previous manifest is retained. An application rollback does not reverse migrations. Use compatible schema changes. Investigate incompatible data before authorizing any database restoration. The workflow cannot update host-owned scripts, nginx, Compose files or monitoring. Review and apply those separately on the host.

The dev documentation preview under /docs/ serves the sibling docs build from /var/www/novcic-preview/docs. Refresh that directory from a validated static build when updating the preview. The docs repository publishes GitHub Pages from master after review.
