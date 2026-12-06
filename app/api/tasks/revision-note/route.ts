import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit } from '@/lib/rateLimit'
import { MAX_REVISION_NOTE, stackRevisionOnBrief } from '@/lib/briefRevision'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Stores an internal Send Back reason on the task itself, stacked on top of
// its brief, so the assignee still has it after the notification is cleared.
// Runs with the service role because approvers can be members, and the task
// guard freezes `brief` for members. Authorization is checked here instead:
// the caller must be admin/ops or the task's approver, and the task must
// already be in revision (the send back itself succeeded).
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = checkRateLimit(`revision-note:${user.id}`, 30)
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    )
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const { taskId, note } = body as { taskId?: unknown; note?: unknown }
  if (typeof taskId !== 'string' || !UUID_RE.test(taskId)) {
    return NextResponse.json({ error: 'Invalid taskId' }, { status: 400 })
  }
  if (typeof note !== 'string' || !note.trim() || note.length > MAX_REVISION_NOTE) {
    return NextResponse.json({ error: 'Invalid note' }, { status: 400 })
  }

  const admin = createAdminClient()
  const [{ data: task }, { data: caller }] = await Promise.all([
    admin.from('tasks').select('id, status, brief, approver_id, submission_count').eq('id', taskId).maybeSingle(),
    admin.from('users').select('role, active').eq('id', user.id).maybeSingle(),
  ])
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 })
  if (!caller || caller.active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const isManager = caller.role === 'admin' || caller.role === 'ops_manager'
  if (!isManager && task.approver_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (task.status !== 'revision') {
    return NextResponse.json({ error: 'Task is not in revision' }, { status: 409 })
  }

  const newBrief = stackRevisionOnBrief(task.brief, {
    kind: 'internal',
    note,
    // The next submission will be this version.
    version: (task.submission_count ?? 0) + 1,
  })
  const { data: updated, error } = await admin
    .from('tasks')
    .update({ brief: newBrief })
    .eq('id', taskId)
    .eq('status', 'revision')
    .select('id, brief')
    .maybeSingle()
  if (error || !updated) {
    console.error('[revision-note] brief update failed:', error?.message)
    return NextResponse.json({ error: 'Could not save the revision note' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, brief: updated.brief })
}
