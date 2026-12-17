# KeepSafe

A lightweight, private vault for the things you can't afford to lose: documents and
certificates, IDs, notes, links, images, code snippets, important dates and where
physical items are kept. Files and sensitive details are encrypted before they're stored.

- **Store** documents, notes, links, images, code snippets, important dates and physical-item locations, each with a category, tags, files, storage location, expiry date and favourite flag
- **Organise** with custom categories (colour + icon), tags, favourites, archive and a 30-day trash
- **Find** with full-text search across titles, encrypted notes, descriptions, tags and file names, plus filters (type, category, tag, file type, date range) and sorting
- **Remember** with one-off or repeating reminders, automatic expiry warnings and in-app or email notifications
- **Protect** with encryption at rest (AES-256-GCM), two-step verification (TOTP), session expiry, CSRF protection, rate limiting and account lockout
- **Back up** to a passphrase-encrypted file you can restore on any KeepSafe server

| Layer | Stack |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS 4, Zustand, Axios, Lucide icons, React Router |
| Backend | Node.js (CommonJS), Express 5, Prisma 6 (driver adapters), Multer, Zod |
| Database | SQLite (development), PostgreSQL (production) |
| Tests | `node:test` + Supertest (API), Vitest + Testing Library (client) |

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (design, schema, API) and
[docs/SECURITY.md](docs/SECURITY.md) (threat model, tests, limitations).

---

## 1. Run it locally

**Requirements:** Node.js 20.12 or newer (22 LTS recommended) and npm.

```bash
cd keepsafe
npm run setup     # installs server + client, creates server/.env with a new ENCRYPTION_KEY, creates the SQLite DB
npm run dev       # API on :4000 and web app on :5173
```

Open **http://localhost:5173** and create your account.

- Without SMTP settings, emails (password resets, alerts) are written to `server/data/dev-mailbox/` so you can open reset links locally.
- Data lives in `server/data/` (`keepsafe.db` and encrypted `uploads/`). It persists across restarts.
- `server/.env` holds your `ENCRYPTION_KEY`. **Back it up.** Without it, encrypted data cannot be read.

### Useful scripts

| Command (from `keepsafe/`) | What it does |
|---|---|
| `npm run dev` | API (auto-restart) + Vite dev server |
| `npm test` | All server and client tests |
| `npm run build` | Build the client into `client/dist` |
| `npm start` | Start the API, serving `client/dist` if it exists (single process) |

| Command (from `server/`) | What it does |
|---|---|
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:generate` | Regenerate Prisma Client (run after switching between SQLite and PostgreSQL) |
| `npm run db:reset` | Delete all local data and re-create the database (refuses in production) |
| `npm run db:make-migration <name>` | After editing `prisma/schema.prisma`: write SQLite + PostgreSQL migrations (set `MIGRATION_PG_URL` to a scratch PostgreSQL DB for the PostgreSQL one) |
| `npm run secrets` | Create `.env` and an `ENCRYPTION_KEY` if missing (never overwrites a key) |

### Testing against PostgreSQL

```bash
cd server
export DATABASE_URL=postgresql://user:pass@localhost:5432/keepsafe_test
npm run db:generate
TEST_DATABASE_URL=$DATABASE_URL npm test
unset DATABASE_URL && npm run db:generate   # back to SQLite
```

---

## 2. Configuration

All settings are environment variables. `server/.env.example` documents every one. The important ones:

| Variable | Default | Notes |
|---|---|---|
| `ENCRYPTION_KEY` | — (required) | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts files and sensitive fields. Back it up separately from the database. |
| `DATABASE_URL` | `file:./data/keepsafe.db` | `postgresql://…` in production |
| `APP_URL` | `http://localhost:5173` | Public URL, used in emails |
| `NODE_ENV` | `development` | `production` enables Secure cookies, HSTS and JSON logs |
| `TRUST_PROXY` | off | Set to `1` behind one reverse proxy, so rate limits see real client IPs |
| `REGISTRATION_ENABLED` | `true` | Set `false` once your account exists |
| `SESSION_IDLE_MINUTES` / `SESSION_MAX_DAYS` | `30` / `7` | Automatic session expiry |
| `MAX_UPLOAD_MB` / `STORAGE_QUOTA_MB` | `25` / `1024` | Per file / per user |
| `SMTP_*`, `MAIL_FROM` | — | Needed in production for password resets and email alerts |

---

## 3. Deploy

Production needs **HTTPS**: session cookies are `Secure` and use the `__Host-` prefix.

### Free: Vercel + Neon + Vercel Blob

Everything below is on free plans: Vercel Hobby (personal, non-commercial use), Neon Free Postgres, and a **private** Vercel Blob store. `vercel.json` already configures the build, routing, security headers, the Frankfurt region and a daily maintenance job.

1. **Create a key and a cron secret.** Open your browser's developer console (F12 → Console) and run this twice, saving both results in your password manager:
   ```js
   btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
   ```
   The first result is your `ENCRYPTION_KEY`, the second your `CRON_SECRET`.
2. **Import the project.** Sign in at [vercel.com](https://vercel.com) with GitHub → **Add New → Project** → choose the `keepsafe` repository. Leave the framework preset as **Other**. Under **Environment Variables**, add `ENCRYPTION_KEY` and `CRON_SECRET`, then **Deploy**. This first build is expected to stop with "DATABASE_URL is not set", because the database isn't connected yet.
3. **Add the database.** Project → **Storage → Create Database → Neon** → Free plan, region **AWS Frankfurt (eu-central-1)** → connect it to the project. This adds `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
4. **Add file storage.** Project → **Storage → Create → Blob** → access **Private** → connect it to the project (all environments).
5. **Redeploy.** Go to **Deployments**, open the latest deployment's ⋯ menu and choose **Redeploy**. Migrations run during the build.
6. Open `https://<project>.vercel.app`, create your account, then add `REGISTRATION_ENABLED` = `false` under **Settings → Environment Variables** and redeploy.

Limits on the free setup:

- **Files:** 4 MB per file and per backup import. Vercel caps function request and response bodies at 4.5 MB.
- **Storage:** 1 GB for files (Blob) and 1 GB for the database (Neon).
- **Reminders:** emails go out once a day at about 07:00 Lagos time, from the daily cron job. In-app notifications also appear whenever you open KeepSafe.
- **Speed:** the Neon database sleeps after 5 idle minutes, so the first request after a pause takes a second or two longer.
- **Email:** password resets need an email provider. Add `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` (for example from Brevo's free plan).

### Option A: Docker Compose (recommended)

```bash
cp .env.docker.example .env        # fill in POSTGRES_PASSWORD, ENCRYPTION_KEY, APP_URL, SMTP_*
docker compose up -d --build
docker compose logs -f app         # migrations run automatically on start
```

The app listens on `127.0.0.1:4000`. Put a TLS reverse proxy in front. With Caddy:

```caddyfile
vault.example.com {
    reverse_proxy 127.0.0.1:4000
}
```

Upgrade: `git pull && docker compose up -d --build`. Migrations apply on start.

### Option B: A VPS without Docker

```bash
# 1. PostgreSQL
sudo -u postgres createuser keepsafe -P
sudo -u postgres createdb keepsafe -O keepsafe

# 2. App (as an unprivileged user)
git clone <your repo> /opt/keepsafe && cd /opt/keepsafe
cp server/.env.example server/.env    # set NODE_ENV=production, DATABASE_URL, ENCRYPTION_KEY, APP_URL, TRUST_PROXY=1, SMTP_*
npm --prefix client ci && npm run build
npm --prefix server ci --omit=dev     # generates Prisma Client for the DATABASE_URL in server/.env
npm --prefix server run db:migrate
```

`/etc/systemd/system/keepsafe.service`:

```ini
[Unit]
Description=KeepSafe
After=network.target postgresql.service

[Service]
User=keepsafe
WorkingDirectory=/opt/keepsafe/server
ExecStartPre=/usr/bin/node scripts/db.js migrate
ExecStart=/usr/bin/node src/server.js
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/opt/keepsafe/server/data

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now keepsafe
```

Then add the Caddy (or Nginx + Let's Encrypt) reverse proxy shown above.

### Option C: Render (one-click Blueprint)

`render.yaml` describes the whole setup: a Docker web service with a 1 GB disk at `/data`, private PostgreSQL, a generated `ENCRYPTION_KEY`, all in Frankfurt.

1. Push this project to a GitHub repository.
2. In Render: **New → Blueprint**, pick the repository, then **Apply**. The first build takes a few minutes.
3. Open the service's URL (`https://keepsafe-xxxx.onrender.com`) and create your account.
4. In the service's **Environment** tab: copy `ENCRYPTION_KEY` into your password manager, then set `REGISTRATION_ENABLED` to `false` and save.
5. Optional: fill in `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` (any email provider, for example Brevo or Resend) so password resets and alerts are emailed.

Every push to the main branch redeploys automatically, and migrations run on start. Expect brief downtime during deploys, because a service with a disk can't run two copies at once.

### Option D: Other platforms (Railway, Fly.io…)

Use the Dockerfile, a managed PostgreSQL and a **persistent volume mounted at `/data`** for encrypted uploads. Set the same environment variables. Run a single instance, or see the multi-instance notes in `docs/SECURITY.md`.

### After deploying

1. Create your account, then set `REGISTRATION_ENABLED=false` and restart.
2. Turn on two-step verification in **Settings → Security** and save the recovery codes.
3. Confirm a password-reset email arrives (SMTP works).
4. Store `ENCRYPTION_KEY` in a password manager, separately from server backups.

---

## 4. Paid plans with Paystack

KeepSafe can sell a **Premium** plan, billed monthly or yearly, that raises a user's storage quota (by default 5 GB instead of 250 MB). Customers pay on Paystack's hosted checkout, so card details never reach KeepSafe. Each payment is confirmed with Paystack's API before Premium is granted, and webhooks are signature-checked and then re-fetched from Paystack.

> **Hosting note:** Vercel's free Hobby plan is for non-commercial use only, and taking payments makes a project commercial. Use test keys while you build. Before accepting real payments, move to Vercel Pro or another paid host (the Render setup in `render.yaml` works).

**Set it up (test mode first):**

1. Create a Paystack account at [paystack.com](https://paystack.com) and keep it in **Test mode**.
2. **Payments → Plans → Create plan**, twice:
   - "KeepSafe Premium (Monthly)": interval **Monthly**, your price in NGN.
   - "KeepSafe Premium (Yearly)": interval **Annually**, your price.
   Copy each **plan code** (it starts with `PLN_`).
3. **Settings → API Keys & Webhooks**: copy the **test secret key** (`sk_test_…`), and set the **webhook URL** to `https://<your-site>/api/billing/webhook`. If Paystack offers a webhook **signing secret** (`whsec_…`), copy that too.
4. Add these to the server's environment variables (on Vercel: **Settings → Environment Variables**), then redeploy:

   | Variable | Value |
   |---|---|
   | `PAYSTACK_SECRET_KEY` | `sk_test_…` |
   | `PAYSTACK_PLAN_MONTHLY` | `PLN_…` (monthly plan) |
   | `PAYSTACK_PLAN_YEARLY` | `PLN_…` (yearly plan) |
   | `PAYSTACK_WEBHOOK_SECRET` | `whsec_…`, if Paystack gave you one |
   | `FREE_STORAGE_MB` / `PREMIUM_STORAGE_MB` | optional; default 250 / 5120 |

5. Open **Plan and billing** in KeepSafe and upgrade with one of Paystack's [test cards](https://paystack.com/docs/payments/test-payments/).

**Going live:** complete Paystack's business verification, create the same two plans in **Live mode**, swap in the live secret key and live plan codes, set the live webhook URL, and move to paid hosting.

How Premium behaves:

- **Cancelling** stops renewal, but Premium lasts until the end of the period that was paid for.
- **A failed renewal** shows a prompt to update the card. Premium stays on for 3 more days while Paystack retries.
- **After a downgrade** to Free, existing files stay. New uploads are blocked until the account is under the Free quota.

## 5. Backup and recovery

| What | How |
|---|---|
| Your own copy | **Settings → Backup and restore → Download backup.** This makes one encrypted file with all items, files and reminders. It's protected by a passphrase you choose and doesn't need the server key, so you can restore it on a new server. |
| Whole server | Back up the database (`pg_dump -Fc keepsafe > keepsafe.dump`) **and** the uploads volume (`/data/uploads` or `server/data/uploads`) together. Keep `ENCRYPTION_KEY` safe; the files are useless without it. |
| Restore a server | Restore the dump (`pg_restore -d keepsafe keepsafe.dump`) and the uploads folder, set the same `ENCRYPTION_KEY`, then start the app. |
| Deleted item | Restore it from **Trash** within 30 days. |

---

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| `Driver Adapter … not compatible with the provider` | Prisma Client was generated for the other database type. Run `npm run db:generate` in `server/`. |
| `ENCRYPTION_KEY is required` | Run `npm run secrets` in `server/`, or set the variable. |
| Can't stay signed in over plain HTTP in production | Production cookies require HTTPS. Use a TLS proxy (or `COOKIE_SECURE=false` only for a private test). |
| Every visitor hits the rate limit together | Set `TRUST_PROXY=1` (number of proxies) so real client IPs are used. |
| "Invalid or missing CSRF token" | Reload the page. The app re-fetches the token automatically. |
| `prisma generate` fails offline | KeepSafe uses Prisma's engine-free client. Generation and migrations work without Prisma's binary download server, and failed optional downloads can be ignored. |
