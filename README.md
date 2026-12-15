# Gather

An event planning web app for hosts, vendors and guests. Plan an event, find a venue and services that fit, manage bookings and budget, and invite your guests.

Built with Node.js, Express and MySQL, with a plain HTML, CSS and JavaScript front end (no build step).

![Gather landing page](docs/screenshots/landing.png)

## What it does

- **Hosts** create events, search venues and services by date, guest count and budget, request bookings, track expenses and invite guests.
- **Vendors** list venues and services, set their availability and respond to booking requests.
- **Guests** see their invitations and RSVP.

| Host workspace | Vendor workspace |
|---|---|
| ![Host workspace with upcoming events and a budget summary](docs/screenshots/host.png) | ![Vendor workspace with listings and bookings](docs/screenshots/vendor.png) |

## Run it locally

You need Node.js 20 or later and MySQL 8.

1. Clone the repository and install dependencies:
   ```
   git clone https://github.com/prajwal7840/Event-Planning.git
   cd Event-Planning
   npm install
   ```
2. Create the database and load its structure:
   ```
   mysql -u root -p -e "CREATE DATABASE eventplanningdb CHARACTER SET utf8mb4"
   mysql -u root -p eventplanningdb -e "source db/schema.sql"
   ```
   `db/schema.sql` drops and recreates the app's tables, so only load it into a new, empty database.
3. Copy `.env.example` to `.env`. Set your MySQL login, and set `JWT_SECRET` to a random value of at least 32 characters.
4. Add the demo data, then start the app:
   ```
   npm run seed:demo
   npm run start:dev
   ```
5. Open <http://localhost:5000> and sign in with a demo account:

   | Role | Email | Password |
   |---|---|---|
   | Host | `demo.host@gather.local` | `GatherHost2026!` |
   | Guest | `demo.guest@gather.local` | `GatherGuest2026!` |
   | Vendor | `gather-sample-vendor@example.invalid` | `GatherVendor2026!` |

These accounts are for local use only. Running `npm run seed:demo` again resets their passwords and leaves other accounts alone. Never seed a production database.

Already have an older `eventplanningdb`? Apply the files in `migrations/` instead of loading the schema.

## Tests

| Command | What it runs |
|---|---|
| `npm test` | Unit and requirement tests |
| `npm run e2e` | API and browser tests against a temporary copy of the database structure |
| `npm run loadtest` | Load-testing console; see [loadtest/README.md](loadtest/README.md) |

## Project layout

| Folder | Contents |
|---|---|
| `public/` | Front end |
| `src/` | Routes, services, repositories and middleware |
| `db/`, `migrations/` | Database structure and changes to it |
| `test/`, `loadtest/` | Automated tests and load tests |
| `deploy/` | Scripts for running on an AWS EC2 server |

## Production settings

Checked-in launch profiles live in `config/env/`; they contain no secrets. Values supplied by the shell or the untracked `.env` file override the profile.

- Development: `npm run start:dev`
- Production: `npm run start:prod`

For production, create an untracked `.env` (or set equivalent hosting environment variables) containing at least `JWT_SECRET`, `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL_CA_FILE`, `CLIENT_ORIGIN`, `APP_BASE_URL`, and `HEALTHCHECK_TOKEN`. The production profile enables verified database TLS, disables API docs and self-service role switching, and causes startup to fail if the required security settings are missing.

Before a production launch, run `npm run migrate:security` to apply and record migrations 005 through 007, configure a verified Resend sender and API key, then set `ACCOUNT_SECURITY_SCHEMA_VERSION=7`. This enables verified-email sign-in, one-time password-reset tokens, server-side session revocation, security audit records, concurrency-safe invitation quotas, and failed-login lockouts. Follow the complete [post-deployment security checklist](docs/POST_DEPLOYMENT_CHECKLIST.md) before accepting public traffic.

## Architecture
The domain objects in `src/domain/entities.js` match the live schema inspected for this project: `User`, `VendorProfile`, `Event`, `Invitation`, `Venue`, `VendorOffering`, `Booking`, `Notification`, `AvailabilitySlot`, and `Expense`. `EventBudgetSummary` and `InviteeEvent` are read models for the two database views.

Routes delegate use cases to modules in `src/services/`; services own validation and workflow rules, while route files handle HTTP/authentication. All SQL is in `src/repositories/`, backed by the shared pool in `src/config/db.js`. Entity repositories provide `findById`, `findAll`, `create`, `update`, and `delete`; `ApplicationRepository` contains domain queries that need joins, transactions, views, or stored procedures. View repositories are read-only. Invitation persistence and its transaction are handled by the repository.

Repository mappings use the primary keys defined by the schema, including `availability_slot.slot_id` and `expense.expense_id`. The repositories for `v_event_budget_summary` and `v_invitee_event` are read-only. The API does not create or alter tables; load `db/schema.sql` first.

API base URL: `http://localhost:5000`
Gather landing page: `http://localhost:5000/`
Event planning workspace: `http://localhost:5000/app`
Interactive API docs: `http://localhost:5000/api-docs`
Health check: `GET http://localhost:5000/api/health`

Hosts can use **Invite guests** in the workspace sidebar to save invitations by email. Registered invitees receive an in-app update; unregistered invitees can be reached by sharing the personalized poster. Email delivery is available when `RESEND_API_KEY` and `INVITATION_FROM_EMAIL` are configured. Set `APP_BASE_URL` to the public Gather URL before enabling email delivery. Per-invite delivery results appear in the host guest list.

Public venue and offering searches use a shared in-memory cache for 30 seconds (`MARKETPLACE_CACHE_TTL_MS`, up to `MARKETPLACE_CACHE_MAX_ENTRIES`). The cache is cleared after listing, availability, and booking changes. Account, event, booking, invitation, budget, notification, and vendor-workspace responses are never shared through this cache.

## Authentication
Register: `POST /api/auth/register` (creates the account; production requires email verification before sign-in)
```json
{"name":"Test Host","email":"host@example.com","password":"StrongPass123!","role":"HOST","age":25,"phone":"+1 555 123 4567","city":"Amravati"}
```
Login: `POST /api/auth/login`
```json
{"email":"host@example.com","password":"StrongPass123!"}
```
Registration and login establish an `HttpOnly`, `Secure` (in production), `SameSite=Strict` session cookie. The browser app does not store access tokens in web storage. In non-production environments, responses also include a bearer token to support local API testing; production clients must use the session cookie.

Roles: `HOST`, `VENDOR`, `INVITEE`.

New passwords must be at least 8 characters and include an uppercase letter, lowercase letter, number, and special character. The API enforces this rule during registration; sign-in continues to accept existing passwords. Authentication and authorization are handled in layers. The auth service hashes passwords and issues signed JWTs at login. Protected-route middleware verifies the JWT and loads the current user and role from the database. Role middleware checks the roles allowed for a route, while services check access to specific records (for example, a host must own an event) and repositories apply those ownership conditions in their database queries. The password hash is never returned in the account response. Configure `JWT_SECRET` with at least 32 characters.

Vendor registration creates the `app_user` record. The vendor profile is created or updated when they add a service or venue; the vendor workspace can then manage listings and availability.

## Endpoint list

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | Health token in production | Check API and database |
| POST | `/api/auth/register` | Public | Register account |
| POST | `/api/auth/login` | Public | Login and get JWT |
| GET/PATCH | `/api/auth/profile` | Authenticated | Update profile and invitee contact-sharing preference |
| GET | `/api/events` | Host / invitee | List accessible events |
| POST | `/api/events` | Host | Create event |
| GET | `/api/events/:id` | Host / invitee | Event details |
| PUT | `/api/events/:id` | Host | Update own event |
| DELETE | `/api/events/:id` | Host | Delete own event |
| GET | `/api/venues?min_capacity=100&max_price=50000&location=Amravati` | Public | Search venues |
| POST | `/api/venues` | Vendor | Add venue |
| PATCH/DELETE | `/api/venues/:id` | Owning vendor | Update/delete venue |
| GET | `/api/offerings?category=Catering&attendees=100&max_price=30000` | Public | Search services/packages |
| POST | `/api/offerings` | Vendor | Add offering |
| GET | `/api/vendors/profile` | Vendor | Read profile and own listings |
| PATCH/DELETE | `/api/offerings/:id` | Owning vendor | Update/deactivate offering |
| GET/POST | `/api/availability` | Vendor | List/create availability slots |
| PATCH/DELETE | `/api/availability/:id` | Owning vendor | Change/remove availability |
| GET | `/api/bookings` | Host / vendor | List bookings visible to role |
| POST | `/api/bookings` | Host | Create pending booking |
| PATCH | `/api/bookings/:id/confirm` | Host / owning vendor | Confirm via stored procedure |
| PATCH | `/api/bookings/:id` | Host | Modify pending booking request |
| PATCH | `/api/bookings/:id/cancel` | Host / relevant vendor | Cancel booking |
| PATCH | `/api/bookings/:id/reject` | Relevant vendor | Reject pending booking |
| GET/POST | `/api/events/:id/expenses` | Host | List/create event expenses |
| PATCH/DELETE | `/api/expenses/:id` | Owning host | Update/remove expense |
| POST | `/api/events/:id/invitations` | Host | Add invitees |
| GET | `/api/invitations/mine` | Invitee | List invitations |
| PATCH | `/api/invitations/:id/rsvp` | Invitee | Accept/decline invitation |
| GET | `/api/events/:id/budget` | Host | Read budget view |
| GET | `/api/notifications` | Authenticated user | List notifications |
| PATCH | `/api/notifications/:id/read` | Authenticated user | Mark notification read |

## Example: create an event
`POST /api/events`, with an authenticated session cookie (or an API-client bearer token), body:
```json
{
  "name": "College Tech Fest",
  "event_type": "College Event",
  "event_date": "2026-12-15",
  "start_time": "10:00:00",
  "duration_hours": 5,
  "attendee_count": 100,
  "budget": 50000
}
```
`host_id` is taken from the JWT token, not from the request body.

## Important schema notes
- This code expects the column names in `db/schema.sql`, including `booking.start_datetime`, `booking.end_datetime`, `event.start_time`, and `v_event_budget_summary`.
- Booking confirmation calls `sp_confirm_booking(IN p_booking_id BIGINT UNSIGNED, IN p_agreed_price DECIMAL(12,2))`. The optional `agreed_price` request body can override the booking/listing price; the API passes `NULL` when it is omitted.
- Booking creation makes a `PENDING` booking. Do not directly set it to `CONFIRMED`; use the stored procedure and database validation rules.
- Vendor availability uses `availability_slot.start_datetime` / `end_datetime`. Search checks date/time slots when supplied; confirmation also checks availability, capacity, blocked times, and conflicting confirmed bookings in the database procedure/trigger.
- Confirmed bookings cannot be rescheduled through the API. Cancel and create a new request instead; pending requests can be updated by the event host.
- Do not expose passwords, password hashes, JWT secrets, or database credentials in API responses.
- Production hardening is built in: security headers, a strict CSP, request-size limits, origin-restricted CORS, rate limits, cookie sessions, CSRF origin checks, and disabled API docs. Set `NODE_ENV=production`, an HTTPS `CLIENT_ORIGIN`, `DB_SSL=true`, a non-root database user/password, a strong `JWT_SECRET`, and a private `HEALTHCHECK_TOKEN`. Terminate TLS at the load balancer or reverse proxy and set `TRUST_PROXY=true` only when that proxy is trusted. The built-in limiter is process-local; deploy a shared rate-limit store at the gateway when running more than one application instance.
- Do not run demo seeding or use demo passwords in production. Configure an email-verification, password-recovery, audit-log, monitoring, backup, and incident-response service before public launch. Review cancellation policy and ensure your stored procedures/triggers cover all booking concurrency cases.
