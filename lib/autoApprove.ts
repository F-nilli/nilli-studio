import type { Task } from './types'
import { sendNotification } from './notifications'

/** Lets the approver know a version they chose not to review was finished. */
export function notifyAutoApproved(
  supabase: Parameters<typeof sendNotification>[0],
  task: Pick<Task, 'id' | 'label' | 'episode_id' | 'approver_id' | 'submission_count'>,
  actor: { id: string; name: string }
) {
  if (!task.approver_id || task.approver_id === actor.id) return Promise.resolve()
  const version = (task.submission_count ?? 0) + 1
  return sendNotification(supabase, {
    userId: task.approver_id,
    type: 'task_approved',
    title: 'Revision approved automatically',
    body: `${actor.name} finished "${task.label}" (v${version}). It was approved automatically, as you chose.`,
    taskId: task.id,
    episodeId: task.episode_id,
  }).catch(() => {})
}
