import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit } from '@/lib/rateLimit'
import { unlockReadyTasks } from '@/lib/unlock'
import { sendPushToUser } from '@/lib/push'
import { TRACKS } from '@/lib/constants'

// Edit a live project's structure (admin/ops only): a task's dependencies
// and approver, add a task, remove a task. Runs with the service role
// because the task guard freezes these columns for direct writes; the role
// check here is the authorization. Returns the episode's full task list so
// the page can replace its state in one go.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TASK_SELECT = '*, assignee:users!assignee_id(*), approver:users!approver_id(*)'
const COMPLETE = new Set(['done', 'approved'])

type TaskRow = {
  id: string
  episode_id: string
  label: string
  status: string
  dep_task_ids: string[] | null
  client_revision_task_ids: string[] | null
  template_task_id: number
}

function isUuidList(v: unknown, max = 100): v is string[] {
  return Array.isArray(v) && v.length <= max && v.every(x => typeof x === 'string' && UUID_RE.test(x))
}

/** True if giving `taskId` these deps would create a cycle. */
function createsCycle(taskId: string, newDeps: string[], tasks: TaskRow[]): boolean {
  const deps = new Map(tasks.map(t => [t.id, t.id === taskId ? newDeps : (t.dep_task_ids ?? [])]))
  const seen = new Set<string>()
  const stack = [...newDeps]
  while (stack.length) {
    const id = stack.pop()!
    if (id === taskId) return true
    if (seen.has(id)) continue
    seen.add(id)
    stack.push(...(deps.get(id) ?? []))
  }
  return false
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = checkRateLimit(`task-structure:${user.id}`, 60)
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } })
  }

  const admin = createAdminClient()
  const { data: caller } = await admin.from('users').select('id, role, active').eq('id', user.id).maybeSingle()
  if (!caller || caller.active === false || (caller.role !== 'admin' && caller.role !== 'ops_manager')) {
    return NextResponse.json({ error: 'Only admins and ops managers can change a project’s tasks' }, { status: 403 })
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const action = body.action

  // Resolve the episode from the request.
  let episodeId: string
  if (action === 'create') {
    if (typeof body.episodeId !== 'string' || !UUID_RE.test(body.episodeId)) {
      return NextResponse.json({ error: 'Invalid episodeId' }, { status: 400 })
    }
    episodeId = body.episodeId
  } else if (action === 'update' || action === 'delete') {
    if (typeof body.taskId !== 'string' || !UUID_RE.test(body.taskId)) {
      return NextResponse.json({ error: 'Invalid taskId' }, { status: 400 })
    }
    const { data: t } = await admin.from('tasks').select('episode_id').eq('id', body.taskId).maybeSingle()
    if (!t) return NextResponse.json({ error: 'Task not found' }, { status: 404 })
    episodeId = t.episode_id
  } else {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  }

  const { data: episode } = await admin.from('episodes').select('id, guest_name, client_label, archived').eq('id', episodeId).maybeSingle()
  if (!episode) return NextResponse.json({ error: 'Project not found' }, { status: 404 })
  if (episode.archived) return NextResponse.json({ error: 'This project is delivered. Restore it before changing its tasks.' }, { status: 409 })

  const { data: rows } = await admin
    .from('tasks')
    .select('id, episode_id, label, status, dep_task_ids, client_revision_task_ids, template_task_id')
    .eq('episode_id', episodeId)
  const tasks = (rows ?? []) as TaskRow[]
  const byId = new Map(tasks.map(t => [t.id, t]))

  const { data: userRows } = await admin.from('users').select('id, active')
  const activeUserIds = new Set((userRows ?? []).filter(u => u.active !== false).map(u => u.id))

  const validateApprover = (v: unknown): { ok: true; value: string | null } | { ok: false; error: string } => {
    if (v === null || v === '') return { ok: true, value: null }
    if (typeof v !== 'string' || !UUID_RE.test(v) || !activeUserIds.has(v)) return { ok: false, error: 'Choose an active team member as approver' }
    return { ok: true, value: v }
  }
  const validateDeps = (v: unknown, selfId: string | null): { ok: true; value: string[] } | { ok: false; error: string } => {
    if (!isUuidList(v)) return { ok: false, error: 'Invalid dependencies' }
    const unique = [...new Set(v)].filter(id => id !== selfId)
    if (unique.some(id => !byId.has(id))) return { ok: false, error: 'Dependencies must be tasks in this project' }
    return { ok: true, value: unique }
  }

  let message = 'Saved'
  let newAssigneeToNotify: { userId: string; taskId: string; label: string } | null = null

  if (action === 'update') {
    const taskId = body.taskId as string
    const update: Record<string, unknown> = {}

    if ('depTaskIds' in body) {
      const deps = validateDeps(body.depTaskIds, taskId)
      if (!deps.ok) return NextResponse.json({ error: deps.error }, { status: 400 })
      if (createsCycle(taskId, deps.value, tasks)) {
        return NextResponse.json({ error: 'That would make tasks wait on each other in a loop' }, { status: 400 })
      }
      update.dep_task_ids = deps.value
    }
    if ('approverId' in body) {
      const approver = validateApprover(body.approverId)
      if (!approver.ok) return NextResponse.json({ error: approver.error }, { status: 400 })
      update.approver_id = approver.value
      update.requires_approval = approver.value !== null
    }
    if (Object.keys(update).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })

    const { error } = await admin.from('tasks').update(update).eq('id', taskId)
    if (error) {
      console.error('[task-structure] update failed:', error.message)
      return NextResponse.json({ error: 'Could not save. Please try again.' }, { status: 500 })
    }
  }

  if (action === 'create') {
    const label = typeof body.label === 'string' ? body.label.trim() : ''
    if (!label || label.length > 200) return NextResponse.json({ error: 'Give the task a name (max 200 characters)' }, { status: 400 })
    if (typeof body.track !== 'string' || !(TRACKS as readonly string[]).includes(body.track)) {
      return NextResponse.json({ error: 'Unknown track' }, { status: 400 })
    }
    if (typeof body.assigneeId !== 'string' || !activeUserIds.has(body.assigneeId)) {
      return NextResponse.json({ error: 'Choose an active team member as assignee' }, { status: 400 })
    }
    const approver = validateApprover(body.approverId ?? null)
    if (!approver.ok) return NextResponse.json({ error: approver.error }, { status: 400 })
    const deps = validateDeps(body.depTaskIds ?? [], null)
    if (!deps.ok) return NextResponse.json({ error: deps.error }, { status: 400 })
    let dueDate: string | null = null
    if (body.dueDate != null && body.dueDate !== '') {
      if (typeof body.dueDate !== 'string' || isNaN(new Date(body.dueDate).getTime())) {
        return NextResponse.json({ error: 'Invalid deadline' }, { status: 400 })
      }
      dueDate = new Date(body.dueDate).toISOString()
    }
    let brief: string | null = null
    if (body.brief != null) {
      if (typeof body.brief !== 'string' || body.brief.length > 10000) return NextResponse.json({ error: 'Brief is too long' }, { status: 400 })
      brief = body.brief.trim() || null
    }

    const depsMet = deps.value.every(id => COMPLETE.has(byId.get(id)!.status))
    const status = depsMet ? 'in_progress' : 'locked'
    const nextSeq = tasks.reduce((m, t) => Math.max(m, t.template_task_id ?? 0), 0) + 1

    const { data: created, error } = await admin.from('tasks').insert({
      episode_id: episodeId,
      template_task_id: nextSeq,
      label,
      track: body.track,
      assignee_id: body.assigneeId,
      status,
      // A locked task keeps its deadline and starts with it when unlocked.
      due_date: dueDate,
      due_days: null,
      dep_task_ids: deps.value,
      requires_approval: approver.value !== null,
      approver_id: approver.value,
      brief,
    }).select('id').single()
    if (error || !created) {
      console.error('[task-structure] create failed:', error?.message)
      return NextResponse.json({ error: 'Could not add the task. Please try again.' }, { status: 500 })
    }
    if (status === 'in_progress') newAssigneeToNotify = { userId: body.assigneeId, taskId: created.id, label }
    message = status === 'locked' ? `Added "${label}". It starts when its dependencies are done.` : `Added "${label}"`
  }

  if (action === 'delete') {
    const taskId = body.taskId as string
    const target = byId.get(taskId)!
    if (tasks.length <= 1) return NextResponse.json({ error: 'A project needs at least one task' }, { status: 400 })
    // Detach the task everywhere first so nothing waits on a task that no
    // longer exists, then delete it (its comments go with it).
    const dependents = tasks.filter(t => t.id !== taskId && (
      (t.dep_task_ids ?? []).includes(taskId) || (t.client_revision_task_ids ?? []).includes(taskId)
    ))
    for (const t of dependents) {
      const { error } = await admin.from('tasks').update({
        dep_task_ids: (t.dep_task_ids ?? []).filter(id => id !== taskId),
        client_revision_task_ids: (t.client_revision_task_ids ?? []).filter(id => id !== taskId),
      }).eq('id', t.id)
      if (error) {
        console.error('[task-structure] detach failed:', error.message)
        return NextResponse.json({ error: 'Could not remove the task. Please try again.' }, { status: 500 })
      }
    }
    const { error } = await admin.from('tasks').delete().eq('id', taskId)
    if (error) {
      console.error('[task-structure] delete failed:', error.message)
      return NextResponse.json({ error: 'Could not remove the task. Please try again.' }, { status: 500 })
    }
    message = `Removed "${target.label}"`
  }

  // A change can satisfy a locked task's dependencies: start it now.
  const { unlockedTaskIds } = await unlockReadyTasks(admin, episodeId)

  if (newAssigneeToNotify && newAssigneeToNotify.userId !== user.id) {
    const n = newAssigneeToNotify
    const { error } = await admin.from('notifications').insert({
      user_id: n.userId,
      type: 'task_unlocked',
      title: 'New task started',
      body: `"${n.label}" is now in progress for ${episode.guest_name} / ${episode.client_label}`,
      task_id: n.taskId,
      episode_id: episodeId,
      read: false,
    })
    if (error) console.error('[task-structure] notification failed:', error.message)
    sendPushToUser(n.userId, { title: 'New task started', body: `"${n.label}" is now in progress`, url: `/episodes/${episodeId}`, tag: 'task_unlocked' }).catch(() => {})
  }

  const { data: fresh } = await admin.from('tasks').select(TASK_SELECT).eq('episode_id', episodeId).order('template_task_id', { ascending: true })
  return NextResponse.json({ ok: true, message, unlockedTaskIds, tasks: fresh ?? [] })
}
