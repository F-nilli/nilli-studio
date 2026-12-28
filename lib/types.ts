export type UserRole = 'admin' | 'ops_manager' | 'member'

// Permission helpers
export function canManageTeam(user: { role: UserRole }) { return user.role === 'admin' }
export function canManageClients(user: { role: UserRole }) { return user.role === 'admin' || user.role === 'ops_manager' }
export function canEditDates(user: { role: UserRole }) { return user.role === 'admin' || user.role === 'ops_manager' }
export function canApprove(user: { role: UserRole }) { return user.role === 'admin' || user.role === 'ops_manager' }
export function canSeeAllEpisodes(user: { role: UserRole }) { return user.role === 'admin' || user.role === 'ops_manager' }
export function canAccessSettings(user: { role: UserRole }) { return user.role === 'admin' || user.role === 'ops_manager' }
export function canCreateProject(user: { role: UserRole }) { return user.role === 'admin' || user.role === 'ops_manager' }
export function canAccessAnalytics(user: { role: UserRole }) { return user.role === 'admin' }

export type TaskStatus =
  | 'locked'
  | 'ready'
  | 'in_progress'
  | 'in_review'
  | 'approved'
  | 'revision'
  | 'done'

export type Track =
  | 'Long-form'
  | 'Trailer'
  | 'Thumbnails'
  | 'Clips & Shorts'
  | 'Review'
  | 'Publishing'
  | 'Client Action'

export type ClientKey = string

export interface User {
  id: string
  email: string
  name: string
  username?: string
  role: UserRole
  avatar_color: string
  avatar_url: string | null
  created_at: string
  active?: boolean
  last_seen_at?: string | null
  password_changed?: boolean
}

export interface Episode {
  id: string
  client_key: ClientKey
  client_label: string
  guest_name: string
  release_date: string
  release_time: string | null
  footage_url: string | null
  notes: string | null
  template_name: string | null
  source_episode_id: string | null
  created_by: string
  created_at: string
  published: boolean
  published_at: string | null
  archived: boolean
  completed_at: string | null
  restored_at: string | null
  restore_count: number
  delivered_by: string | null
  auto_completed: boolean
  delivered_task_snapshot: Record<string, { status: string; label: string; assignee_id: string }> | null
  // Set when the project was created with less time than its template needs.
  rush_factor?: number | null
  // Joined
  source?: { id: string; guest_name: string; template_name: string | null }
}

export interface PipelineTrigger {
  id: string
  client_id: string
  template_name: string
  trigger_type: 'on_task' | 'on_project'
  trigger_seq_id: number | null
  offset_days: number
  created_at: string
}

export interface Task {
  id: string
  episode_id: string
  template_task_id: number
  label: string
  assignee_id: string
  track: Track
  status: TaskStatus
  due_date: string | null
  // Days-before-release offset copied from the template at creation.
  // Used to compute due_date when a locked task unlocks (spec: due dates
  // are computed at unlock time, not at episode creation).
  due_days: number | null
  note: string | null
  brief: string | null
  quantity: number
  dep_task_ids: string[]
  client_revision_parent_id?: string | null
  // Approver chose to skip review of the next version (one version only).
  auto_approve_next?: boolean
  client_revision_task_ids?: string[]
  requires_approval: boolean
  approver_id: string | null
  review_started_at: string | null
  submission_count: number
  created_at: string
  updated_at: string
  // Joined
  assignee?: User
  approver?: User
  episode?: Episode
}

export interface CommentReaction {
  emoji: string
  user_id: string
}

export interface CommentAttachment {
  url: string
  filename: string
  type: string
  size: number
}

export interface Comment {
  id: string
  task_id: string | null
  episode_id: string | null
  author_id: string
  body: string
  internal: boolean
  created_at: string
  parent_comment_id?: string | null
  depth?: number
  // Joined
  author?: User
  reactions?: CommentReaction[]
  attachments?: CommentAttachment[]
}

export type NotificationType =
  | 'task_unlocked'
  | 'task_submitted_review'
  | 'task_approved'
  | 'task_revision'
  | 'task_overdue'
  | 'task_deadline_reminder'
  | 'task_comment_mention'
  | 'release_date_changed'
  | 'task_deadline_changed'
  | 'episode_delivered'
  | 'task_brief_added'
  | 'review_reminder'
  | 'client_wait_reminder'

export interface Client {
  id: string
  key: string
  label: string
  active: boolean
  created_at: string
  last_saved_at: string | null
  last_saved_by_name: string | null
  slack_channel_id: string | null
}

export interface DbTaskTemplate {
  id: string
  client_id: string
  template_name: string
  seq_id: number
  label: string
  assignee_id: string | null
  track: Track
  due_days: number | null
  quantity: number
  note: string | null
  dep_seq_ids: number[]
  requires_approval: boolean
  approver_id: string | null
  created_at: string
  assignee?: User
  approver?: User
}

export interface ActivityEntry {
  id: string
  episode_id: string | null
  task_id: string | null
  from_status: string | null
  to_status: string | null
  changed_at: string
  changed_by: string | null
  note: string | null
  task?: { label: string } | null
  episode?: { guest_name: string; client_label: string } | null
  actor?: { name: string; avatar_color: string; avatar_url: string | null } | null
}

export interface Notification {
  id: string
  user_id: string
  type: NotificationType
  title: string
  body: string
  task_id: string | null
  episode_id: string | null
  read: boolean
  created_at: string
}

export interface UserQuota {
  id: string
  user_id: string
  track: string
  monthly_cap: number
  created_at: string
}

export type MessageNotificationType = 'mention' | 'task_comment'

export interface MessageNotification {
  id: string
  user_id: string
  author_id: string
  comment_id: string
  task_id: string | null
  episode_id: string
  type: MessageNotificationType
  read: boolean
  created_at: string
  // joined
  author?: User
  comment?: { body: string }
  task?: { label: string }
  episode?: { guest_name: string; client_label: string }
}
