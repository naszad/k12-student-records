# Deploying the synthetic Oakridge demo

This release serves one trusted counselor and one synthetic district. Everyone sharing the login sees the same students and chat history. Keep real records out. A school deployment needs individual identities, authorization by school and assignment, retention rules, an approved model provider and an operational review.

## Upgrading an existing checkout

1. Back up PostgreSQL and stop the web server before replacing dependencies.
2. Run `npm ci`. Add `APP_DATABASE_URL` to the ignored local `.env` with the same host, port and database as `DATABASE_URL`, username `k12_app` and a new random password. URL-encode special characters. Keep the existing `NLQ_DATABASE_URL`.
3. Run `npm run db:setup` as the database owner. It creates missing logins and applies grants. Existing passwords stay unchanged. Rotate them separately in PostgreSQL and update the corresponding URLs together.
4. Run `npm run rag:index` to export the matching stop words and vector model. Run `npm run dev` and open [the local demo](http://localhost:3000). If the previous Compose definition is still running, run `docker compose up -d db` during a maintenance window to apply the loopback port binding. The named volume persists.

## Build and release

Use a dedicated PostgreSQL 17 cluster with pgvector on a private network. Give the three logins different generated passwords. The credentials in `.env.example` are for local development only.

| Variable | Where used | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Provisioning only | Create the extension, schema, roles and grants. Run Python jobs. |
| `NLQ_DATABASE_URL` | Provisioning and web | `nlq_reader` reads dashboards, record pages, search and assistant SQL. |
| `APP_DATABASE_URL` | Provisioning and web | `k12_app` writes chats, messages, feedback and audit entries. |
| `APP_PASSWORD` | Web only | Random printable ASCII password without spaces, at least 24 characters. The HTTP Basic username is `counselor`. |
| `LLM_PROVIDER` | Web only | Use `local` for offline operation. With an external provider, questions, prior turns, retrieved context and sample query results may leave the server. |

1. Install dependencies with `npm ci` and `python -m pip install -r python/requirements.txt` in a Python virtual environment. Use Node 22+ and Python 3.12+.
2. In the provisioning job run `npm run db:setup`. For a new dataset run `python python/seed.py --seed 333`, then `python python/run_risk_scoring.py` and `python python/build_rag_index.py`. Publish `python/output/rag_embedding_model.json` alongside the matching database. Keep the generated latent truth file and provisioning credentials out of the web release.
3. Build with `npm run build`. Start with `npm start -- -H 127.0.0.1` behind an [HTTPS reverse proxy](https://nextjs.org/docs/15/app/guides/self-hosting). Preserve the original Host and Authorization, disable response buffering for event streams, and rate-limit sign-in attempts at the proxy. [HTTP Basic requires transport encryption](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Authentication). Keep `K12_LOCAL_DEMO` unset. It is reserved for isolated loopback verification.
4. Check that anonymous requests return 401, then authenticate and check `/api/health` for HTTP 200. This checks both database connections. The LLM field reports configuration only. Confirm a custom query in the sidebar before demonstrating external tool calls.

The two model endpoints share a 30-request rolling minute per server process. For multiple replicas, enforce shared limits upstream. Monitor 429 and 5xx responses, database timeouts and backup age. SQL audit entries and soft-deleted conversations remain in the database.

## Release checks and recovery

Use a disposable seeded database for `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `node scripts/check-production.mjs` and `npm run verify`. The production check uses port 3531, an ephemeral login and both restricted URLs with non-demo passwords. The end-to-end suite writes test conversations and audit rows and reruns scoring. CI runs these checks on an isolated service.

Before an upgrade, save a database backup and the matching embedding model. Test restoration on a separate instance. If a release fails, switch to the previous application bundle and configuration, restore the paired data and model if needed, and repeat the health and query checks. Never use `npm run reset` for recovery.
