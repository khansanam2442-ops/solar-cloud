# SolarPulse SaaS Management Platform — Hostinger Production Deployment Guide

This application is an **independent Node.js (Express + React 19 + MySQL 8)** control plane located in `/saas-platform/` that provisions and governs multiple isolated **Rejoy Solar ERP** tenant instances.

---

## 1. Why HTTP 403 Forbidden Happens on Hostinger (`cloud.klyiatechnology.com`)

When Apache/LiteSpeed (`hcdn` / `hpanel`) returns **403 Forbidden** on `/` and **Hostinger's static 404 HTML page** on `/login` and `/api/health`:

1. **Node.js App / Reverse Proxy Not Routing Domain Traffic**: Traffic is landing on Hostinger's static Apache/LiteSpeed `public_html/` folder instead of the running Node.js Express server (`app.cjs` / `dist/server.cjs`).
2. **Missing `index.html` in Document Root**: The unbuilt source folder (`src/`, `server/`, `package.json`) or an empty `public_html/` folder has no `index.html`, and directory browsing (`Options -Indexes`) is disabled, so LiteSpeed returns **403 Forbidden** on `/`.
3. **Proxy Host Header Mismatch (`CSRF_ORIGIN_MISMATCH`)**: Behind Hostinger's `hcdn` / LiteSpeed reverse proxy, `X-Forwarded-Host` carries `cloud.klyiatechnology.com` while `Host` may carry `127.0.0.1:3100`. `server/middleware/security.ts` now validates `X-Forwarded-Host`, `Host`, and `SAAS_BASE_URL`.

---

## 2. Hostinger Deployment Configuration (Recommended: Hostinger Node.js Web App)

Deploy `/saas-platform/` as a **Node.js Web Application** on `cloud.klyiatechnology.com`:

| Hostinger Setting | Exact Value |
| :--- | :--- |
| **Domain** | `cloud.klyiatechnology.com` |
| **Node.js Version** | `20.x` or `22.x` |
| **Application Root** | `saas-platform` (folder containing `package.json`, `app.cjs`, `dist/`) |
| **Build Command** | `npm ci && npm run build` |
| **Start Command / Startup File** | `npm start` (or startup file `app.cjs`) |
| **Application Port** | Assigned automatically by Hostinger via `PORT` (fallback `3100`) |
| **Permissions** | Directories `755`, Files `644`, `.env` `600` (never `777`) |

### Production `.htaccess` (Only needed if Hostinger routes static files via `public_html/`)
If your Hostinger plan routes `cloud.klyiatechnology.com` through `public_html/` before proxying to Node.js:
- Copy `saas-platform/dist/*` (including `.htaccess` with `DirectoryIndex index.html`, `index.html`, and `assets/`) into `public_html/`.
- **Do not** leave unbuilt `.env`, `sql/`, `scripts/`, `server/`, or `server.cjs` exposed in `public_html/` (`.htaccess` explicitly denies web access to them).
- Note: On Hostinger Shared Hosting where Apache `[P]` (`mod_proxy`) is disabled, use Hostinger's built-in **Node.js Application** hosting or VPS Nginx reverse proxy so `/api/*` reaches Express.

### VPS Nginx Reference Configuration (If using Hostinger KVM VPS)
```nginx
server {
    listen 80;
    server_name cloud.klyiatechnology.com;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_cache_bypass $http_upgrade;
    }
}
```

---

## 3. Required `.env` Settings (`saas-platform/.env`)

```ini
NODE_ENV=production
PORT=3100
SAAS_BASE_URL=https://cloud.klyiatechnology.com
ERP_BASE_DOMAIN=erp.klyiatechnology.com
ERP_PUBLIC_URL=https://erp.klyiatechnology.com

SAAS_DB_HOST=127.0.0.1
SAAS_DB_PORT=3306
SAAS_DB_NAME=u123456_saas_ctrl
SAAS_DB_USER=u123456_saas_usr
SAAS_DB_PASS=YOUR_STRONG_PASSWORD
SAAS_DB_SSL=false

TENANT_DB_HOST=127.0.0.1
TENANT_DB_PORT=3306
TENANT_DB_ADMIN_USER=u123456_saas_usr
TENANT_DB_ADMIN_PASS=YOUR_STRONG_PASSWORD
TENANT_DB_PREFIX=u123456_org_
TENANT_DB_USE_SHARED_CRED=true

SAAS_ENCRYPTION_KEY=REPLACE_WITH_32_PLUS_CHAR_RANDOM_SECRET
SAAS_SESSION_SECRET=REPLACE_WITH_32_PLUS_CHAR_RANDOM_SECRET
SAAS_BRIDGE_SECRET=REPLACE_WITH_32_PLUS_CHAR_RANDOM_SECRET
```

*Note for Hostinger Shared/Cloud MySQL:* Set `TENANT_DB_USE_SHARED_CRED=true` if your MySQL user does not have `CREATE USER` privilege, and pre-create tenant databases in hPanel if `CREATE DATABASE` is restricted.

---

## 4. Security & Firewall Checklist

- **Directory & File Permissions**:
  ```bash
  find /path/to/saas-platform -type d -exec chmod 755 {} \;
  find /path/to/saas-platform -type f -exec chmod 644 {} \;
  chmod 600 /path/to/saas-platform/.env
  ```
- **ModSecurity / Hostinger CDN (`hcdn`)**:
  - Allow JSON `POST`/`PUT`/`PATCH`/`DELETE` requests to `/api/*` with `X-CSRF-Token` and cookies.
  - Bypass edge HTML caching for `/api/*` (`Cache-Control: no-store` is sent automatically).
- **Zero Web Storage**: Authentication and CSRF tokens are held strictly in MySQL (`saas_sessions`), `HttpOnly; Secure; SameSite` cookies, and in-memory JavaScript state.

---

## 5. Post-Deployment Verification Checklist

```bash
curl -i https://cloud.klyiatechnology.com/
# Expected: HTTP/2 200 text/html (SaaS Control UI)

curl -i https://cloud.klyiatechnology.com/login
# Expected: HTTP/2 200 text/html (SPA login fallback)

curl -i https://cloud.klyiatechnology.com/api/health
# Expected: HTTP/2 200 application/json {"ok":true,"status":"ONLINE",...}

curl -i https://cloud.klyiatechnology.com/api/auth/bootstrap-status
# Expected: HTTP/2 200 application/json {"success":true,"dbConnected":true,...}
```

Then open `https://cloud.klyiatechnology.com/login`, create or sign in as Super Admin, and confirm the dashboard loads cleanly.
