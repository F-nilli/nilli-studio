import type { Task, TaskStatus } from './types'

type CompletionFields = Pick<Task, 'status' | 'approver_id' | 'client_revision_parent_id' | 'auto_approve_next'>

/**
 * What "complete" does for the assignee right now:
 * - client correction rounds finish as done without another review;
 * - a revision whose approver chose to skip review finishes as approved;
 * - otherwise it goes to review when there is an approver, else done.
 */
export function completionStatus(task: CompletionFields): TaskStatus | null {
  if (task.status !== 'in_progress' && task.status !== 'revision') return null
  if (task.status === 'revision' && task.client_revision_parent_id) return 'done'
  if (task.status === 'revision' && task.auto_approve_next && task.approver_id) return 'approved'
  return task.approver_id ? 'in_review' : 'done'
}

/** True when completing finishes the task without a review step. */
export function finishesWithoutReview(status: TaskStatus | null): boolean {
  return status === 'done' || status === 'approved'
}

/** Button label for the assignee's main action. */
export function completionLabel(task: CompletionFields, long = false): string {
  const next = completionStatus(task)
  if (finishesWithoutReview(next)) return 'Mark Complete'
  if (task.status === 'revision') return long ? 'Resubmit for Review' : 'Resubmit'
  return 'Submit for Review'
}
