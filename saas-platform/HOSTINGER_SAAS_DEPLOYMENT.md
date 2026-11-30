# SolarPulse SaaS Management Platform — Hostinger Production Deployment Guide

This application is an **independent Node.js (Express + React 19 + MySQL 8)** control plane located in `/saas-platform/` that provisions and governs multiple isolated **Rejoy Solar ERP** tenant instances.

---

## 1. Architecture Summary

| Component | Deployment Unit | Database Architecture |
| :--- | :--- | :--- |
| **SolarPulse SaaS Control Plane** | `/saas-platform/` (`dist/server.cjs`) | Dedicated MySQL 8 Control DB (`solar_saas_control`) |
| **Rejoy Solar ERP (Tenant Runtime)** | Workspace root (`/server.ts`) | Separate dedicated MySQL 8 DB per Organization (`solar_org_<slug>`) |

- Zero `localStorage`, `sessionStorage`, `IndexedDB`, or JSON file state.
- Server-side sessions in `saas_sessions` with `HttpOnly`, `Secure`, and `SameSite` cookies + CSRF token verification.
- Tenant database credentials, Razorpay secrets, and SMTP passwords are encrypted at rest with **AES-256-GCM**.
- Tenant ERP enforces subscription state, active user limits (`max_users`), and enabled package modules on the backend.

---

## 2. Hostinger Setup Steps

### A. Provision SaaS Control Plane Node.js App (e.g., `control.yourdomain.com`)
1. Create a MySQL 8 database in hPanel (e.g., `u123456_saas_ctrl`) and import `/saas-platform/sql/saas_control_schema.sql` (or allow auto-bootstrap on startup).
2. Configure environment variables in `/saas-platform/.env`:
   - `NODE_ENV=production`
   - `PORT=3100`
   - `SAAS_BASE_URL=https://control.yourdomain.com`
   - `ERP_PUBLIC_URL=https://erp.yourdomain.com`
   - `SAAS_DB_HOST`, `SAAS_DB_PORT`, `SAAS_DB_NAME`, `SAAS_DB_USER`, `SAAS_DB_PASS`
   - `TENANT_DB_USE_SHARED_CRED=true` (recommended on Hostinger shared MySQL where `CREATE USER` privilege is disabled, or `false` on VPS MySQL root)
   - `SAAS_ENCRYPTION_KEY` (32+ random characters)
   - `SAAS_SESSION_SECRET` (32+ random characters)
   - `SAAS_BRIDGE_SECRET` (shared secret matching ERP `SAAS_BRIDGE_SECRET`)
3. Build and start:
   ```bash
   cd saas-platform
   npm ci
   npm run build
   npm start
   ```
4. Open `https://control.yourdomain.com` and complete the **First-Run Super Admin Setup** screen.

### B. Configure Razorpay & SMTP
1. In **System Settings -> Payment Gateway**, enter Razorpay Key ID, Key Secret, and Webhook Secret.
2. Point Razorpay Webhooks to: `https://control.yourdomain.com/api/webhooks/razorpay` (subscribe to `payment.captured` and `order.paid`).
3. In **System Settings -> SMTP Email**, configure SMTP host, port, credentials, and send a verification email.

### C. Connect Rejoy Solar ERP (e.g., `erp.yourdomain.com` & `*.erp.yourdomain.com`)
In the root ERP `.env` file, add:
```env
SAAS_BRIDGE_URL=https://control.yourdomain.com
SAAS_BRIDGE_SECRET=<same-secret-as-saas-platform>
ERP_BASE_DOMAIN=erp.yourdomain.com
```
Once configured:
- Every ERP request resolves the tenant securely via subdomain (`acme.erp.yourdomain.com`), custom domain (`erp.acmesolar.in`), `/t/:slug`, or signed `solar_tenant_slug` cookie.
- Suspended or expired subscriptions immediately receive HTTP `402` and block ERP access until renewed.
- Disabled package modules receive HTTP `403 PACKAGE_MODULE_RESTRICTED` on backend API endpoints and `/sync/push`.
