# CareerLink: local MariaDB VM hand-off

Companion to [HANDOFF.md](HANDOFF.md) (UI redesign). Branch `ui/redesign-v2-r1`. `npm run dev` now uses this database (changed 2026-12-01, not yet run). The owner commits and pushes.

## Working rules (from the owner)

- Do NOT run or test the app (token cost). Do NOT commit or push.
- Every reply: list every modified and new file with its repo path, delivered as a zip (concise name, repo-relative paths inside).
- Never commit `.env`, DB passwords or AWS keys.

## State (2026-11-30)

| Item    | Value                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------- |
| VM      | VMware Ubuntu 24.04, hostname `careerlinkdb`, IP `192.168.177.128` (VMnet8 NAT), user `wh4l3`   |
| Access  | VS Code Remote-SSH from Windows (host alias `careerlinkdb`)                                     |
| DB      | MariaDB 10.11.14 (backend notes were validated on 11.8). Database `careerlink`, utf8mb4         |
| DB user | `careerlink`@`%`, ALL on `careerlink.*`. Throwaway dev password, ask the owner, not in the repo |
| Network | `bind-address = 0.0.0.0`; port 3306 reachable from Windows (`Test-NetConnection` succeeded)     |
| Schema  | Loaded from `backend/test/fixtures/schema.sql`: 21 tables, 55 prefectures, seeded masters       |

## Verified

- Real backend on Windows (`npm run dev --prefix backend`, no mock) connects to the VM DB.
- `POST /api/auth/login` with dev headers returned `isFirstLogin: true`; rows appeared in `users`, `user_auth`, `user_roles` (role_id 1 = student).

## How to run

One-time setup on Windows:

1. Copy `backend/.env.example` to `backend/.env` and set `DB_HOST=192.168.177.128`, `DB_USER=careerlink`, `DB_PASSWORD=<dev password>`, `DB_NAME=careerlink`. Never commit it.
2. In `frontend/.env` set `VITE_USE_MOCK_AUTH=true` and `VITE_USE_DEV_BACKEND=true`.
3. `npm ci --prefix backend`

Then, with the VM running, in Windows PowerShell at the repo root (NOT in the VM terminal; the VM has no Node):

```powershell
npm run dev
```

Variables already set in the shell (`$env:DB_HOST` etc.) take priority over `backend/.env`.

Mock server fallback: set `VITE_USE_DEV_BACKEND=false`, then `npm run dev:mock`. `npm run dev:host` still uses the mock server (also with the flag `false`), so the dev-header login is not offered to the LAN.

Dev login (`backend/authorization/devAuthenticate.js`, skips Cognito): send `X-Dev-Sub` (required), `X-Dev-Groups` (`student` / `instructor`), `X-Dev-Name`.

```powershell
curl.exe -X POST http://localhost:3000/api/auth/login -H "X-Dev-Sub: test1" -H "X-Dev-Groups: student" -H "X-Dev-Name: Test Student"
```

Admin cannot be created by login (no assignment path yet). Promote on the VM: `UPDATE user_roles ur JOIN user_auth ua ON ua.users_id=ur.users_id SET ur.role_id=3 WHERE ua.auth_subject='<sub>';` (role ids: 1 student, 2 instructor, 3 admin).

## Pitfalls hit

- `$env:...` and `npm` were pasted into the VM terminal by mistake. They belong in Windows PowerShell.
- `schema.sql` fails with `Table 'users' already exists` if loaded twice. To reset: `DROP DATABASE careerlink; CREATE DATABASE careerlink CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`, then reload.
- The frontend still uses mock auth (`VITE_USE_MOCK_AUTH=true`). Real integration is Week 6 (`mySchedule.md`).

## Open items / next

1. Take a VMware snapshot of the VM in this clean state.
2. Decide how the frontend talks to the real backend locally (dev headers in `api/client.js` behind an env flag, or finish Cognito PKCE).
3. Optional: seed script for test companies / rounds / records, to replace `frontend/src/mocks/` before the 12/17 deletion.
4. Not yet run: `npm --prefix backend run test:db` (needs `TEST_DB_USER`, `TEST_DB_PASSWORD`, `TEST_DB_HOST`, `TEST_DB_PORT`; creates and drops its own `careerlink_test_*` databases, so the user needs CREATE/DROP privileges).
5. Before anything outside the owner's PC can reach the VM: change the DB password and restrict the `careerlink` user host.

## Frontend against the real backend (not yet verified)

After the setup in "How to run", pick a user in the dev login switcher. For admin, pick the admin entry once, then run on the VM: `UPDATE user_roles ur JOIN user_auth ua ON ua.users_id=ur.users_id SET ur.role_id=3 WHERE ua.auth_subject='dev-admin';` and log in again.
