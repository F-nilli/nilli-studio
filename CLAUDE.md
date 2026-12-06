# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev    # dev server
npm run build  # production build
npm run lint   # ESLint
```

No test suite configured.

## Stack

Next.js 16 (App Router) · React 19 · Supabase (Postgres + Auth + Realtime) · Tailwind CSS v4 · Vercel (deploy + cron)

## Project Purpose

Production management app for Nilli Studio video agency. Manages podcast episode pipelines across 5 clients with dependency-based task unlocking and multi-channel notifications.

## Routing & Auth

- `app/(auth)/` — all protected routes (dashboard, calendar, board, episodes, profile, settings, analytics)
- `app/api/` — API routes (admin, episodes, tasks, notifications, push, slack, cron endpoints). All routes other than the cron endpoints and `app/api/v1/*` require a logged-in session (`supabase.auth.getUser()` check).
- `app/api/v1/` — external read-only API, see **External API** below
- Auth pages (`/login`, `/signup`, etc.) live outside the `(auth)` group
- `middleware.ts` wraps all routes via `lib/supabase/middleware.ts` to refresh sessions

## Supabase Clients

Three clients in `lib/supabase/` — use the right one:
- `client.ts` — browser/client components
- `server.ts` — Server Components and API routes (cookie-based)
- `admin.ts` — service role, for API routes that bypass RLS

## Data Model

Core tables: `users`, `episodes`, `tasks`, `comments`, `notifications`, `api_keys`, `clients`, `task_templates`, `workspace_settings`, `task_history`, `pipeline_triggers`, `episode_images`, `comment_reactions`, `comment_reads`, `activity_log`, `message_notifications`, `push_subscriptions`, `user_quotas` (unused since Dec 2026; output quotas were removed)

- Episodes carry `client_key`/`client_label` snapshots from the `clients` table (not FKs)
- Tasks have `dep_task_ids: uuid[]` — ids of other rows in `tasks` on the same episode. `template_task_id` is the seq number within the pipeline template; `due_days` carries the template's days-before-release offset
- **Episode creation is server-side and all-or-nothing**: `POST /api/episodes/create` (admin/ops only) via `lib/episodeCreate.ts` — dep wiring happens in ONE bulk insert; on task failure the episode row is deleted again. Pipeline auto-spawn (`/api/episodes/check-triggers`) uses the same creator
- **Unlocking** has ONE implementation: `lib/unlock.ts` (used by `/api/tasks/unlock-deps` and the cron safety net in `/api/overdue-check`), plus the `trg_unlock_dependent_tasks` DB trigger as lowest-level safety net. Locked tasks have no due date; it is computed **at unlock time** (release date − `due_days` × `episodes.rush_factor`, at release time, in the workspace timezone), then floored so no task unlocks overdue: at least 24h, capped at release (`lib/rushSchedule.ts`, mirrored in the DB trigger by `supabase/migration_rush_deadlines.sql`). `rush_factor` is set at creation when there is less time than the template needs (Rush badge)
- `api_keys` stores only a SHA-256 hash (`key_hash`) + non-secret `key_prefix`; the plaintext key is shown once at creation and never persisted. RLS is enabled with no policies — only reachable via the service-role client.

**Task status flow:** `locked → in_progress → in_review → approved | revision → done` (`approved` tasks count as complete for unlocking; `done` is the no-approval completion path). `ready` exists in the DB check constraint as a reserved future stage but is not used by the flow today.

Tasks with `requires_approval: true` must be approved (by their named approver, or admin) before dependents unlock. The `guard_task_update` DB trigger enforces the workflow and freezes structural columns for non-admin/ops callers; updates issued by other triggers (depth ≥ 2) are system actions and pass.

## Roles

Defined in `lib/types.ts`: `admin`, `ops_manager`, `member`
- admin only: manage team (`canManageTeam`), analytics (`canAccessAnalytics`), delete episodes
- admin + ops_manager: manage clients/templates (`canManageClients`), edit dates (`canEditDates`), approve (`canApprove`), see all episodes (`canSeeAllEpisodes`), settings (`canAccessSettings`), create projects (`canCreateProject`)

## Templates

Pipelines live in the **`task_templates` table** (per client + `template_name`; NULL name = 'Default'). Episodes are generated from them server-side by `/api/episodes/create`; each task copies `due_days` so its due date can be computed when it unlocks.

## Client correction rounds

Client-requested corrections are started atomically by the service-role-only
`start_client_revision_round` RPC. Selected completed dependencies receive
`client_revision_parent_id` and return to revision with the selected deadline.
`completionStatus` is shared across all task screens: these corrections finish
as done without review. The DB closes Client Action after all selected tasks
complete, and re-locks it if completion is reverted. Internal review decisions
clear the bypass marker and retain normal approver routing. Apply
`supabase/migration_client_revision_rounds.sql` before deploying this code.
Existing stuck tasks are not automatically reclassified.

## Live project structure

Admins/ops change a live project's tasks from the project page (Add task form, and "Project structure" in each task's expand panel: waits on, approver, remove). All writes go through the service-role `/api/tasks/structure` route (role check, cycle check, detaches removed tasks from dependents, then `unlockReadyTasks`). Deactivated members never get new work: create/spawn routes fall back to the creator and drop inactive approvers; the deactivate dialog hands over queued and active tasks, approvals and template steps, and aborts if any handover write fails.

## Task briefs

Per-task `tasks.brief` is the main instruction channel (shown on the assignee's dashboard card, queued cards, approver review cards and project task rows via `BriefPreview`). Revision asks are stacked on top of the brief as labelled plain-text blocks (`lib/briefRevision.ts`): Client Requested Changes accepts an optional review link + per-task instructions (`/api/tasks/client-changes`), and an internal Send Back reason is stored by the service-role `/api/tasks/revision-note` route (approvers can be members, whose `brief` column is frozen by the guard). Briefs can also be written per task in the New Project form (`briefs` map on `/api/episodes/create`). No Slack alerts for briefs, by Francis's choice.

## Workflow motion

Presentation primitives live in `components/motion/WorkflowMotion.tsx`. Motion uses 180–220 ms transitions and respects reduced motion. `withSaveMotion` observes existing save results without changing writes, errors, callbacks or undo timing. Save feedback persists outside task modals. Resize and badge effects do not replay on unchanged data refreshes.

## Live screens and deadlines

Dashboard, board, calendar and episode detail use `useLiveRefresh`: coalesced task/episode events, reconnect/focus recovery and a two-minute visible-tab recovery refresh (30 seconds if Realtime is disconnected). Client state must reconcile refreshed props without resetting form drafts. Deadline styling ticks every 10 seconds. Overdue means the exact timestamp has passed; review age is shown separately. Daily notification scheduling remains unchanged.

## Notifications

1. **In-app** — `notifications` table + Supabase Realtime
2. **Slack** — per-user webhook in profile, sent via `lib/slack.ts` (Block Kit)
3. **Web Push** — VAPID keys, `lib/push.ts`, `/api/push/`

Cron jobs (Vercel, `vercel.json`): `/api/task-notifications-check` runs daily 9:00 UTC (due-today + overdue notices, no overdue notice for Client Action tasks; `review_reminder` to approvers after 24h in review; `client_wait_reminder` to the Client Action assignee after 3 days, then every 3 days; each toggleable in Settings → Notifications). `/api/overdue-check` also exists (older overlapping checker + unlock safety net) and can be added to `vercel.json` if wanted. Both refuse to run unless `CRON_SECRET` is set and presented as a Bearer token. Day boundaries ("due today") are computed in the workspace timezone: `workspace_settings.timezone`, falling back to the `WORKSPACE_TIMEZONE` env var, then UTC.

## External API

Read-only API for external developers, versioned under `app/api/v1/`:
- `GET /api/v1` — health check + endpoint list
- `GET /api/v1/episodes` — list episodes (`client_key`, `archived`, `limit`, `offset` query params)
- `GET /api/v1/episodes/[id]` — one episode + its tasks

Auth is via API key: `Authorization: Bearer nilli_live_...`, validated by `lib/apiKeys.ts` against `api_keys.key_hash`. No write endpoints exist. Internal-only fields (notes, footage URLs, approver IDs, dep IDs, etc.) are deliberately excluded from responses — only update the field allowlist in `app/api/v1/episodes/route.ts` and `[id]/route.ts` if a field is genuinely safe for external consumption.

Admins manage keys from Settings → Notifications → API Keys, backed by `app/api/admin/api-keys/` (`GET`/`POST`) and `app/api/admin/api-keys/[id]/` (`DELETE`, soft-revoke via `revoked_at`).

## Creator portal foundation

`/portal-admin` and `/api/portal/admin/*` require active admin/ops. `/api/portal/me` and invoice PDFs verify a bearer token against a separate creator Supabase Auth project and enforce an explicit client mapping. Never register creators in the staff auth project. Apply `supabase/migration_creator_portal.sql`; configuration and activation gates are documented in `PORTAL_SETUP.md`. The static separate-origin invoice UI is `public/creator-portal/live.html`; its public config points to app.nillistudio.com. Deploy public/creator-portal as a separate static Vercel project at portal.nillistudio.com; root index.html and live.html share the Creator/Brand entrance. Brand is coming soon. See PORTAL_LAUNCH.md. QBO OAuth/webhooks and the daily reconciliation cron are read-only integrations. No invitations or payments are sent. All new tables/functions are service-role-only.

## Key Files

| File | Purpose |
|------|---------|
| `lib/types.ts` | All TS interfaces + role helpers |
| `lib/episodeCreate.ts` | Server-side all-or-nothing episode + task creation |
| `lib/unlock.ts` | The single unlock implementation (deps met → in_progress + due date) |
| `lib/deliver.ts` | Episode delivery/archive + its notifications |
| `lib/push.ts` | Web-push sender (VAPID) |
| `lib/rateLimit.ts` | In-memory fixed-window rate limiter for API routes |
| `lib/apiKeys.ts` | API key generation, hashing, validation |
| `lib/utils.ts` | Date/timezone helpers, status labels/colors, `cn()` |
| `supabase/schema.sql` + `supabase/migration_*.sql` | DB schema. `schema.sql` covers the core tables; everything since is a dated migration — run all of them for a fresh setup (see SETUP.md) |

## Environment Variables

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
CRON_SECRET
NEXT_PUBLIC_VAPID_PUBLIC_KEY
VAPID_PRIVATE_KEY
VAPID_SUBJECT
WORKSPACE_TIMEZONE   # optional fallback; canonical value is workspace_settings.timezone
```

## CLAUDE.md Maintenance

Keep this file under 200 lines. When making significant changes to this codebase — new routes, new tables, new notification channels, new clients/templates, role changes, or new environment variables — update the relevant section of this file. Remove outdated entries rather than appending.

Portal QBO connections/accounts/tickets are scoped to an HMAC of environment and expected company; use lib/portal/core qboScope(). Run migration_portal_scoped_connections.sql before this version. Legacy NULL-scope rows are quarantined. Never roll back to unscoped account readers after activation. Disconnect must stop sync before revocation and retain pending credentials on failure.

Historical invoice uploads use service-only portal_manual_invoices and private portal-invoice-archive storage. Downloads verify account ownership before 60-second signed URLs; never expose storage paths to creators. QBO reconciliation never touches manual records. Apply migration_portal_manual_invoices.sql before deployment.

Manual billing now supports PDF/JPEG/PNG and attachment replacement. Apply migration_portal_manual_attachments.sql. QBO customer IDs are optional; manual-only accounts use the existing configured scope and can be enabled without a live QBO connection.

Portal identities are in portal_clients (separate from production clients/template groups). portal_accounts.client_id now references portal_clients; preserve account IDs and use the explicit portal_clients relationship for creator reads. Apply migration_portal_clients.sql before code deployment. Template associations use production client ID + normalized template name; never infer by label. Archive via portal_set_client_active disables access; restore does not enable it. Creator production reads use a service-only allowlisted view joined through stable episode origins and current template associations. Apply migration_portal_production.sql before the production/library code. Apply migration_portal_completion_sync.sql after the original production migration. Per Francis, the production archive (archived/published_at) is authoritative for Library membership, including manual completion and automatic all-tasks completion. Restoring a project removes it from Library. No independent publication checkbox. Frame.io links are added explicitly, never extracted from internal notes or footage URLs. Creator and preview requests use the same creator() account checks.

## Standing UX standard

Read `UX_STANDARD.md` for every new build or UX/UI change. Francis's baseline includes skeletons, subtle purposeful motion, local save feedback, stable drafts and accessible uploads. Consult the four saved references proactively; reuse `WorkflowMotion` and respect reduced motion. Portal panel drafts remain mounted across tab/collapse changes; no extra polling is required.

Creator home/production refresh every 60 seconds; library/invoices/package every five minutes, only while visible and online. Focus/online recovery is deduplicated for 15 seconds. Package reads reuse a five-minute session-local cache cleared on signout; explicit refresh bypasses it. Unchanged responses preserve markup; errors retain last loaded content. Admin project status refresh runs every 60 seconds only in the expanded Production tab, preserves link drafts and deduplicates focus/initial loads.

Creator dashboard/settings: apply migration_portal_dashboard.sql before release. Staff-only package summaries live in portal_client_packages. episodes.release_timezone records the scheduler device zone on create/release edit; legacy release times fall back to workspace timezone in the read-only portal view. Task deadline calculations are unchanged. Creator preferences/profile use separate auth user metadata (never authorization); secure email/password updates require current-password sign-in and are blocked in staff preview. Currency rates are shared via Next Data Cache for three hours; original invoice currencies remain authoritative. Analytics stay disconnected until a real channel integration exists.

## Sponsorship opportunities

See `SPONSORSHIPS.md`. Apply `migration_portal_sponsorships.sql` before activation. Creator `/api/portal/sponsorships` writes require a real creator session; preview is read-only. Staff review/intake uses `/api/portal/admin/sponsorships`; only creators accept placements. All mutations use the service-only `portal_sponsor_mutate` RPC, serialized per creator to prevent overbooking. Approved share pages expose allowlisted public offer details through random tokens. Brand requests currently go by email to Nilli; announcement previews do not send email. No analytics connectors, automated mail delivery or conversion tracking are implemented by this release.

Sponsorship launch is admin-only (Sept 28): active admin role required for staff API/screen; creator routes blocked and public offers disabled until explicit release. Nilli always owns Frame.io workspaces; future integration uses Nilli server-side credentials and client/project-scoped review links, never creator/brand API connections.

Compute policy: Realtime events coalesce within 500ms and server refreshes are limited to one per two seconds per tab. The 10-second deadline clock is browser-only. Board task queries join active, unarchived episodes to exclude historical tasks. No shared caching of authenticated client data.
