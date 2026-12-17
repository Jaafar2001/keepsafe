# KeepSafe – Security review

This document records how each security requirement is met, how it is tested,
and the known limitations. Test files are in `server/tests/`.

## Threats considered

| Threat | Mitigation | Tested in |
|---|---|---|
| Password guessing | bcrypt cost 12; per-IP rate limit on auth routes (20 / 15 min); per-account lockout (5 failures → 15 min); constant-time path for unknown emails | `auth.test.js` (lockout, rate limit) |
| Stolen session cookie | `HttpOnly`, `SameSite=Strict`, `Secure` + `__Host-` prefix in production; only SHA-256 of the token stored; 30-min idle + 7-day absolute expiry; logout-everywhere; per-device revoke | `auth.test.js`, `files.test.js` (sessions) |
| Session fixation | Every sign-in deletes the previous session and issues a new token | `auth.test.js` |
| Idle session kept alive by the open tab | Notification polling sends `X-Background-Request`, which doesn't count as activity | `reminders.test.js` |
| CSRF | `SameSite=Strict` + double-submit token (`ks_csrf` cookie ↔ `X-CSRF-Token` header) on every non-GET request, including login | `auth.test.js` |
| Access to another user's data (IDOR) | Every query is scoped by `userId`; foreign IDs return 404, indistinguishable from missing | `items.test.js`, `files.test.js`, `reminders.test.js` |
| Mass assignment | Zod schemas whitelist fields; `userId` is never read from input | `auth.test.js` |
| Database or disk theft | AES-256-GCM (HKDF-derived keys) for descriptions, notes, URLs, storage locations, file names, 2FA secrets and **all files**; ciphertext bound to its owner (AAD), so rows/files can't be swapped | `crypto.test.js`, `items.test.js`, `files.test.js` |
| Tampered files | GCM auth tag verified on every download; failure returns `INTEGRITY_ERROR` | `files.test.js` |
| Malicious uploads | Extension allow-list **and** magic-byte check; no HTML/SVG/executables; random server-side names; path components stripped; size and quota limits; all-or-nothing batches | `files.test.js` |
| Stored XSS | React escapes output; saved links must be `http(s)`; strict CSP (`script-src 'self'`, `style-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`); downloads are always `attachment` with `nosniff` and `sandbox` CSP; previews render from blobs | `items.test.js`, browser walkthrough |
| Account enumeration | Login and forgot-password responses are identical for unknown emails. Registration does reveal taken emails (it must) and is rate-limited; set `REGISTRATION_ENABLED=false` after creating your account | `auth.test.js` |
| Reset-link leakage | 256-bit single-use token, 30-min expiry, hashed in DB, placed in the URL **fragment** (never sent to servers/Referer), removed from the address bar on load; reset signs out all sessions | `auth.test.js` |
| 2FA bypass / replay | TOTP verified with ±1 step; used step stored to block replays; challenge token is HMAC-signed and expires in 5 min; recovery codes hashed and single-use; disabling needs password + code | `auth.test.js`, `crypto.test.js` |
| Secrets in logs | Logger records method, path (no query), status, duration. Bodies, cookies and headers are never logged; metadata keys that look sensitive are redacted; emails masked; Prisma errors logged by code only | Manual audit (below) |
| Backup theft | Backups are gzip + AES-256-GCM with a scrypt-derived key (N=2^15) from a passphrase the user chooses (≥ 12 chars); export requires the account password; imports are re-validated (schema, file types, quota, decompression limit) | `files.test.js` |
| Payment fraud / forged webhooks | Hosted Paystack checkout (no card data in KeepSafe); server-generated references stored before checkout; Premium only after `GET /transaction/verify` confirms success **and** matching plan, email and account; webhooks need a valid HMAC-SHA512 signature (timestamped `Paystack-Signature` with 5-min tolerance, or legacy `X-Paystack-Signature`) over the raw body, then state is re-fetched from Paystack's API, so payload contents are never trusted; idempotent handlers; Paystack email tokens encrypted at rest; checkout/manage links must be on paystack.com | `billing.test.js` |
| Caching of private data | `Cache-Control: no-store` on every API response | `auth.test.js` |
| Silent bcrypt truncation | Passwords over 72 bytes are rejected instead of truncated | `auth.test.js` |

## Manual audit performed

After a full browser session (register, seed 10 items with files, 2FA set-up, backup export):

- `grep` of the server log for the test email, password, passphrase, passport number, note text and `token=` → **0 matches**.
- Upload folder: directories `0700`, files `0600`, no plaintext (`%PDF`, note text) found.
- `strings` on the SQLite file for the passport number, note text, storage location and bank URL → **0 matches**.
- Response headers on `/`: CSP as above, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, no `X-Powered-By`.
- `npm audit` (server and client): **0 vulnerabilities**. (The Prisma CLI pulls in `effect` and `deepmerge-ts` versions with advisories; they're pinned to patched releases with `overrides`.)

## Known limitations

- **Titles and tags are stored in plaintext** so lists and tag filters stay fast. Keep secrets in the description, note or file, not the title. Expiry/reminder notifications and emails include item titles.
- **One server key.** `ENCRYPTION_KEY` protects all users' data. Losing it makes encrypted data unrecoverable, so back it up separately from the database. There is no automatic key rotation; to rotate, export per-user backups, reset the database with the new key, and import them.
- **The server can decrypt.** This is encryption at rest, not end-to-end encryption: someone with both the database and `ENCRYPTION_KEY` (or control of the running server) can read the data.
- **On Vercel (serverless)**, each function instance keeps its own rate-limit counters, so the per-IP limits are weaker there. These protections are stored in the database and hold across instances: per-account lockout (5 failures → 15 min), the one-reset-email-per-2-minutes cooldown, and session expiry. Files go to a **private** Blob store as ciphertext under random names, and the cron endpoint requires `CRON_SECRET`.
- **Per-IP rate-limit counters are in memory** (per process; account lockout is in the database). For several instances, use a shared store such as `rate-limit-redis`, and run the scheduler on one instance only (`ENABLE_SCHEDULER=false` elsewhere).
- **Lockout can be triggered by someone else** who knows your email (a deliberate trade-off against brute force). It lasts 15 minutes and doesn't affect existing sessions.
- **Free-text search decrypts the user's matching items in memory.** That's fine up to tens of thousands of items per user.
- Files up to `MAX_UPLOAD_MB` are processed in memory. Backups hold the whole export in memory, so keep `MAX_BACKUP_MB` in line with server RAM.
