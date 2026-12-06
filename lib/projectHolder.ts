import type { Task, User } from '@/lib/types'

// Who has a project right now, for the board card: the assignees of tasks
// being worked on, the approvers of tasks in review, or the client when only
// a Client Action task is open.

export type ProjectHolder =
  | { kind: 'team'; text: string; names: string[] }
  | { kind: 'client'; days: number; label: string }
  | null

const DAY_MS = 24 * 60 * 60 * 1000

export function getProjectHolder(tasks: Task[], allUsers: User[], nowMs: number = Date.now()): ProjectHolder {
  const active = tasks.filter(t => t.status === 'in_progress' || t.status === 'revision' || t.status === 'in_review')
  if (active.length === 0) return null

  const nameOf = (id: string | null | undefined) => allUsers.find(u => u.id === id)?.name.split(' ')[0] ?? null
  const team = active.filter(t => t.track !== 'Client Action')

  if (team.length === 0) {
    // Only the client is holding it. updated_at is when the Client Action
    // task last changed, normally the moment it opened.
    const since = Math.max(...active.map(t => new Date(t.updated_at).getTime()).filter(Number.isFinite))
    const days = Number.isFinite(since) ? Math.max(0, Math.floor((nowMs - since) / DAY_MS)) : 0
    return { kind: 'client', days, label: active[0].label }
  }

  const working = new Set<string>()
  const reviewing = new Set<string>()
  for (const t of team) {
    if (t.status === 'in_review') reviewing.add(nameOf(t.approver_id) ?? 'admins')
    else {
      const n = nameOf(t.assignee_id)
      if (n) working.add(n)
    }
  }
  const parts: string[] = []
  if (working.size > 0) {
    const names = [...working]
    const single = names.length === 1 ? team.filter(t => t.status !== 'in_review') : []
    parts.push(single.length === 1 ? `${names[0]} · ${single[0].label}` : names.join(', '))
  }
  if (reviewing.size > 0) parts.push(`review: ${[...reviewing].join(', ')}`)
  return { kind: 'team', text: parts.join(' · '), names: [...working, ...reviewing] }
}
