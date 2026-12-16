# KeepSafe – Architecture

KeepSafe is a private, single-user-per-account vault for documents, notes, links,
images, IDs, important dates, code snippets and the locations of physical items.

## 1. Architectural style

**Modular monolith.** One Node.js process serves the REST API under `/api` and, in
production, the built React app as static files. Same origin means cookie auth
needs no CORS at all in production.

The backend is split into feature modules. Each module owns its routes, validation
schemas and service (business logic). Modules talk to the database only through
Prisma and to each other only through exported service functions.

```
            ┌──────────────────────── Browser ────────────────────────┐
            │ React (Vite) · Zustand stores · Axios (CSRF header)    │
            └───────────────▲─────────────────────────┬──────────────┘
                            │ HTTP-only session cookie │ JSON / multipart
┌───────────────────────────┴─────────────────────────▼──────────────────────────┐
│ Express app                                                                     │
│  helmet → request logger (redacted) → cookie parser → CSRF → rate limits        │
│  ┌──────────┬───────────┬────────────┬─────────────┬───────────┬──────────────┐ │
│  │ auth     │ items     │ categories │ attachments │ reminders │ settings /   │ │
│  │ sessions │ tags      │            │ (Multer)    │ notific.  │ backup       │ │
│  └────┬─────┴─────┬─────┴─────┬──────┴──────┬──────┴─────┬─────┴──────┬───────┘ │
│       │  lib: crypto (AES-256-GCM) · totp · mailer · storage · logger │         │
│       ▼                                                               ▼         │
│  Prisma Client (driver adapters)                      Encrypted files on disk   │
│  SQLite (dev) / PostgreSQL (prod)                     UPLOAD_DIR/<user>/<uuid>  │
│  Scheduler (setInterval): reminders, expiry notices, trash purge, session GC    │
└─────────────────────────────────────────────────────────────────────────────────┘
```

## 2. Key decisions

| Concern | Decision | Why |
|---|---|---|
| Sessions | Opaque random token in an HTTP-only, `SameSite=Strict` cookie; only its SHA-256 hash is stored in `Session` | Revocable (logout everywhere, password reset), no JWT pitfalls |
| Session expiry | Idle timeout (default 30 min, sliding) + absolute lifetime (default 7 days) | "Automatic session expiration" |
| CSRF | Double-submit token: readable `ks_csrf` cookie echoed in `X-CSRF-Token` header on every state-changing request | Defence in depth on top of SameSite |
| Passwords | bcrypt (cost 12), min 10 chars, letters + numbers | Industry standard, pure-JS `bcryptjs` (no native build) |
| 2FA | TOTP (RFC 6238), implemented on Node `crypto`, secret encrypted at rest, replay protection, 8 single-use recovery codes (hashed) | Works with any authenticator app |
| Brute force | IP rate limit on auth routes + per-account lockout (5 failures → 15 min) | Rate-limiting requirement |
| Encryption at rest | AES-256-GCM with `ENCRYPTION_KEY` for item description, content, URL, storage location, attachment names, TOTP secrets, and every uploaded file | Confidentiality and tamper detection |
| Search | DB filters narrow the set (user, type, category, dates, flags), then decrypted fields are matched in memory | Encrypted columns can't be searched by SQL; fine for personal-scale data |
| Uploads | Multer memory storage, size limit, MIME allow-list **and** magic-byte check, random server-side filename, encrypted before touching disk | Secure uploads |
| Downloads | Ownership check, decrypt, always `Content-Disposition: attachment`, `nosniff`; previews are rendered from a blob in the client | Secure downloads, no inline XSS |
| Backups | Per-user export encrypted with a user passphrase (scrypt → AES-256-GCM, gzip). Import merges into the account | Portable, can't be read without the passphrase |
| Logging | Method, path (no query string), status, duration. Never bodies, cookies, tokens, emails or secrets | Requirement G |
| DB portability | One Prisma schema; provider swapped for PostgreSQL by `scripts/db.js`; SQL migrations per provider | SQLite for dev, Postgres for prod |
| Prisma engine | Prisma 6.19 with `engineType = "client"` + driver adapters (`better-sqlite3`, `pg`) | No native query-engine binary; same code path in dev and prod |

## 3. Folder structure

```
keepsafe/
├── package.json                 # root scripts: dev, build, test, start
├── Dockerfile · docker-compose.yml
├── docs/ARCHITECTURE.md · docs/SECURITY.md
├── server/
│   ├── .env.example
│   ├── prisma/
│   │   ├── schema.prisma        # single source of truth
│   │   └── migrations/{sqlite,postgresql}/<timestamp>_<name>/migration.sql
│   ├── scripts/db.js            # generate | migrate | make-migration | reset
│   ├── scripts/gen-secrets.js   # prints strong secrets for .env
│   ├── src/
│   │   ├── app.js               # builds the Express app (used by tests)
│   │   ├── server.js            # starts HTTP server + scheduler
│   │   ├── config/env.js        # validated configuration
│   │   ├── lib/                 # prisma, crypto, totp, mailer, storage, logger, errors, fileSignature
│   │   ├── middleware/          # auth, csrf, rateLimit, validate, errorHandler, requestLogger
│   │   ├── modules/
│   │   │   ├── auth/            # register, login, 2FA, forgot/reset password, sessions
│   │   │   ├── items/           # CRUD, tags, favourite, archive, trash
│   │   │   ├── categories/
│   │   │   ├── attachments/     # upload / download / delete
│   │   │   ├── reminders/       # reminders + notifications
│   │   │   ├── dashboard/
│   │   │   ├── settings/        # profile, password, preferences, delete account
│   │   │   └── backup/          # encrypted export / import
│   │   └── jobs/scheduler.js
│   └── tests/                   # node:test + supertest
└── client/
    ├── vite.config.js · index.html
    └── src/
        ├── api/                 # axios instance + endpoint wrappers
        ├── stores/              # Zustand: auth, ui, toasts, categories, notifications
        ├── components/ui/       # Button, Input, Modal, ConfirmDialog, Toaster, Spinner, EmptyState…
        ├── components/layout/   # AppLayout, Sidebar, Topbar
        ├── components/items/    # ItemCard, ItemRow, ItemForm, ItemDetail, Dropzone, FilePreview, FilterBar
        ├── lib/                 # constants (types, icons, colours), formatters
        └── pages/               # Dashboard, Items, Categories, Reminders, Settings, auth pages
```

## 4. Database schema (summary)

```
User 1─* Session            tokenHash, lastActiveAt, expiresAt
User 1─* PasswordResetToken tokenHash, expiresAt, usedAt
User 1─* Category           name, color, icon            (unique per user)
User 1─* Tag                name                         (unique per user)
User 1─* Item               type, title, *Enc fields, eventDate, expiresAt,
                            isFavorite, isArchived, deletedAt
Item *─* Tag                implicit join table
Item *─1 Category           optional, SET NULL on category delete
Item 1─* Attachment         nameEnc, mimeType, size, storageKey, iv, authTag
Item 1─* Reminder           title, note, remindAt, repeat, isDone, notifiedAt
User 1─* Notification       type, title, message, dedupeKey (unique per user), readAt
```

Item `type` drives the form: `document`, `note`, `link`, `image`, `code`, `date`,
`location`. Categories are user-defined on top of that (seeded with Certificates,
Academic, Identification, Personal Records, Household, General).

Fields ending in `Enc` hold `v1:<iv>:<tag>:<ciphertext>` (base64url).

## 5. API overview

All routes are under `/api`; everything except auth entry points requires a session.

| Area | Endpoints |
|---|---|
| Auth | `GET /auth/csrf`, `POST /auth/register`, `POST /auth/login`, `POST /auth/login/2fa`, `POST /auth/logout`, `POST /auth/logout-all`, `GET /auth/me`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/2fa/setup`, `POST /auth/2fa/enable`, `POST /auth/2fa/disable` |
| Items | `GET /items` (q, type, categoryId, tag, favorite, view=active/archived/trash, fileType, dateFrom, dateTo, sort, page, pageSize), `POST /items`, `GET/PATCH/DELETE /items/:id`, `POST /items/:id/favorite`, `/archive`, `/unarchive`, `/restore`, `DELETE /items/:id/permanent`, `DELETE /items/trash` |
| Tags | `GET /tags` |
| Categories | `GET/POST /categories`, `PATCH/DELETE /categories/:id` |
| Attachments | `POST /items/:id/attachments` (multipart), `GET /attachments/:id/download`, `DELETE /attachments/:id` |
| Reminders | `GET/POST /reminders`, `PATCH/DELETE /reminders/:id`, `POST /reminders/:id/done` |
| Notifications | `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all` |
| Dashboard | `GET /dashboard` |
| Settings | `PATCH /settings/profile`, `PATCH /settings/preferences`, `POST /settings/password`, `DELETE /settings/account` |
| Backup | `POST /backup/export`, `POST /backup/import` |

## 6. Roadmap

1. Architecture and database design (this document, Prisma schema, migrations).
2. Backend foundation and authentication (sessions, CSRF, rate limits, 2FA, reset).
3. Items, tags and categories (with field encryption, archive, trash).
4. Encrypted file storage, downloads, quota, backup/restore.
5. Frontend shell, auth pages, dashboard, item views, forms, dropzone, previews.
6. Search/filter/sort, favourites, reminders, notifications, expiry alerts.
7. Security review and full test run (SQLite and PostgreSQL).
8. Production build, Docker, deployment guide.
