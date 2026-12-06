import { NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { sendPushToUser } from '@/lib/push'
import { compareToWorkspaceToday, cronDedupSinceISO, isOverdue } from '@/lib/utils'

// Vercel cron: runs daily at 9 AM UTC
// vercel.json: { "path": "/api/task-notifications-check", "schedule": "0 9 * * *" }

export async function GET(request: Request) {
  // Fail closed: if CRON_SECRET is not configured, refuse to run at all.
  // (The old check silently skipped auth when the env var was missing.)
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    console.error('[task-notifications-check] CRON_SECRET is not set — refusing to run')
    return NextResponse.json({ error: 'Cron endpoint not configured' }, { status: 500 })
  }
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  // Load notification settings (+ workspace timezone for day comparisons)
  const { data: settingsRows } = await supabase
    .from('workspace_settings')
    .select('task_notifications, timezone')
    .limit(1)

  const settingsRow = settingsRows?.[0] as { task_notifications?: { deadline_reminder?: boolean; overdue?: boolean; review_nudge?: boolean; client_wait?: boolean }; timezone?: string } | undefined
  const taskNotifs = settingsRow?.task_notifications ?? { deadline_reminder: true, overdue: true }
  const reminderEnabled = taskNotifs.deadline_reminder !== false
  const overdueEnabled = taskNotifs.overdue !== false
  const reviewNudgeEnabled = taskNotifs.review_nudge !== false
  const clientWaitEnabled = taskNotifs.client_wait !== false
  const tz = settingsRow?.timezone || undefined

  if (!reminderEnabled && !overdueEnabled && !reviewNudgeEnabled && !clientWaitEnabled) {
    return NextResponse.json({ skipped: true, reason: 'all notifications disabled' })
  }

  // Load all admin users to notify on overdue
  const { data: admins } = await supabase
    .from('users')
    .select('id')
    .eq('role', 'admin')

  const adminIds = (admins ?? []).map((a: { id: string }) => a.id)

  // Dedup window: "already notified within the last 23 hours" — safe against
  // re-runs and independent of server timezone (the cron runs every 24h).
  const dedupSince = cronDedupSinceISO()

  const { data: tasks } = await supabase
    .from('tasks')
    .select('*, assignee:users!assignee_id(*), episode:episodes(*)')
    .not('due_date', 'is', null)
    .not('status', 'in', '("approved","done","locked","in_review")')

  let reminded = 0
  let overdueCount = 0
  const nudges = await sendNudges(supabase, { reviewNudgeEnabled, clientWaitEnabled })

  if (!tasks) return NextResponse.json({ reminded: 0, overdue: 0, ...nudges })

  for (const task of tasks) {
    if (!task.due_date || !task.assignee) continue
    // Compare against "today" in the workspace timezone (from
    // workspace_settings.timezone, fallback WORKSPACE_TIMEZONE env, then UTC)
    // — not the server's UTC day.
    const dayComparison = compareToWorkspaceToday(task.due_date, tz)
    const isPastDue = isOverdue(task.due_date, task.status)
    const isDueToday = dayComparison === 0 && !isPastDue

    const episodeSuffix = task.episode
      ? ` for ${task.episode.guest_name} / ${task.episode.client_label}`
      : ''

    // ── Deadline reminder (due today) ───────────────────────────────────────
    if (reminderEnabled && isDueToday) {
      // NOTE: use .limit(1), not .single() — .single() errors when more than
      // one row matches, which reads as "none found" and inserts duplicates.
      const { data: existingReminder } = await supabase
        .from('notifications')
        .select('id')
        .eq('task_id', task.id)
        .eq('type', 'task_deadline_reminder')
        .gte('created_at', dedupSince)
        .limit(1)

      if (!existingReminder || existingReminder.length === 0) {
        const notifBody = `"${task.label}" is due today${episodeSuffix}`

        await supabase.from('notifications').insert({
          user_id: task.assignee.id,
          type: 'task_deadline_reminder',
          title: 'Task due today',
          body: notifBody,
          task_id: task.id,
          episode_id: task.episode_id,
          read: false,
        })

        await sendPushToUser(task.assignee.id, {
          title: 'Task due today',
          body: notifBody,
          url: task.episode_id ? `/episodes/${task.episode_id}` : '/',
          tag: 'task_deadline_reminder',
        })

        reminded++
      }
    }

    // ── Overdue notification ────────────────────────────────────────────────
    // Not for Client Action: the client holds those, and the client-wait
    // follow-up below covers them instead.
    if (overdueEnabled && isPastDue && task.track !== 'Client Action') {
      const { data: existingOverdue } = await supabase
        .from('notifications')
        .select('id')
        .eq('task_id', task.id)
        .eq('type', 'task_overdue')
        .gte('created_at', dedupSince)
        .limit(1)

      if (!existingOverdue || existingOverdue.length === 0) {
        const notifBody = `"${task.label}" is overdue${episodeSuffix}`

        await supabase.from('notifications').insert({
          user_id: task.assignee.id,
          type: 'task_overdue',
          title: 'Overdue task',
          body: notifBody,
          task_id: task.id,
          episode_id: task.episode_id,
          read: false,
        })

        await sendPushToUser(task.assignee.id, {
          title: 'Overdue task',
          body: notifBody,
          url: task.episode_id ? `/episodes/${task.episode_id}` : '/',
          tag: 'task_overdue',
        })

        // Notify all admins (except if the assignee is an admin themselves)
        for (const adminId of adminIds) {
          if (adminId === task.assignee.id) continue
          await supabase.from('notifications').insert({
            user_id: adminId,
            type: 'task_overdue',
            title: `Overdue: ${task.assignee.name}`,
            body: notifBody,
            task_id: task.id,
            episode_id: task.episode_id,
            read: false,
          })
          await sendPushToUser(adminId, {
            title: `Overdue: ${task.assignee.name}`,
            body: notifBody,
            url: task.episode_id ? `/episodes/${task.episode_id}` : '/',
            tag: 'task_overdue',
          })
        }

        overdueCount++
      }
    }
  }

  return NextResponse.json({ reminded, overdue: overdueCount, ...nudges })
}

const HOUR_MS = 60 * 60 * 1000
const REVIEW_STALE_HOURS = 24
const CLIENT_WAIT_DAYS = 3

// Daily nudges:
// - review: the approver of a task that has sat in review for 24h+ (once a day)
// - client wait: the assignee of a Client Action task the client has held for
//   3+ days, then every 3 days
async function sendNudges(
  supabase: SupabaseClient,
  opts: { reviewNudgeEnabled: boolean; clientWaitEnabled: boolean }
): Promise<{ reviewNudges: number; clientNudges: number }> {
  let reviewNudges = 0
  let clientNudges = 0
  const now = Date.now()

  const alreadySent = async (taskId: string, type: string, sinceMs: number) => {
    const { data } = await supabase
      .from('notifications')
      .select('id')
      .eq('task_id', taskId)
      .eq('type', type)
      .gte('created_at', new Date(sinceMs).toISOString())
      .limit(1)
    return (data ?? []).length > 0
  }
  const deliver = async (row: { user_id: string; type: string; title: string; body: string; task_id: string; episode_id: string }) => {
    const { error } = await supabase.from('notifications').insert({ ...row, read: false })
    if (error) { console.error('[task-notifications-check] nudge insert failed:', error.message); return false }
    await sendPushToUser(row.user_id, { title: row.title, body: row.body, url: `/episodes/${row.episode_id}`, tag: row.type }).catch(() => {})
    return true
  }

  if (opts.reviewNudgeEnabled) {
    const { data: reviews } = await supabase
      .from('tasks')
      .select('id, label, episode_id, approver_id, review_started_at, episode:episodes!inner(guest_name, client_label, archived)')
      .eq('status', 'in_review')
      .eq('requires_approval', true)
      .not('approver_id', 'is', null)
      .lt('review_started_at', new Date(now - REVIEW_STALE_HOURS * HOUR_MS).toISOString())
      .eq('episode.archived', false)
    for (const t of reviews ?? []) {
      if (await alreadySent(t.id, 'review_reminder', now - 23 * HOUR_MS)) continue
      const ep = t.episode as unknown as { guest_name: string; client_label: string }
      const hours = Math.floor((now - new Date(t.review_started_at!).getTime()) / HOUR_MS)
      const waited = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} hours`
      if (await deliver({
        user_id: t.approver_id!,
        type: 'review_reminder',
        title: 'Review waiting',
        body: `"${t.label}" for ${ep.guest_name} / ${ep.client_label} has waited ${waited} for your review`,
        task_id: t.id,
        episode_id: t.episode_id,
      })) reviewNudges++
    }
  }

  if (opts.clientWaitEnabled) {
    const { data: waits } = await supabase
      .from('tasks')
      .select('id, label, episode_id, assignee_id, updated_at, episode:episodes!inner(guest_name, client_label, archived)')
      .eq('track', 'Client Action')
      .in('status', ['in_progress', 'revision'])
      .lt('updated_at', new Date(now - CLIENT_WAIT_DAYS * 24 * HOUR_MS).toISOString())
      .eq('episode.archived', false)
    for (const t of waits ?? []) {
      if (!t.assignee_id) continue
      if (await alreadySent(t.id, 'client_wait_reminder', now - (CLIENT_WAIT_DAYS * 24 - 1) * HOUR_MS)) continue
      const ep = t.episode as unknown as { guest_name: string; client_label: string }
      const days = Math.floor((now - new Date(t.updated_at).getTime()) / (24 * HOUR_MS))
      if (await deliver({
        user_id: t.assignee_id,
        type: 'client_wait_reminder',
        title: 'Waiting on client',
        body: `${ep.client_label} has had "${t.label}" for ${ep.guest_name} for ${days} days. Time to follow up?`,
        task_id: t.id,
        episode_id: t.episode_id,
      })) clientNudges++
    }
  }

  return { reviewNudges, clientNudges }
}
