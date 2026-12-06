import { endOfDay, addDays } from 'date-fns'
import type { Task } from '@/lib/types'
import { isOverdue, parseDate } from '@/lib/utils'

// Groups a person's active tasks by how soon they need attention, instead of
// by status. Each group is sorted by deadline (soonest first). "Today" and
// "This week" use the viewer's local day.

export type UrgencyKey = 'overdue' | 'today' | 'week' | 'later' | 'none'

export const URGENCY_LABELS: Record<UrgencyKey, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Next 7 days',
  later: 'Later',
  none: 'No deadline',
}

const ORDER: UrgencyKey[] = ['overdue', 'today', 'week', 'later', 'none']

export function urgencyOf(task: Pick<Task, 'due_date' | 'status'>, nowMs: number = Date.now()): UrgencyKey {
  if (isOverdue(task.due_date, task.status)) return 'overdue'
  if (!task.due_date) return 'none'
  const due = parseDate(task.due_date).getTime()
  const now = new Date(nowMs)
  if (due <= endOfDay(now).getTime()) return 'today'
  if (due <= endOfDay(addDays(now, 7)).getTime()) return 'week'
  return 'later'
}

export function groupByUrgency<T extends Pick<Task, 'due_date' | 'status'>>(
  tasks: T[],
  nowMs: number = Date.now()
): Array<{ key: UrgencyKey; label: string; tasks: T[] }> {
  const groups = new Map<UrgencyKey, T[]>(ORDER.map(k => [k, []]))
  for (const t of tasks) groups.get(urgencyOf(t, nowMs))!.push(t)
  const dueMs = (t: T) => (t.due_date ? parseDate(t.due_date).getTime() : Infinity)
  return ORDER
    .map(key => ({ key, label: URGENCY_LABELS[key], tasks: groups.get(key)!.sort((a, b) => dueMs(a) - dueMs(b)) }))
    .filter(g => g.tasks.length > 0)
}
