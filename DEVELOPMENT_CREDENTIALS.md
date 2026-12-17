# Authentication & Account Provisioning Guide

Default passwords and static demo credential tables have been removed from this repository.

## Setting Up Access

1. **Environment Configuration**: Configure all database and cryptographic secrets (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME`, `SESSION_SECRET`, `EMAIL_ENCRYPTION_KEY`, `ALLOWED_ORIGINS`) via server-side environment variables or a protected `.env` file on the server.
2. **Initial Administrator**: When deploying to a fresh MySQL database, register the first Admin user via `/login` using a strong unique password (`>= 8` characters). Public admin registration automatically locks once an administrator exists.
3. **Staff & Customer Accounts**: Create staff and customer accounts from the authenticated ERP interface (**Settings → User Management**, **HRMS → Employees**, or **CRM → Customers**) with unique passwords, and rotate any previously shared credentials immediately.
