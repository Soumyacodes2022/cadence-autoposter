# Cadence

Schedule a LinkedIn post. It publishes on time, retries temporary failures with increasing delays, and is never knowingly sent twice.

![Queue with a retried, a held and a scheduled post](docs/screenshots/queue.png)

## Run it

Needs Node 22.12 or newer. No Docker, database or LinkedIn app required.

```bash
npm install
npm run dev
```

Open <http://localhost:3000> and click **Try the demo**. The command starts a local PostgreSQL (downloaded by npm), generates secrets into `.env.local`, applies the schema, and runs the web app and the worker.

**Demo mode** swaps LinkedIn for a simulator that can fail on purpose. Nothing is posted anywhere. Pick a behaviour in the composer:

| Behaviour | What you will see |
| --- | --- |
| Fails twice | Two 503s, delays of about 5s then 10s, then published |
| Rate limited | A 429 with `Retry-After: 12`, honoured, then published |
| Outage | Five attempts, then failed with a manual **Retry** |
| Rejected | Failed at once, no retry |
| No reply | Held for review, because the post may already be live |

## Connect real LinkedIn

1. Create an app at <https://www.linkedin.com/developers/apps> (LinkedIn asks you to attach a Company Page).
2. Under **Products**, add **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**.
3. Under **Auth**, add the redirect URL `http://localhost:3000/api/oauth/linkedin/callback`.
4. Either put the Client ID and Secret in `.env.local` as `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`, or paste them into the connect screen.
5. Click **Continue with LinkedIn**.

Posts go to your own profile and are public.

## Requirements

| Requirement | Where |
| --- | --- |
| LinkedIn OAuth | [oauth.ts](src/lib/oauth.ts), [client.ts](src/lib/linkedin/client.ts) |
| Secure token storage | [crypto.ts](src/lib/crypto.ts), AES-256-GCM |
| Database | PostgreSQL, [schema.sql](db/schema.sql) |
| Scheduled background worker | [engine.ts](src/worker/engine.ts), [main.ts](src/worker/main.ts) |
| Retries with increasing delay | [retry.ts](src/lib/retry.ts), [classify.ts](src/lib/linkedin/classify.ts) |
| Duplicate-post protection | [below](#duplicate-post-protection) |
| Error handling and logging | [classify.ts](src/lib/linkedin/classify.ts), [log.ts](src/lib/log.ts), `post_events` table |
| Status: scheduled, processing, published, failed | `posts.status`, shown live in the UI |

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| W[Next.js web app<br/>UI + API]
  W -->|OAuth 2.0 code flow| L[LinkedIn]
  W -->|posts, encrypted tokens| D[(PostgreSQL)]
  K[Worker process] -->|claim due posts<br/>FOR UPDATE SKIP LOCKED| D
  K -->|POST /rest/posts| L
  K -->|status, attempts, events| D
  B -.->|polls /api/state| W
```

**The database is the queue.** A post and its schedule are one row, so there is no second system (Redis, a broker) that can drift out of sync with it. `SKIP LOCKED` lets several workers share the table safely.

### Life of a post

```mermaid
stateDiagram-v2
  [*] --> scheduled
  scheduled --> processing: worker claims it when due
  processing --> published: LinkedIn returns 201
  processing --> scheduled: temporary error, wait and retry
  processing --> failed: permanent error, attempts used up, or outcome unknown
  failed --> scheduled: you retry
  failed --> published: you confirm it is live
```

## Duplicate-post protection

LinkedIn's Posts API has no idempotency key, and an app with `w_member_social` cannot read posts back. So the app has to be careful on its own side.

| Risk | Protection |
| --- | --- |
| Double click or resent request | Each draft carries an idempotency key, unique per workspace |
| Same text queued twice | Unique index on author and content hash while pending; 24 hour check after publishing |
| Two workers pick the same post | Atomic claim with `FOR UPDATE SKIP LOCKED` |
| A stalled worker wakes up late | Every write checks its lease token; it cannot send once the lease expires |
| Worker crashes before sending | `send_started_at` is empty, so the post is safely queued again |
| Worker crashes, or the network drops, after sending | Marked failed with **outcome unknown**. A person checks LinkedIn first |
| LinkedIn reports a duplicate on a retry | Treated as already published, and its post ID recorded |

The one thing no client can do here is know whether an unanswered request succeeded. Cadence chooses to ask you rather than risk posting twice.

The duplicate-rejection response is not documented by LinkedIn, so it is only a second safety net. Nothing above depends on it.

## Errors and retries

| Response | Treated as | Action |
| --- | --- | --- |
| 201 | Success | Published |
| 409, 429, 500, 503 | Temporary | Retry; `Retry-After` is the minimum wait |
| DNS failure, connection refused, connect timeout | Temporary (nothing was sent) | Retry |
| 400, 401, 403, 422 and other 4xx | Permanent | Failed, with the reason |
| 408, 502, 504, timeout or reset after sending | Unknown | Failed, held for review |

Delays are 30s, 60s, 120s, 240s (up to 20% jitter, capped at 15 minutes), five attempts in all. The simulator starts at 5s so you can watch.

## Security

- Access tokens are encrypted with AES-256-GCM. The workspace ID is authenticated with the ciphertext, so a value copied to another row will not decrypt.
- Tokens never reach the browser. A client secret typed in the UI is kept, encrypted, only until the OAuth callback.
- OAuth `state` is random, stored hashed, single use, expires in 10 minutes and is bound to the browser session.
- Sessions use a signed, `HttpOnly`, `SameSite=Lax` cookie. Writes also check the `Origin` header. Each visitor sees only their own account and posts.
- Logs are structured JSON with secret fields redacted.
- Post text is escaped for LinkedIn's "little text format", so characters such as `( ) * _` cannot mangle a post.

## Database schema

Full definition: [db/schema.sql](db/schema.sql).

| Table | Holds |
| --- | --- |
| `workspaces` | One per browser session |
| `oauth_states` | Short-lived OAuth state |
| `connections` | Connected account and encrypted token |
| `posts` | Content, schedule, status, attempts, lease, result |
| `post_events` | Append-only history of each post |
| `worker_heartbeats` | Powers the "Worker live" indicator |

## Tests

```bash
npm test
npm run typecheck
```

The tests start a throwaway PostgreSQL, so locking behaviour is real. They cover concurrent workers, crash recovery on both sides of the send, backoff, response classification, token encryption, the OAuth flow and the exact publish request. LinkedIn itself is stubbed.

## Deploy

Any host that can run one container and PostgreSQL will do.

- **Render:** create a Blueprint from [render.yaml](render.yaml), then set `APP_URL`.
- **Docker:** set `TOKEN_ENCRYPTION_KEY` and `SESSION_SECRET`, then `docker compose up --build`.
- **Anything else:** set the variables in [.env.example](.env.example), then `npm run build && npm start`.

Add `<APP_URL>/api/oauth/linkedin/callback` to your LinkedIn app. The worker is a long-running process, so use an always-on instance, not serverless functions or a sleeping free tier.

## Limits and next steps

- Text posts only. No images, links with previews or company pages.
- LinkedIn access tokens last 60 days and refresh tokens are partner-only, so you reconnect when one expires. Scheduling past the expiry is refused.
- `LINKEDIN_API_VERSION` must be moved forward about once a year as LinkedIn retires old versions.
- The UI polls every 1.5 seconds. Server-sent events would suit more users.
- The encryption key comes from the environment. A managed KMS would be the next step.
