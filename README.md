<p align="center"><img src="docs/brand/cadence-lockup.png" alt="Cadence: Schedule, Publish, Grow" width="640"></p>

# Cadence

Write a post once, schedule it, and Cadence publishes it to **LinkedIn** and **Facebook** at the right time. If a service has a hiccup, it waits and tries again. It never posts the same thing twice.

![Welcome screen](docs/screenshots/welcome.png)

## What it does

- **Connect your accounts** with the official sign-in screens of LinkedIn and Facebook, like any other connector.
- **Schedule a post** for a date and time, to one platform or both, with up to four pictures if you like.
- **Watch it happen.** Each post moves through *Scheduled → Sending → Published* (or *Failed*), live on the page.
- **Handles trouble for you.** Temporary errors are retried with longer and longer waits. Real errors stop and tell you why.

## Assessment checklist

| Asked for | Where to find it |
| --- | --- |
| LinkedIn OAuth connection | **Connect LinkedIn** on the first screen ([oauth.ts](src/lib/oauth.ts)). Facebook works the same way. |
| Post content and a scheduled date and time | The composer: write the text, add pictures, pick when. |
| Posts stored in a database | PostgreSQL, [db/schema.sql](db/schema.sql) ([diagram below](#database)) |
| Background worker publishes at the scheduled time | [src/worker/](src/worker/engine.ts), started by `npm run dev` |
| Secure token storage | Encrypted before saving, never sent to the browser ([crypto.ts](src/lib/crypto.ts)) |
| Retries with increasing delays | 30 seconds, 1, 2 and 4 minutes, five attempts ([retry.ts](src/lib/retry.ts)) |
| No duplicate posts | [Four layers, explained below](#keeping-its-promises) |
| Error handling and logging | Every failure explained on the post, JSON logs in the terminal, a timeline per post |
| Statuses: scheduled, processing, published, failed | Shown live on every post card |
| Setup instructions, diagrams, schema | This README, [How it works](#how-it-works), [Database](#database) |

## Run it

You need [Node.js](https://nodejs.org) 22 or newer. Nothing else: no Docker, no database to install.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. The first start takes a few seconds while it sets up its own local database. Press `Ctrl+C` to stop.

**To look around without any accounts**, click **Try demo** on each connector. Demo accounts post nowhere. You can pick how they behave (fail twice, rate limit, outage…) to see the retries in action.

## Connect your real accounts

Both services are free for an ordinary person. You create a small "developer app" once, then paste two values into Cadence. Neither costs anything, and you do not need to be a company.

| | LinkedIn | Facebook |
| --- | --- | --- |
| Posts to | Your own profile | A **Page** you manage |
| What you need | A LinkedIn account and a free Company Page to attach the app to | A Facebook account and a Page (free to create) |
| Where | [linkedin.com/developers/apps](https://www.linkedin.com/developers/apps) | [developers.facebook.com/apps](https://developers.facebook.com/apps) |

Facebook does not let any app post to a personal timeline, only to Pages. That is Facebook's rule, not a limit of Cadence.

### LinkedIn, step by step

1. Open the link above and choose **Create app**. Give it a name and pick your Company Page.
2. On the **Products** tab, add **both** of these. Cadence needs both, and connecting fails without either one:
   - **Share on LinkedIn** (lets it post)
   - **Sign In with LinkedIn using OpenID Connect** (lets it know which member you are)
3. On the **Auth** tab, add this redirect URL: `http://localhost:3000/api/oauth/linkedin/callback`
4. Copy the **Client ID** and **Primary Client Secret** from the same tab.

### Facebook, step by step

1. Open the link above, log in, and choose **Create app**. Meta may ask you to confirm your email or phone first.
2. On the app's **Dashboard**, open the **Manage everything on your Page** use case (add it if it is not there), choose **Customize**, and click **Add** next to **pages_manage_posts** and **pages_read_engagement**. **pages_show_list** is already included. Without this step, Facebook shows *"Invalid Scopes"*.
3. In the menu on the left, open **Facebook Login** (or **Facebook Login for Business**) → **Settings**, and add this under *Valid OAuth Redirect URIs*: `http://localhost:3000/api/oauth/facebook/callback`
4. Under **App settings → Basic**, copy the **App ID** and **App Secret**.
5. Leave the app in **Development** mode. That is all you need to post to your own Page. Opening it to other people requires Meta's review.

If either site refuses a `localhost` address, run a free tunnel such as Cloudflare Tunnel or ngrok, then set `APP_URL` to its `https` address and use that in the redirect URLs.

### If something goes wrong

| You see | What it means | Fix |
| --- | --- | --- |
| LinkedIn: *"blocked the permission openid"* or *"profile"* | The app is missing the **Sign In with LinkedIn using OpenID Connect** product | Add it on the Products tab, then connect again |
| LinkedIn: *"redirect_uri does not match"* | The redirect URL is not saved exactly as shown above | Re-enter it on the Auth tab, with no trailing slash |
| Facebook: *"Invalid Scopes"* | The app does not have the Page permissions yet | Add them to the **Manage everything on your Page** use case (step 2 above) |
| Facebook: *"No Facebook Page found"* | You have no Page, or you did not tick one in Facebook's permission screen | Create a Page, then connect again and select it |
| Connect asks for an ID and secret again | The values are not in `.env.local`, or the app was not restarted | Check the file, then restart `npm run dev` |

### Give the values to Cadence

Either paste them into the connector card on the page, or (better, so you only do it once) create a file called `.env.local` in this folder:

```bash
LINKEDIN_CLIENT_ID=your-client-id
LINKEDIN_CLIENT_SECRET=your-client-secret
FACEBOOK_APP_ID=your-app-id
FACEBOOK_APP_SECRET=your-app-secret
```

Restart `npm run dev`, then click **Connect** on each card. `.env.local` is never committed to Git.

> LinkedIn sign-ins last 60 days, after which you click Connect again. Facebook Page connections do not expire.

### Branding

To show the Liberating Solutions logo in the header, save it as `public/brand/logo.svg` (or `logo.png`) and refresh the page. Nothing else to change.

## Settings (environment variables)

Running locally needs **none** of these. `npm run dev` creates what it needs.

| Setting | When you need it |
| --- | --- |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | To connect a real LinkedIn account |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | To connect a real Facebook Page |
| `DATABASE_URL` | Deploying with your own PostgreSQL |
| `TOKEN_ENCRYPTION_KEY` | Deploying. A random 32-byte key that locks stored tokens |
| `SESSION_SECRET` | Deploying. Any long random text |
| `APP_URL` | Deploying, or using a tunnel. The public address of the app |

Everything else (retry timing, API versions, hiding demo mode) is explained in [.env.example](.env.example).

## Pictures

Add up to **four images** (JPG, PNG or GIF, 8 MB each) by clicking **Add images**, dragging them onto the composer, or pasting them. You see them in the live preview, and on each post card afterwards.

- **LinkedIn:** one picture is posted as a single image, two or more as a multi-image post.
- **Facebook:** one picture becomes a photo post with your text as the caption. Several are attached together to one post.
- **Safe to retry:** pictures are uploaded first, and the post itself is created last. If an upload fails, Cadence simply tries again and nothing has been posted. The "might already be live" rule starts only at that final step, so a picture upload can never cause a duplicate.
- **Stored with the post:** the files are kept in the database until the post is removed, so a post scheduled for next week still has its pictures.
- Video is not supported yet.

## Likes, comments and shares

Published posts show their reactions, comments and shares, with the comments themselves under **Show comments**. Totals appear above the queue.

| | What you see |
| --- | --- |
| **Demo posts** | Simulated numbers that grow over a couple of minutes, so you can see the screen working. They are labelled *Demo numbers*. |
| **Facebook** | Real numbers, read from your Page every few minutes (every 5 minutes for the first day, then hourly for two weeks). Press the refresh icon on a post to read them now. |
| **LinkedIn** | Not available. LinkedIn only lets approved partner apps read likes and comments, and a normal developer app cannot get that permission. The card says so and links to the post on LinkedIn. |

**Turning on Facebook reactions and comments.** Facebook hides other people's reactions and comments from apps that lack one extra permission, `pages_read_user_content`. Without it, Cadence can show only the share count and says so on the card. To switch the rest on:

1. In your Meta app, open the **Manage everything on your Page** use case → **Customize**, and click **Add** next to **pages_read_user_content**.
2. Add this line to `.env.local`: `FACEBOOK_READ_ENGAGEMENT=true`
3. Restart `npm run dev`, then **Disconnect** and **Connect Facebook** again so the new permission is granted.

If the permission is not offered for your app, Facebook may require its app review for it. Everything else keeps working without it.

## How it works

```mermaid
flowchart LR
  You[You, in the browser] --> Web[Web app]
  Web -->|sign in| Services[LinkedIn and Facebook]
  Web -->|saves posts and encrypted tokens| DB[(Database)]
  Worker[Background worker] -->|checks every second for due posts| DB
  Worker -->|publishes| Services
  Worker -->|records what happened| DB
  You -.->|sees live status| Web
```

Two programs run together. The **web app** is what you see. The **worker** wakes up every second, looks in the database for posts that are due, and sends them. `npm run dev` starts both.

### A post's journey

```mermaid
stateDiagram-v2
  [*] --> Scheduled
  Scheduled --> Sending: due time arrives
  Sending --> Published: service confirms
  Sending --> Scheduled: temporary error, wait, retry
  Sending --> Failed: real error, or retries used up
  Failed --> Scheduled: you press Retry
```

## Keeping its promises

**Retries.** On a temporary problem (service busy, rate limit) Cadence waits 30 seconds, then 1 minute, 2, 4, and gives up after 5 tries. If the service says how long to wait, it waits at least that long.

**No duplicates.** This is the part that matters most, and it works in layers:

- Pressing the button twice, or a flaky connection resending, creates one post.
- The same text cannot be queued twice for the same account.
- Only one worker can pick up a given post.
- If Cadence sent a post but never heard back (connection dropped, computer crashed), it **does not guess and does not resend**. The post is held as *Failed* with a clear note, and you check the platform and press either **It is there** or **Send again**.

**Errors.** Each failure is explained in plain words on the post itself, for example *"LinkedIn rejected the access token. Reconnect your account."*

**Logging.** Everything is written as one-line JSON in the terminal, with passwords and tokens hidden. Each post also keeps its own timeline, shown under **Activity**.

**Statuses.** `scheduled`, `processing` (shown as *Sending*), `published`, `failed`.

## Security

- Access tokens are encrypted before they are saved, and never sent to your browser.
- Sign-in uses the platforms' official OAuth, with a one-time, expiring check value to stop forged callbacks.
- Each visitor only ever sees their own accounts and posts.

## Database

PostgreSQL. The full definition is in [db/schema.sql](db/schema.sql).

```mermaid
erDiagram
  workspaces ||--o{ connections : "has"
  workspaces ||--o{ posts : "owns"
  workspaces ||--o{ media : "stores"
  posts ||--o{ post_events : "history"
  posts ||--o| post_metrics : "latest numbers"
  posts ||--o{ post_media : "pictures"
  media ||--o{ post_media : "used by"
```

| Table | Holds |
| --- | --- |
| `workspaces` | One per browser |
| `connections` | The connected LinkedIn / Facebook accounts, with encrypted tokens |
| `posts` | Each post: text, time, status, attempts, result |
| `media`, `post_media` | The pictures, and which post uses which |
| `post_events` | The timeline shown under each post |
| `post_metrics` | The latest reactions, comments and shares read from Facebook |
| `oauth_states`, `pending_choices` | Short-lived sign-in bookkeeping |
| `worker_heartbeats` | Powers the "Worker live" light |

## Check it works

```bash
npm test
```

This runs 89 automated checks against a real temporary database: scheduling, retries, crash recovery, duplicate protection, both sign-in flows, picture uploads and reading engagement back. The calls to LinkedIn and Facebook themselves are simulated in these tests.

## Put it online

Any host that can run one container and a PostgreSQL database will do. A [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml) and a [Render blueprint](render.yaml) are included. Set the deploy settings above, and add `<APP_URL>/api/oauth/linkedin/callback` and `<APP_URL>/api/oauth/facebook/callback` to your developer apps. Use a host that keeps the app running. A free plan that sleeps when idle will also pause the worker, so posts would go out late.

## Good to know

- Text and pictures only. No video, and no links with previews.
- LinkedIn posts are public. Facebook posts go to the chosen Page.
- Built with Next.js, PostgreSQL and the same animation toolkit as the Growth Creator Platform.
- The LinkedIn and Facebook logos belong to their owners and are used only to identify those services.
