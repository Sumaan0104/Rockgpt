# RockGPT Hidden Admin Console (`/suman-admin`)

Production security-hardened administration console for RockGPT.

## Architecture Overview

- **Isolated Admin UI (`rockgpt-admin`)**: Separate React + TypeScript + Vite SPA built into `rockgpt-backend/admin-dist`. Never bundled into Next.js (`rockgpt-frontend`), `robots.txt`, or `sitemap.xml`.
- **Server-Side Gate (`rockgpt-backend/admin/`)**: All authentication, trusted-device validation, Argon2id verification, TOTP replay defense, atomic 2-attempt 6-hour lockouts, CSRF verification, step-up 2FA checks, and audit logging execute strictly on the backend server.
- **Same-Origin Proxy (`rockgpt-frontend/proxy.ts`)**: Fast-path stealth 404 — any request to `ADMIN_PATH` lacking a valid-format `__Host-rg_admin_dev` device cookie and not matching `GET <ADMIN_PATH>/enroll?token=<64-hex>` immediately returns standard Next.js `404` **without calling the backend**. Valid device/enrollment requests forward the real visitor IP via `x-forwarded-client-ip` authenticated with a shared secret header (`ADMIN_PROXY_SECRET` or `INTERNAL_SERVICE_KEY`), and are relayed only if the backend validates the token hash (`X-Rockgpt-Admin-Routed: 1`).

---

## Environment Variables

Configure these in `rockgpt-backend/.env` (and Render):

| Variable | Description |
| --- | --- |
| `ADMIN_PATH` | Hidden mount path (default `/suman-admin`). Set the same value in `rockgpt-frontend` (Vercel) so Next.js server proxy matches it. |
| `ADMIN_ENC_KEY` | 32+ char key for AES-256-GCM encryption of stored TOTP secrets and rotated provider API keys (falls back to `JWT_SECRET` if unset). |
| `BACKUP_ENCRYPTION_KEY` | 32+ char key for AES-256-GCM encrypted daily backups (falls back to `ADMIN_ENC_KEY` or `JWT_SECRET` if unset). |
| `ADMIN_PROXY_SECRET` | 32+ char shared secret sent from `rockgpt-frontend/proxy.ts` (`x-admin-proxy-secret`) so Render trusts `x-forwarded-client-ip` (falls back to `INTERNAL_SERVICE_KEY`). |
| `ADMIN_TRUSTED_PROXIES` | Comma-separated proxy IPs or IPv4 CIDRs allowed to supply `X-Forwarded-For` when direct peer matches (e.g. `127.0.0.1,::1,10.0.0.0/8`). |
| `ADMIN_ALERT_EMAIL` | Destination email for failed attempts, lockouts, and new logins (defaults to admin email). |
| `RESEND_API_KEY` / `BREVO_API_KEY` / `SENDGRID_API_KEY` / `POSTMARK_SERVER_TOKEN` | **Required HTTPS Email API key** for admin security alerts (SMTP is disabled for admin alerts). |
| `ADMIN_ALERT_FROM` | Verified sender address used for HTTPS alert API calls (e.g. `"RockGPT Security Alerts <alerts@yourdomain.com>"`). |
| `ADMIN_PUBLIC_ORIGIN` | Primary origin allowed for strict `Origin` header checks (e.g. `https://rockgpt-ten.vercel.app`). |

Configure in `rockgpt-frontend` (Vercel):

- `ADMIN_PATH=/suman-admin` (server-side only; **never** prefix with `NEXT_PUBLIC_`)
- `ADMIN_PROXY_SECRET` (or `INTERNAL_SERVICE_KEY`, matching `rockgpt-backend`)
- `BACKEND_URL` (e.g. `https://rockgpt.onrender.com`)

---

## Setup & Operations CLI (`rockgpt-backend`)

Install exact pinned dependencies and build the isolated admin UI:

```bash
cd rockgpt-admin
npm ci --omit=dev
npm run build

cd ../rockgpt-backend
npm ci --omit=dev
```

### 1. Create the Single Admin Account

Enforces 14+ char password (Argon2id), generates an encrypted TOTP secret (`otpauth://` URI for your authenticator app), and prints 10 single-use recovery codes once:

```bash
cd rockgpt-backend
npm run admin:create
```

Save the TOTP secret / scan URI and store the 10 recovery codes offline. Refuses to create a second admin account if one already exists.

### 2. Enroll a Trusted Browser / Device

Generate a single-use enrollment link (valid for **10 minutes**):

```bash
cd rockgpt-backend
npm run admin:enroll -- --label="My Laptop Chrome"
```

Open the printed URL in your browser (use `http://localhost:3000/suman-admin/enroll?token=...` or `https://rockgpt-ten.vercel.app/suman-admin/enroll?token=...` so `__Host-` cookies bind cleanly). Opening the link once stores only the SHA-256 hash in MongoDB, sets a `__Host-` device cookie (`HttpOnly; Secure; SameSite=Strict`), and redirects to `/suman-admin`. Any second open returns `404`.

### 3. Early Unblock After Lockout

Two failed attempts (Step 1 password + Step 2 TOTP/recovery combined) block both the IP address and device ID for **6 hours** across restarts and tabs. To list active lockouts or unblock early:

```bash
cd rockgpt-backend
npm run admin:unblock
npm run admin:unblock -- --all
# Or targeted:
npm run admin:unblock -- --ip=1.2.3.4 --device=<deviceId>
```

### 4. Encrypted Daily Backups

Manual run + round-trip decryption verification:

```bash
cd rockgpt-backend
npm run admin:backup
```

Automated daily backups are scheduled in `.github/workflows/daily_backup.yml` (add `MONGODB_URI`, `BACKUP_ENCRYPTION_KEY`, and `JWT_SECRET` in GitHub Repository Secrets).

---

## Running Admin Commands From Your PC Against Production DB

Because Render free-tier web services do not expose persistent interactive shells (or when you prefer running owner-only commands locally from your own machine), you can run every admin CLI command directly from your PC against the **production MongoDB Atlas database** cleanly:

1. **Allowlist your current IP in MongoDB Atlas**: Open MongoDB Atlas -> Network Access -> temporarily add your current public IP (or ensure Atlas access permits your connection).
2. **Pull production secrets into your local shell session only** (from Render -> Environment -> `MONGODB_URI`, `JWT_SECRET`, `ADMIN_ENC_KEY`, `BACKUP_ENCRYPTION_KEY`, `ADMIN_PATH`, `ADMIN_PUBLIC_ORIGIN`, `ADMIN_ALERT_EMAIL`, `RESEND_API_KEY`). Do **not** commit production keys into Git.
3. **Set session variables in PowerShell (Windows)** or **Bash (macOS/Linux)** inside `rockgpt-backend`:

**Windows PowerShell (recommended):**
```powershell
cd rockgpt-backend
$env:MONGODB_URI = "mongodb+srv://<prod-user>:<prod-pass>@cluster.mongodb.net/rockgpt?retryWrites=true&w=majority"
$env:JWT_SECRET = "<exact-production-JWT_SECRET>"
$env:ADMIN_ENC_KEY = "<exact-production-ADMIN_ENC_KEY>"
$env:BACKUP_ENCRYPTION_KEY = "<exact-production-BACKUP_ENCRYPTION_KEY>"
$env:ADMIN_PATH = "/suman-admin"
$env:ADMIN_PUBLIC_ORIGIN = "https://rockgpt-ten.vercel.app"
$env:ADMIN_ALERT_EMAIL = "mansurisumaan@gmail.com"
$env:RESEND_API_KEY = "<exact-production-RESEND_API_KEY>"

# Now run any production admin CLI command:
npm run admin:create
npm run admin:enroll -- --label="Owner Laptop Chrome"
npm run admin:unblock
npm run admin:backup
```

**macOS / Linux Bash:**
```bash
cd rockgpt-backend
export MONGODB_URI="mongodb+srv://..."
export ADMIN_ENC_KEY="<exact-production-ADMIN_ENC_KEY>"
export BACKUP_ENCRYPTION_KEY="<exact-production-BACKUP_ENCRYPTION_KEY>"
export ADMIN_PATH="/suman-admin"
export ADMIN_PUBLIC_ORIGIN="https://rockgpt-ten.vercel.app"
npm run admin:enroll -- --label="Owner Mac"
```

> [!IMPORTANT]
> **Critical rules when running CLI scripts against production:**
> - `ADMIN_ENC_KEY` (and `JWT_SECRET`) on your PC **must match** Render's `ADMIN_ENC_KEY` identically whenever running `npm run admin:create` — otherwise Render will be unable to decrypt the stored TOTP secret!
> - `npm run admin:enroll` prints a URL starting with `$ADMIN_PUBLIC_ORIGIN$ADMIN_PATH/enroll?token=...` (e.g. `https://rockgpt-ten.vercel.app/suman-admin/enroll?token=...`). Always open that link on your browser over `https://` so the `__Host-rg_admin_dev` cookie binds directly to `rockgpt-ten.vercel.app`.
> - When finished, clear shell variables or close your terminal window and remove any temporary Atlas IP entry.

---

## Automated Security Verification

Run the admin security integration suite:

```bash
cd rockgpt-backend
npm run test:admin
```

---

## Remaining Security Risks (Honest Disclosure)

1. **Local Development Over Plain HTTP on Non-`localhost` Hosts**: Browsers restrict `__Host-` and `Secure` cookies over plain HTTP on non-localhost IPs (such as `127.0.0.1` or LAN IPs); always test locally using `http://localhost:3000` (or HTTPS TLS termination) and deploy over HTTPS in production.
2. **Remaining Non-Production-Critical `npm audit` Advisories**: Both `rockgpt-backend` and `rockgpt-admin` report **0 vulnerabilities**. After upgrading `rockgpt-frontend` to `next@16.5.3`, `next-auth@5.0.0-beta.32`, `dompurify@^3.5.3`, `papaparse@^5.7.2`, `@vercel/otel@^2.3.0`, `@vercel/blob@^3.0.1`, and `katex@^0.19.8`, `npm audit --omit=dev` in `rockgpt-frontend` reports **0 high/critical vulnerabilities**; only 6 moderate build/dev-time advisories remain (`esbuild` inside `drizzle-kit` dev CLI and `postcss-selector-parser` inside `@tailwindcss/typography` CSS compile plugin).
3. **Host Proxy & Shared Secret Rotation (`ADMIN_PROXY_SECRET`)**: `rockgpt-frontend/proxy.ts` authenticates forwarded visitor IPs using `ADMIN_PROXY_SECRET` (or `INTERNAL_SERVICE_KEY`). Keep this secret 32+ chars and synchronized between Vercel and Render, and rotate immediately if exposed.
4. **MongoDB Atlas Network & App-Layer Backup Key Custody**: `AdminAuditLog` immutability hooks prevent Mongoose deletes/updates in application code, and backups are encrypted with AES-256-GCM; however, anyone possessing direct database credentials (`MONGODB_URI`) plus `ADMIN_ENC_KEY` / `BACKUP_ENCRYPTION_KEY` can tamper at the raw database layer. Use separate least-privilege keys, Atlas IP allowlists, and hardware MFA on MongoDB Atlas, GitHub, Render, and Vercel.
5. **Dual Streaming Path Telemetry**: When Next.js streams chat responses directly via Vercel without falling back to Express, token/cost counts rely on estimated `char/4` counts synced back to MongoDB (`/api/chats/:id/messages`) unless routed directly through Express `/api/chat`.
