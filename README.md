# OJO

OJO is a product-recognition core. You send it a captured image; it creates a scan and returns (and can stream) an identification result.

This repository contains:

- `contract/openapi.yaml` — the Phase 1 HTTP contract: `POST /v1/scans`, `GET /v1/scans/{id}`, and `GET /v1/scans/{id}/events` (server-sent events).
- `server/` — a [Fastify](https://fastify.dev) TypeScript server that implements that contract. It stores scan state in [Supabase](https://supabase.com) and uses Anthropic for vision. Copy `server/.env.example` and set local environment variables; do not commit real keys.
- `ios/` — a placeholder for the future Swift/SwiftUI client. The iOS app is not started in this tree.

## Scripts

```sh
npm test
npm run typecheck
npm run validate:contract
npm start
```
