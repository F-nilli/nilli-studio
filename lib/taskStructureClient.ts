import type { Task } from '@/lib/types'

// Browser helper for /api/tasks/structure (admin/ops). Resolves to the
// episode's fresh task list, or throws with a readable message.
export async function changeTaskStructure(payload: Record<string, unknown>): Promise<{ tasks: Task[]; message: string }> {
  let res: Response
  try {
    res = await fetch('/api/tasks/structure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new Error('Network error. Check your connection and try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || 'Could not save. Please try again.')
  return { tasks: (data.tasks ?? []) as Task[], message: data.message ?? 'Saved' }
}
