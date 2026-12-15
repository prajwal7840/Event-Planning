# Post-deployment security checklist

Complete every required item before accepting public traffic. Never commit `.env.production` or secrets to Git.

## Required before launch

1. Use a real HTTPS domain for `CLIENT_ORIGIN` and `APP_BASE_URL`. Redirect HTTP to HTTPS at the load balancer or reverse proxy.
2. Configure a valid TLS certificate for the application and MySQL. Keep `DB_SSL=true` and do not set `DB_SSL_REJECT_UNAUTHORIZED=false` in production.
3. Store `JWT_SECRET`, `HEALTHCHECK_TOKEN`, `RESEND_API_KEY`, and database credentials in the hosting platform's secret manager—not in source control.
4. Configure Resend with a verified sending domain and set `INVITATION_FROM_EMAIL` to an address on that domain. Test registration, email verification, and password reset delivery.
5. Use the dedicated `gather_app` database user or an equivalent least-privilege account. Do not deploy with MySQL `root`.
6. Apply and confirm the security migrations:

   ```powershell
   npm run migrate:security
   npm run check:security-schema
   ```

7. Set `ACCOUNT_SECURITY_SCHEMA_VERSION=7` only after the check reports `"ready": true`.
8. Start with `npm run start:prod`. Do not bypass a startup validation error.

## Required operational controls

1. Restrict database network access to the application host or private network. Do not expose MySQL to the public internet.
2. Enable automated encrypted backups and test a restore at least quarterly.
3. Configure error monitoring, uptime monitoring, and alert delivery. Alert on repeated 5xx responses, health-check failures, excessive 429s, and database connection failures.
4. Retain and review `audit_log` entries. Restrict who can query or export them.
5. If multiple app instances run, replace the built-in in-memory rate limiter with a shared gateway or Redis-backed limiter.
6. Set reverse-proxy request-body limits and timeouts to values no weaker than the application defaults.
7. Rotate the database password, JWT secret, health token, and Resend API key on a schedule and immediately after suspected exposure.

## Verify after deployment

1. `GET /api-docs` returns 404 unless documentation was intentionally enabled for a protected internal environment.
2. `GET /api/health` returns 404 without the health token and 200 with it.
3. Five wrong passwords lock a known account for 15 minutes; a correct login clears prior failures.
4. A newly registered production user cannot sign in until verification succeeds.
5. Password reset invalidates existing sessions.
6. Confirm cookies are marked `HttpOnly`, `Secure`, and `SameSite=Strict`.
7. Run `npm audit --omit=dev --json` in the deployment pipeline and fail the build if it reports high or critical vulnerabilities.

## Ongoing review

Run a qualified penetration test before major releases and at least annually. Review dependencies, access logs, audit logs, database grants, and backup recovery results regularly.
