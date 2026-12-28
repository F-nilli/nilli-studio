'use client'

import { ResizeMotion } from '@/components/motion/WorkflowMotion'
import { completionStatus, completionLabel, finishesWithoutReview } from '@/lib/taskCompletion'
import { notifyAutoApproved } from '@/lib/autoApprove'
import { AutoApproveCheckbox, AutoApproveRevisionToggle, AutoApproveChip } from '@/components/tasks/AutoApproveToggle'
import { withSaveMotion } from '@/lib/saveMotion'

import { useLiveRefresh } from '@/lib/useLiveRefresh'

import { useState, useEffect, useMemo, useRef } from 'react'
import Link from 'next/link'
import { ArrowLeft, ExternalLink, Lock, AlertCircle, Pencil, Check, X, MessageSquare, CornerDownLeft, Link as LinkIcon, Paperclip, FileText } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Episode, Task, User, Track, Comment, TaskStatus, canEditDates as canEditDatesRole, canApprove, canManageClients } from '@/lib/types'
import { EpisodeImages } from '@/components/episodes/EpisodeImages'
import { StatusBadge, VersionBadge } from '@/components/ui/Badge'
import { Avatar } from '@/components/ui/Avatar'
import { CommentPanel } from '@/components/tasks/CommentPanel'
import { cn, formatDate, isOverdue, toDatetimeLocal, fromDatetimeLocal, parseDate, getCurrentTimezoneAbbr, STATUS_LABELS } from '@/lib/utils'
import { DateHourPicker } from '@/components/ui/DateHourPicker'
import { TRACK_COLORS } from '@/lib/constants'
import { sendNotification, markTaskNotificationsRead } from '@/lib/notifications'
import { usePendingActions } from '@/lib/usePendingActions'
import { UndoToastStack } from '@/components/ui/UndoToastStack'
import { format, startOfToday, differenceInDays } from 'date-fns'
import { Spinner } from '@/components/ui/Spinner'
import { ReassignDropdown } from '@/components/tasks/ReassignDropdown'
import { TaskBriefEditor } from '@/components/tasks/TaskBriefEditor'
import { ClientRevisionFields } from '@/components/tasks/ClientRevisionFields'
import { saveRevisionNote } from '@/lib/revisionNoteClient'
import { BriefPreview } from '@/components/tasks/BriefPreview'
import { RushBadge } from '@/components/ui/RushBadge'
import { TaskStructureEditor } from '@/components/episodes/TaskStructureEditor'
import { AddTaskForm } from '@/components/episodes/AddTaskForm'

interface TaskComment { count: number; latest: string }

interface Props {
  currentUser: User
  episode: Episode
  initialTasks: Task[]
  taskComments: Record<string, TaskComment>
  allUsers: User[]
  initialTaskId?: string
  initialCommentId?: string
}

const TRACK_ORDER: Track[] = ['Long-form', 'Trailer', 'Thumbnails', 'Clips & Shorts', 'Review', 'Publishing', 'Client Action']
const FOOTAGE_TRACKS = ['Trailer', 'Clips & Shorts', 'Long-form']

function getDomain(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

function getDownstreamTaskIds(taskId: string, allTasks: Task[]): string[] {
  const result: string[] = []
  const queue = [taskId]
  while (queue.length > 0) {
    const current = queue.shift()!
    for (const t of allTasks) {
      if (t.dep_task_ids.includes(current) && !result.includes(t.id)) {
        result.push(t.id)
        queue.push(t.id)
      }
    }
  }
  return result
}


async function checkAndUnlockDependencies(episodeId: string, silent = false): Promise<{ autoArchived: boolean }> {
  try {
    const res = await fetch('/api/tasks/unlock-deps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeId, silent }),
    })
    if (!res.ok) return { autoArchived: false }
    const json = await res.json().catch(() => ({}))
    return { autoArchived: Boolean(json?.autoArchived) }
  } catch {
    return { autoArchived: false }
  }
}

// ─── Main client ──────────────────────────────────────────────────────────────

export function EpisodeDetailClient({ currentUser, episode, initialTasks, taskComments, allUsers, initialTaskId, initialCommentId }: Props) {
  const supabase = createClient()
  useLiveRefresh()
  const [tasks, setTasks] = useState<Task[]>(initialTasks)
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null)
  const [activeTaskFilter, setActiveTaskFilter] = useState<Task | null>(null)
  const [allComments, setAllComments] = useState<Comment[]>([])
  const [lastRead, setLastRead] = useState<Record<string, string>>({})
  const [recentlyUnlocked, setRecentlyUnlocked] = useState<Set<string>>(new Set())

  const canEditDates = canEditDatesRole(currentUser)
  const canEdit = canApprove(currentUser)
  const canReassign = currentUser.role === 'admin' || currentUser.role === 'ops_manager'
  const canDeliver = currentUser.role === 'admin' || currentUser.role === 'ops_manager'
  const [toast, setToast] = useState<string | null>(null)
  const [replyToCommentId, setReplyToCommentId] = useState<string | null>(null)
  const [delivering, setDelivering] = useState(false)
  const [delivered, setDelivered] = useState(episode.archived ?? false)
  const { pendingActions, addPending, undoPending, silentPending } = usePendingActions()

  // Guest name editing
  const [currentGuestName, setCurrentGuestName] = useState(episode.guest_name)
  const [editingGuestName, setEditingGuestName] = useState(false)
  const [guestNameDraft, setGuestNameDraft] = useState('')
  const [savingGuestName, setSavingGuestName] = useState(false)

  async function handleSaveGuestName() {
    const trimmed = guestNameDraft.trim()
    if (!trimmed || trimmed === currentGuestName) { setEditingGuestName(false); return }
    setSavingGuestName(true)
    await supabase.from('episodes').update({ guest_name: trimmed }).eq('id', episode.id)
    setCurrentGuestName(trimmed)
    setEditingGuestName(false)
    setSavingGuestName(false)
  }

  // Release date editing
  const [currentReleaseDate, setCurrentReleaseDate] = useState(episode.release_date)
  const [currentReleaseTime, setCurrentReleaseTime] = useState(episode.release_time)
  const [editingRelease, setEditingRelease] = useState(false)
  const [editReleaseDraft, setEditReleaseDraft] = useState('')
  const [adjustDeadlines, setAdjustDeadlines] = useState(true)
  const [notifyUsers, setNotifyUsers] = useState(false)
  const [savingRelease, setSavingRelease] = useState(false)

  function startEditRelease() {
    const time = currentReleaseTime ? currentReleaseTime.slice(0, 5) : '00:00'
    setEditReleaseDraft(`${currentReleaseDate}T${time}`)
    setAdjustDeadlines(true)
    setNotifyUsers(false)
    setEditingRelease(true)
  }

  async function handleSaveRelease() {
    if (!editReleaseDraft) return
    setSavingRelease(true)

    const newDate = editReleaseDraft.slice(0, 10)
    const newTime = editReleaseDraft.length >= 13 ? editReleaseDraft.slice(11, 16) : null

    // Compute delta for deadline shifting (ms)
    const oldDateTime = new Date(`${currentReleaseDate}T${currentReleaseTime ? currentReleaseTime.slice(0, 5) : '00:00'}`)
    const newDateTime = new Date(editReleaseDraft)
    const deltaMs = newDateTime.getTime() - oldDateTime.getTime()

    // Save episode
    await supabase.from('episodes').update({
      release_date: newDate,
      release_time: newTime ?? null,
      release_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }).eq('id', episode.id)

    // Adjust task deadlines
    if (adjustDeadlines && deltaMs !== 0) {
      const toUpdate = tasks.filter(t => t.due_date && !['done', 'approved'].includes(t.status))
      const updates = toUpdate.map(t => ({
        id: t.id,
        due_date: new Date(parseDate(t.due_date!).getTime() + deltaMs).toISOString(),
      }))
      await Promise.all(updates.map(u => withSaveMotion(supabase.from('tasks').update({ due_date: u.due_date }).eq('id', u.id))))
      setTasks(prev => prev.map(t => {
        const u = updates.find(x => x.id === t.id)
        return u ? { ...t, due_date: u.due_date } : t
      }))
    }

    // Notify all assignees
    if (notifyUsers) {
      const assigneeIds = [...new Set(tasks.map(t => t.assignee_id).filter(id => id !== currentUser.id))]
      const newDateFormatted = format(new Date(newDate + 'T00:00:00'), 'MMM d, yyyy')
      const newTimeFormatted = newTime
        ? `${format(new Date(`${newDate}T${newTime}`), 'h:mm a')} ${getCurrentTimezoneAbbr()}`.trim()
        : null
      const body = `Release date for ${episode.guest_name} updated to ${newDateFormatted}${newTimeFormatted ? ` · ${newTimeFormatted}` : ''}`
      await Promise.all(assigneeIds.map(userId =>
        sendNotification(supabase, {
          userId,
          type: 'release_date_changed',
          title: 'Release date updated',
          body,
          episodeId: episode.id,
        })
      ))

      // Slack notification (fires if enabled in Settings → Integrations)
      fetch('/api/slack/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'release_date_changed',
          episodeId: episode.id,
          newDate: newDateFormatted,
          newTime: newTimeFormatted,
        }),
      }).catch(() => {})
    }

    setCurrentReleaseDate(newDate)
    setCurrentReleaseTime(newTime)
    setEditingRelease(false)
    setSavingRelease(false)
    setToast('Release date updated')
  }

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  useEffect(() => {
    setTasks(initialTasks)
    setActiveTaskFilter(prev => prev ? initialTasks.find(t => t.id === prev.id) ?? null : null)
  }, [initialTasks])
  useEffect(() => {
    setDelivered(episode.archived ?? false)
    setCurrentGuestName(episode.guest_name)
    setCurrentReleaseDate(episode.release_date)
    setCurrentReleaseTime(episode.release_time)
  }, [episode.archived, episode.guest_name, episode.release_date, episode.release_time])

  // Load last-read timestamps from localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem(`lastRead:${episode.id}`)
      if (stored) setLastRead(JSON.parse(stored))
    } catch {}
  }, [episode.id])

  // Auto-select task from URL param (notification/message deep-link)
  useEffect(() => {
    if (!initialTaskId) return
    const task = initialTasks.find(t => t.id === initialTaskId)
    if (task) {
      setExpandedTaskId(initialTaskId)
      setActiveTaskFilter(task)
      const now = new Date().toISOString()
      setLastRead(prev => {
        const next = { ...prev, [initialTaskId]: now }
        try { localStorage.setItem(`lastRead:${episode.id}`, JSON.stringify(next)) } catch {}
        return next
      })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch all episode comments on mount
  useEffect(() => {
    async function fetchComments() {
      const { data } = await supabase
        .from('comments')
        .select('*, author:users(*)')
        .eq('episode_id', episode.id)
        .order('created_at', { ascending: true })
      if (data) setAllComments(data as unknown as Comment[])
    }
    fetchComments()
  }, [episode.id])

  // Realtime: new comments (deduplicated)
  useEffect(() => {
    const channel = supabase
      .channel(`comments-${episode.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'comments', filter: `episode_id=eq.${episode.id}` },
        async (payload) => {
          const { data } = await supabase
            .from('comments')
            .select('*, author:users(*)')
            .eq('id', payload.new.id)
            .single()
          if (data) {
            setAllComments(prev => {
              if (prev.some(c => c.id === (data as unknown as Comment).id)) return prev
              return [...prev, data as unknown as Comment]
            })
          }
        })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [episode.id])

  // Realtime: task updates
  useEffect(() => {
    const channel = supabase
      .channel(`tasks-${episode.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tasks', filter: `episode_id=eq.${episode.id}` },
        (payload) => {
          setTasks(prev => prev.map(t => t.id === payload.new.id ? { ...t, ...payload.new } : t))
          setActiveTaskFilter(prev => prev?.id === payload.new.id ? { ...prev, ...payload.new } as Task : prev)
        })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [episode.id])

  // Realtime: episode updates (e.g. auto-archive when all tasks complete)
  useEffect(() => {
    const channel = supabase
      .channel(`episode-${episode.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'episodes', filter: `id=eq.${episode.id}` },
        (payload) => {
          if (payload.new?.archived) setDelivered(true)
        })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [episode.id, supabase])

  // Derived task comment counts (live, non-internal only)
  const liveTaskComments = useMemo(() => {
    if (allComments.length === 0) return taskComments
    const result: Record<string, { count: number; latest: string }> = {}
    for (const c of [...allComments].reverse()) {
      if (!c.task_id || c.internal) continue
      if (!result[c.task_id]) result[c.task_id] = { count: 0, latest: c.body }
      result[c.task_id].count++
    }
    return result
  }, [allComments, taskComments])

  function hasUnread(taskId: string): boolean {
    const lastReadAt = lastRead[taskId]
    if (!lastReadAt) return allComments.some(c => c.task_id === taskId && !c.internal)
    return allComments.some(c => c.task_id === taskId && !c.internal && c.created_at > lastReadAt)
  }

  function markTaskRead(taskId: string) {
    const now = new Date().toISOString()
    setLastRead(prev => {
      const next = { ...prev, [taskId]: now }
      try { localStorage.setItem(`lastRead:${episode.id}`, JSON.stringify(next)) } catch {}
      return next
    })
  }

  function handleTaskClick(task: Task) {
    setExpandedTaskId(prev => prev === task.id ? null : task.id)
    setActiveTaskFilter(task)
    markTaskRead(task.id)
  }

  function handleTaskUpdate(updated: Task) {
    const unlockingIds: string[] = []

    setTasks(prev => {
      // Update the task itself
      let newTasks = prev.map(t => {
        if (t.id !== updated.id) return t
        return {
          ...t, ...updated,
          assignee: updated.assignee ?? t.assignee,
          approver: updated.approver ?? t.approver,
        }
      })

      // Optimistically unlock downstream tasks immediately (no DB round-trip wait)
      if (updated.status === 'approved' || updated.status === 'done') {
        const approvedIds = new Set(newTasks.filter(t => t.status === 'approved' || t.status === 'done').map(t => t.id))
        newTasks = newTasks.map(t => {
          if (t.status === 'locked' && t.dep_task_ids.length > 0 &&
              t.dep_task_ids.every(id => approvedIds.has(id))) {
            unlockingIds.push(t.id)
            return {
              ...t,
              status: 'in_progress' as const,
            }
          }
          return t
        })
      }

      return newTasks
    })

    // Trigger unlock animation for newly unblocked tasks
    if (unlockingIds.length > 0) {
      setRecentlyUnlocked(new Set(unlockingIds))
      setTimeout(() => setRecentlyUnlocked(new Set()), 1500)
    }

    setActiveTaskFilter(prev => {
      if (!prev || prev.id !== updated.id) return prev
      return {
        ...prev, ...updated,
        assignee: updated.assignee ?? prev.assignee,
        approver: updated.approver ?? prev.approver,
      }
    })
  }

  function handleNewComment(comment: Comment) {
    setAllComments(prev => {
      if (prev.some(c => c.id === comment.id)) return prev
      return [...prev, comment]
    })
    if (comment.task_id) markTaskRead(comment.task_id)
  }

  function handleReplaceComment(tempId: string, real: Comment) {
    setAllComments(prev => prev.map(c => c.id === tempId ? real : c))
  }

  function handleRemoveComment(id: string) {
    setAllComments(prev => prev.filter(c => c.id !== id))
  }

  function handleEditComment(id: string, newBody: string) {
    setAllComments(prev => prev.map(c => c.id === id ? { ...c, body: newBody } : c))
  }

  function handleReplyToLatest(taskId: string) {
    // Find latest non-internal top-level comment on this task
    const latest = [...allComments]
      .filter(c => c.task_id === taskId && !c.internal && !c.parent_comment_id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0]
    if (latest) {
      const task = tasks.find(t => t.id === taskId)
      if (task) setActiveTaskFilter(task)
      setReplyToCommentId(latest.id)
    }
  }

  async function handleDateChange(taskId: string, oldDateStr: string | null, newDatetimeLocal: string) {
    const newDateStr = fromDatetimeLocal(newDatetimeLocal)
    const downstream = getDownstreamTaskIds(taskId, tasks)
    const updates: { id: string; due_date: string }[] = [{ id: taskId, due_date: newDateStr }]

    if (oldDateStr && downstream.length > 0) {
      const delta = new Date(newDateStr).getTime() - new Date(oldDateStr).getTime()
      for (const downId of downstream) {
        const downTask = tasks.find(t => t.id === downId)
        if (downTask?.due_date && downTask.status === 'locked') {
          const shifted = new Date(parseDate(downTask.due_date).getTime() + delta)
          updates.push({ id: downId, due_date: shifted.toISOString() })
        }
      }
    }

    await Promise.all(updates.map(u =>
      withSaveMotion(supabase.from('tasks').update({ due_date: u.due_date }).eq('id', u.id))
    ))
    setTasks(prev => prev.map(t => {
      const u = updates.find(x => x.id === t.id)
      return u ? { ...t, due_date: u.due_date } : t
    }))

    // Notify assignee if someone else changed their deadline
    const changedTask = tasks.find(t => t.id === taskId)
    if (changedTask && changedTask.assignee_id !== currentUser.id) {
      sendNotification(supabase, {
        userId: changedTask.assignee_id,
        type: 'task_deadline_changed',
        title: 'Deadline updated',
        body: `Deadline for "${changedTask.label}" was updated to ${formatDate(newDateStr)}`,
        taskId,
        episodeId: episode.id,
      })
    }
  }

  const releaseLocal = new Date(currentReleaseDate + 'T00:00:00')
  const daysUntil = differenceInDays(releaseLocal, startOfToday())
  const releaseTimeStr = currentReleaseTime
    ? format(new Date(`${currentReleaseDate}T${currentReleaseTime.slice(0, 5)}`), 'h:mm a')
    : null

  async function handleDeliver() {
    if (delivering || delivered) return
    setDelivering(true)
    try {
      const res = await fetch('/api/episodes/deliver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ episodeId: episode.id }),
      })
      if (res.ok) {
        setDelivered(true)
        setToast(`${episode.guest_name} marked as delivered`)
        setTimeout(() => setToast(null), 4000)
      }
    } finally {
      setDelivering(false)
    }
  }

  return (
    <>
    <div className="flex flex-col md:flex-row items-start gap-5">
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg text-sm text-white font-medium shadow-xl pointer-events-none"
          style={{ background: '#1a1a1a', border: '1px solid rgba(255,255,255,0.15)' }}>
          {toast}
        </div>
      )}
      {/* Main content */}
      <div className="flex-1 min-w-0 space-y-4">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-start gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-0">
          <Link
            href={currentUser.role === 'admin' ? '/board' : '/dashboard'}
            className="p-1.5 rounded-md hover:bg-[#1e1e1e] text-[#888] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[13px] text-[#888] font-medium">{episode.client_label}</span>
              {episode.rush_factor != null && <RushBadge />}
              <span className="text-[#444]">·</span>
              <span className={cn('text-[13px] font-medium',
                daysUntil < 0 ? 'text-[#ff3c00]' : daysUntil < 3 ? 'text-yellow-500' : 'text-[#888]'
              )}>
                {daysUntil < 0 ? `Released ${Math.abs(daysUntil)}d ago` :
                 daysUntil === 0 ? 'Releases today' :
                 `Releases in ${daysUntil}d`}
                {releaseTimeStr && ` · ${releaseTimeStr}`}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-6 flex-wrap">
              {editingGuestName ? (
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <input
                    autoFocus
                    value={guestNameDraft}
                    onChange={e => setGuestNameDraft(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleSaveGuestName()
                      if (e.key === 'Escape') setEditingGuestName(false)
                    }}
                    className="text-[30px] font-bold text-white leading-tight bg-transparent border-b-2 border-[#f7931a] outline-none flex-1 min-w-0"
                  />
                  <button onClick={handleSaveGuestName} disabled={savingGuestName} className="p-1.5 rounded-md bg-[#f7931a] text-black shrink-0 disabled:opacity-50">
                    <Check className="w-4 h-4" />
                  </button>
                  <button onClick={() => setEditingGuestName(false)} className="p-1.5 rounded-md hover:bg-[#2a2a2a] text-[#666] hover:text-white transition-colors shrink-0">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 group/guestname min-w-0">
                  <h1 className="text-2xl md:text-[30px] font-bold text-white leading-tight truncate">{currentGuestName}</h1>
                  {canEditDates && (
                    <button
                      onClick={() => { setGuestNameDraft(currentGuestName); setEditingGuestName(true) }}
                      className="p-1.5 rounded-md opacity-0 group-hover/guestname:opacity-100 hover:bg-[#2a2a2a] text-[#555] hover:text-white transition-all"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
              {editingRelease ? (
                <div
                  className="flex flex-col items-end gap-3 p-4 rounded-xl"
                  style={{ background: '#1e1e1e', border: '1px solid rgba(255,255,255,0.1)' }}
                >
                  <DateHourPicker value={editReleaseDraft} onChange={setEditReleaseDraft} />
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={adjustDeadlines}
                      onChange={e => setAdjustDeadlines(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#f7931a] cursor-pointer"
                    />
                    <span className="text-[13px] text-[#ccc]">Adjust task deadlines automatically</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={notifyUsers}
                      onChange={e => setNotifyUsers(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#f7931a] cursor-pointer"
                    />
                    <span className="text-[13px] text-[#ccc]">Notify all users in this project</span>
                  </label>
                  <div className="flex gap-2 w-full pt-1">
                    <button
                      onClick={() => setEditingRelease(false)}
                      className="flex-1 py-1.5 rounded-lg text-sm text-[#888] hover:text-white transition-colors"
                      style={{ border: '1px solid rgba(255,255,255,0.1)' }}
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleSaveRelease}
                      disabled={savingRelease}
                      className="flex-1 py-1.5 rounded-lg text-sm font-semibold text-black disabled:opacity-50 transition-all hover:scale-[1.02]"
                      style={{ background: 'linear-gradient(to bottom, #ff9a30, #e8820a)', border: '1px solid #f7931a' }}
                    >
                      {savingRelease ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 group/date">
                  <p className={cn('text-lg md:text-[26px] font-bold leading-tight',
                    daysUntil < 0 ? 'text-[#ff3c00]/80' : daysUntil < 3 ? 'text-yellow-500/80' : 'text-[#555]'
                  )}>
                    {format(releaseLocal, 'MMM d, yyyy')}{releaseTimeStr && ` · ${releaseTimeStr}`}
                  </p>
                  {canEditDates && (
                    <button
                      onClick={startEditRelease}
                      className="p-1.5 rounded-md opacity-0 group-hover/date:opacity-100 hover:bg-[#2a2a2a] text-[#555] hover:text-white transition-all"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </div>
            {episode.source_episode_id && episode.source?.guest_name && episode.template_name && episode.template_name !== 'Default' && (
              <Link
                href={`/episodes/${episode.source.id}`}
                className="flex items-center gap-1 text-xs text-[#f7931a]/70 hover:text-[#f7931a] transition-colors mt-0.5"
              >

                <span>Spawned from: {episode.source.template_name ?? 'Default'} — {episode.source.guest_name}</span>
              </Link>
            )}
          </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 pl-10 md:pl-0">
            {canDeliver && !delivered && (
              <button
                onClick={handleDeliver}
                disabled={delivering}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-black disabled:opacity-60 transition-all hover:scale-[1.02]"
                style={{ background: 'linear-gradient(to bottom, #ff9a30, #e8820a)', border: '1px solid #f7931a' }}
              >
                {delivering ? <Spinner /> : <Check className="w-3.5 h-3.5" />}
                {delivering ? 'Delivering…' : 'Mark as Delivered'}
              </button>
            )}
            {delivered && (
              <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium text-[#22c55e]"
                style={{ background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.25)' }}>
                <Check className="w-3.5 h-3.5" />Delivered
              </span>
            )}
            {episode.footage_url && (
              <a
                href={episode.footage_url} target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1e1e1e] hover:bg-[#333] text-[#ccc] rounded-lg text-sm font-medium transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />Footage
              </a>
            )}
          </div>
        </div>

        {/* Brief & Notes */}
        <BriefNotes
          episodeId={episode.id}
          initialNotes={episode.notes}
          canEdit={canEdit}
          canManage={canManageClients(currentUser)}
          currentUserId={currentUser.id}
        />

        {/* 2-column track grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {TRACK_ORDER.map(track => {
            const trackTasks = tasks.filter(t => t.track === track)
            if (trackTasks.length === 0) return null
            const trackColor = TRACK_COLORS[track]
            const done = trackTasks.filter(t => t.status === 'approved' || t.status === 'done').length
            return (
              <TrackPanel
                key={track}
                track={track}
                trackColor={trackColor}
                tasks={trackTasks}
                allTasks={tasks}
                done={done}
                canEditDates={canEditDates}
                canReassign={canReassign}
                liveTaskComments={liveTaskComments}
                hasUnread={hasUnread}
                activeTask={activeTaskFilter}
                expandedTaskId={expandedTaskId}
                recentlyUnlocked={recentlyUnlocked}
                currentUser={currentUser}
                episode={episode}
                onTaskClick={handleTaskClick}
                onDateChange={(taskId, oldDate, newDate) => handleDateChange(taskId, oldDate, newDate)}
                onTaskUpdate={handleTaskUpdate}
                onPendingAction={addPending}
                onReassignToast={setToast}
                onReplyToLatest={handleReplyToLatest}
                allUsers={allUsers}
                onTasksReplace={setTasks}
              />
            )
          })}
        </div>

        {/* Admin/ops: add a task to this live project */}
        {canReassign && !delivered && (
          <AddTaskForm
            episodeId={episode.id}
            allTasks={tasks}
            allUsers={allUsers}
            onTasksReplace={setTasks}
            onToast={setToast}
          />
        )}
      </div>

      {/* Comment panel */}
      <div className="w-full md:w-80 md:shrink-0 md:sticky md:top-[76px] md:self-start">
        <CommentPanel
          episodeId={episode.id}
          allComments={allComments}
          tasks={tasks}
          currentUser={currentUser}
          allUsers={allUsers}
          activeTask={activeTaskFilter}
          hasUnread={hasUnread}
          onClearFilter={() => setActiveTaskFilter(null)}
          onNewComment={handleNewComment}
          onReplaceComment={handleReplaceComment}
          onRemoveComment={handleRemoveComment}
          onEditComment={handleEditComment}
          highlightCommentId={initialCommentId}
          replyToCommentId={replyToCommentId}
          onReplyConsumed={() => setReplyToCommentId(null)}
        />
      </div>
    </div>
    <UndoToastStack actions={pendingActions} onUndo={undoPending} onSilent={silentPending} />
    </>
  )
}

// ─── Notes ────────────────────────────────────────────────────────────────────

const NOTES_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'
const NOTES_MAX_MB = 10

// Renders notes body: markdown [text](url), bare URLs, newlines
function renderNotesBody(text: string): React.ReactNode {
  const regex = /(\[([^\]]+)\]\((https?:\/\/[^)]+)\))|(https?:\/\/[^\s<>"]+)/g
  const lines = text.split('\n')
  return lines.map((line, li) => {
    const parts: React.ReactNode[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null
    regex.lastIndex = 0
    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) parts.push(<span key={`t${li}-${lastIndex}`}>{line.slice(lastIndex, match.index)}</span>)
      if (match[1]) {
        parts.push(<a key={`ml${li}-${match.index}`} href={match[3]} target="_blank" rel="noopener noreferrer" className="text-[#f7931a] underline underline-offset-2 hover:text-[#e07d10] transition-colors">{match[2]}</a>)
      } else if (match[4]) {
        parts.push(<a key={`u${li}-${match.index}`} href={match[4]} target="_blank" rel="noopener noreferrer" className="text-[#f7931a] underline underline-offset-2 hover:text-[#e07d10] transition-colors break-all">{match[4]}</a>)
      }
      lastIndex = match.index + match[0].length
    }
    if (lastIndex < line.length) parts.push(<span key={`t${li}-end`}>{line.slice(lastIndex)}</span>)
    return <span key={`line-${li}`}>{parts.length > 0 ? parts : line}{li < lines.length - 1 ? '\n' : ''}</span>
  })
}

function BriefNotes({ episodeId, initialNotes, canEdit, canManage, currentUserId }: {
  episodeId: string
  initialNotes: string | null
  canEdit: boolean
  canManage: boolean
  currentUserId: string
}) {
  const supabase = createClient()
  const [notes, setNotes] = useState(initialNotes || '')
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  // Link toolbar
  const [toolbarVisible, setToolbarVisible] = useState(false)
  const [showLinkInput, setShowLinkInput] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')
  const [savedSel, setSavedSel] = useState<{ start: number; end: number } | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const linkInputRef = useRef<HTMLInputElement>(null)

  // File attachments
  const [attachFiles, setAttachFiles] = useState<File[]>([])
  const [attachWarning, setAttachWarning] = useState('')
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Increment to force EpisodeImages to re-fetch after upload
  const [imagesRefreshKey, setImagesRefreshKey] = useState(0)

  const isEmpty = !notes.trim()
  const lines = notes.split('\n')
  const isLong = lines.length > 3 || notes.length > 200
  const preview = isLong && !expanded ? lines.slice(0, 3).join('\n') : notes

  async function handleSave() {
    setSaving(true)
    let uploaded = false
    // Upload any pending files to episode-references
    if (attachFiles.length > 0) {
      setUploading(true)
      for (const file of attachFiles) {
        const path = `${episodeId}/${Date.now()}-${file.name.replace(/\s+/g, '_')}`
        const { error } = await supabase.storage.from('episode-references').upload(path, file)
        if (error) continue
        const { data: urlData } = supabase.storage.from('episode-references').getPublicUrl(path)
        await supabase.from('episode_images').insert({
          episode_id: episodeId,
          url: urlData.publicUrl,
          filename: file.name,
          uploaded_by: currentUserId,
        })
        uploaded = true
      }
      setUploading(false)
      setAttachFiles([])
    }
    await supabase.from('episodes').update({ notes: notes || null }).eq('id', episodeId)
    setSaving(false)
    setSaved(true)
    setEditing(false)
    if (uploaded) setImagesRefreshKey(k => k + 1)
    setTimeout(() => setSaved(false), 2500)
  }

  function onLinkMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    const ta = textareaRef.current
    if (!ta) return
    setSavedSel({ start: ta.selectionStart, end: ta.selectionEnd })
    setShowLinkInput(true)
    setTimeout(() => linkInputRef.current?.focus(), 30)
  }

  function handleLinkInsert() {
    const ta = textareaRef.current
    if (!ta) return
    let url = linkUrl.trim()
    if (!url) { setShowLinkInput(false); setLinkUrl(''); return }
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url
    const sel = savedSel ?? { start: ta.selectionStart, end: ta.selectionEnd }
    const selectedText = notes.slice(sel.start, sel.end)
    const linkMd = selectedText ? `[${selectedText}](${url})` : url
    const newNotes = notes.slice(0, sel.start) + linkMd + notes.slice(sel.end)
    setNotes(newNotes)
    setShowLinkInput(false)
    setLinkUrl('')
    setSavedSel(null)
    setTimeout(() => {
      ta.focus()
      const cursor = sel.start + linkMd.length
      ta.setSelectionRange(cursor, cursor)
    }, 30)
  }

  function addAttachFiles(files: File[]) {
    const typed = files.filter(f => NOTES_ACCEPT.split(',').includes(f.type))
    const valid = typed.filter(f => f.size <= NOTES_MAX_MB * 1024 * 1024)
    const tooBig = typed.filter(f => f.size > NOTES_MAX_MB * 1024 * 1024)
    if (typed.length < files.length) { setAttachWarning('Only JPG, PNG, WebP and PDF supported'); setTimeout(() => setAttachWarning(''), 4000) }
    else if (tooBig.length) { setAttachWarning(`File too large (max ${NOTES_MAX_MB}MB)`); setTimeout(() => setAttachWarning(''), 4000) }
    if (valid.length) setAttachFiles(prev => [...prev, ...valid])
  }

  if (isEmpty && !editing) {
    // Always render EpisodeImages so uploaded files remain visible even with no text
    return (
      <div className="space-y-2">
        {canEdit && (
          <button
            onClick={() => setEditing(true)}
            className="w-full text-left text-sm text-[#3a3a3a] hover:text-[#555] italic py-3 px-4 rounded-xl border border-dashed border-[#2e2e2e] hover:border-[#444] transition-colors"
          >
            Add notes for the team...
          </button>
        )}
        <EpisodeImages
          key={imagesRefreshKey}
          episodeId={episodeId}
          canManage={canManage}
          currentUserId={currentUserId}
        />
      </div>
    )
  }

  return (
    <div className="rounded-xl p-5 space-y-2" style={{ background: 'linear-gradient(135deg, rgba(247,147,26,0.06) 0%, #1e1e1e 50%)', border: '1px solid rgba(255,255,255,0.09)' }}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[#666] uppercase tracking-wider">Notes</span>
        <div className="flex items-center gap-2">
          {saved && <span className="text-xs text-green-400 font-medium">Saved</span>}
          {canEdit && !editing && (
            <button onClick={() => setEditing(true)} className="p-1 rounded hover:bg-[#2e2e2e] text-[#555] hover:text-white transition-colors">
              <Pencil className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {editing && canEdit ? (
        <div
          className="space-y-2"
          onFocus={() => setToolbarVisible(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setToolbarVisible(false)
              setShowLinkInput(false)
              setLinkUrl('')
              setSavedSel(null)
            }
          }}
        >
          {/* Link toolbar */}
          {toolbarVisible && (
            <div className="flex items-center gap-1 h-7">
              {showLinkInput ? (
                <div className="flex items-center gap-1.5 w-full">
                  <input
                    ref={linkInputRef}
                    type="url"
                    value={linkUrl}
                    onChange={e => setLinkUrl(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.preventDefault(); handleLinkInsert() }
                      if (e.key === 'Escape') { setShowLinkInput(false); setLinkUrl(''); setSavedSel(null); textareaRef.current?.focus() }
                    }}
                    placeholder="https://…"
                    className="flex-1 px-2.5 py-1 rounded-md text-[13px] text-white placeholder-[#555] focus:outline-none"
                    style={{ background: '#232323', border: '1px solid rgba(247,147,26,0.35)' }}
                  />
                  <button
                    onMouseDown={e => { e.preventDefault(); handleLinkInsert() }}
                    className="px-2.5 py-1 rounded-md text-[12px] font-semibold text-white"
                    style={{ background: '#f7931a' }}
                  >
                    Add
                  </button>
                  <button
                    onMouseDown={e => { e.preventDefault(); setShowLinkInput(false); setLinkUrl(''); setSavedSel(null) }}
                    className="p-1 text-[#555] hover:text-white transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  onMouseDown={onLinkMouseDown}
                  title="Insert link — select text first to hyperlink it"
                  className="flex items-center gap-1 px-2 py-1 rounded-md text-[12px] text-[#555] hover:text-[#aaa] hover:bg-[#222] transition-colors"
                >
                  <LinkIcon className="w-3.5 h-3.5" />
                  <span>Link</span>
                </button>
              )}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            autoFocus
            placeholder="Add notes for the team..."
            rows={4}
            className="w-full rounded-lg px-3 py-2 resize-none focus:outline-none placeholder-[#444]"
            style={{ fontSize: 15, fontWeight: 400, lineHeight: 1.7, color: 'rgba(255,255,255,0.85)', background: '#2a2a2a', border: '1px solid rgba(255,255,255,0.12)' }}
            onFocus={e => { e.currentTarget.style.borderColor = 'rgba(247,147,26,0.6)' }}
            onBlur={e => { e.currentTarget.style.borderColor = 'rgba(255,255,255,0.12)' }}
          />

          {/* Attachment warning */}
          {attachWarning && <p className="text-[11px] text-amber-400">{attachWarning}</p>}

          {/* Pending attachment chips */}
          {attachFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachFiles.map((file, idx) => (
                <div key={idx} className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px]" style={{ background: '#222', border: '1px solid rgba(255,255,255,0.1)', color: '#888' }}>
                  {file.type.startsWith('image/') ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={URL.createObjectURL(file)} alt={file.name} className="w-4 h-4 rounded object-cover" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 shrink-0" style={{ color: '#ff3c00' }} />
                  )}
                  <span className="truncate" style={{ maxWidth: 100 }}>{file.name}</span>
                  <button
                    onMouseDown={e => { e.preventDefault(); setAttachFiles(prev => prev.filter((_, i) => i !== idx)) }}
                    className="ml-0.5 text-[#444] hover:text-[#ff3c00] transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 justify-between">
            {/* Attach file button */}
            <button
              type="button"
              onMouseDown={e => { e.preventDefault(); fileInputRef.current?.click() }}
              title="Attach file (JPG, PNG, WebP, PDF)"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[12px] text-[#555] hover:text-[#aaa] hover:bg-[#222] transition-colors"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>Attach</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={NOTES_ACCEPT}
              multiple
              className="hidden"
              onChange={e => { const files = Array.from(e.target.files || []); if (files.length) addAttachFiles(files); e.target.value = '' }}
            />

            <div className="flex items-center gap-2">
              <button
                onClick={() => { setNotes(initialNotes || ''); setEditing(false); setAttachFiles([]) }}
                className="px-3 py-1.5 text-sm text-[#888] hover:text-white transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving || uploading}
                className="btn-primary px-4 py-1.5 disabled:opacity-50 text-white text-sm font-semibold rounded-lg"
              >
                {saving || uploading ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div>
          <p className="whitespace-pre-wrap" style={{ fontSize: 15, fontWeight: 400, lineHeight: 1.7, color: 'rgba(255,255,255,0.85)' }}>
            {renderNotesBody(preview)}{isLong && !expanded ? ' …' : ''}
          </p>
          <div className="flex items-center gap-3 mt-1">
            {isLong && (
              <button onClick={() => setExpanded(!expanded)} className="text-xs text-[#555] hover:text-[#888] transition-colors">
                {expanded ? 'Show less' : 'Show more'}
              </button>
            )}
            {canEdit && (
              <button onClick={() => setEditing(true)} className="text-xs text-[#444] hover:text-[#666] transition-colors">
                Edit
              </button>
            )}
          </div>
          <EpisodeImages
            key={imagesRefreshKey}
            episodeId={episodeId}
            canManage={canManage}
            currentUserId={currentUserId}
          />
        </div>
      )}
    </div>
  )
}

// ─── Track panel ───────────────────────────────────────────────────────────────

interface TrackPanelProps {
  track: Track
  trackColor: string
  tasks: Task[]
  allTasks: Task[]
  done: number
  canEditDates: boolean
  canReassign: boolean
  liveTaskComments: Record<string, { count: number; latest: string }>
  hasUnread: (taskId: string) => boolean
  activeTask: Task | null
  expandedTaskId: string | null
  recentlyUnlocked: Set<string>
  currentUser: User
  episode: Episode
  onTaskClick: (task: Task) => void
  onDateChange: (taskId: string, oldDate: string | null, newDate: string) => void
  onTaskUpdate: (task: Task) => void
  onPendingAction: (label: string, revert: () => void, commit: (silent: boolean) => Promise<void>) => void
  onReassignToast: (msg: string) => void
  onReplyToLatest: (taskId: string) => void
  allUsers: User[]
  onTasksReplace: (tasks: Task[]) => void
}

function TrackPanel({ track, trackColor, tasks, allTasks, done, canEditDates, canReassign, liveTaskComments, hasUnread, activeTask, expandedTaskId, recentlyUnlocked, currentUser, episode, onTaskClick, onDateChange, onTaskUpdate, onPendingAction, onReassignToast, onReplyToLatest, allUsers, onTasksReplace }: TrackPanelProps) {
  return (
    <div className="bg-[#1e1e1e] rounded-xl overflow-hidden" style={{ border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 4px 20px rgba(0,0,0,0.3)' }}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b" style={{ background: `linear-gradient(135deg, ${trackColor}18 0%, transparent 55%)`, borderColor: 'rgba(255,255,255,0.07)' }}>
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: trackColor, boxShadow: `0 0 7px ${trackColor}99` }} />
          <span className="text-[12px] font-semibold text-white uppercase tracking-[0.1em]">{track}</span>
        </div>
        <span className="text-[12px] text-white/30">{done}/{tasks.length}</span>
      </div>
      {/* Task cards */}
      <div className="divide-y divide-white/[0.06]">
        {tasks.map(task => (
          <ResizeMotion key={task.id}><TrackTaskCard
            task={task}
            allTasks={allTasks}
            isSelected={activeTask?.id === task.id}
            isExpanded={expandedTaskId === task.id}
            isRecentlyUnlocked={recentlyUnlocked.has(task.id)}
            canEditDates={canEditDates}
            taskComment={liveTaskComments[task.id] || null}
            hasUnread={hasUnread(task.id)}
            currentUser={currentUser}
            episode={episode}
            onDateChange={(oldDate, newDate) => onDateChange(task.id, oldDate, newDate)}
            onClick={() => onTaskClick(task)}
            onTaskUpdate={onTaskUpdate}
            onPendingAction={onPendingAction}
            canReassign={canReassign}
            onReassignToast={onReassignToast}
            onReplyToLatest={onReplyToLatest}
            allUsers={allUsers}
            onTasksReplace={onTasksReplace}
          /></ResizeMotion>
        ))}
      </div>
    </div>
  )
}

// ─── Track task card ───────────────────────────────────────────────────────────

interface TrackTaskCardProps {
  task: Task
  allTasks: Task[]
  isSelected: boolean
  isExpanded: boolean
  isRecentlyUnlocked: boolean
  canEditDates: boolean
  canReassign: boolean
  taskComment: { count: number; latest: string } | null
  hasUnread: boolean
  currentUser: User
  episode: Episode
  onDateChange: (oldDate: string | null, newDate: string) => void
  onClick: () => void
  onTaskUpdate: (task: Task) => void
  onPendingAction: (label: string, revert: () => void, commit: (silent: boolean) => Promise<void>) => void
  onReassignToast: (msg: string) => void
  onReplyToLatest: (taskId: string) => void
  allUsers: User[]
  onTasksReplace: (tasks: Task[]) => void
}

function TrackTaskCard({ task, allTasks, isSelected, isExpanded, isRecentlyUnlocked, canEditDates, canReassign, taskComment, hasUnread, currentUser, episode, onDateChange, onClick, onTaskUpdate, onPendingAction, onReassignToast, onReplyToLatest, allUsers, onTasksReplace }: TrackTaskCardProps) {
  const supabase = createClient()
  const isLocked = task.status === 'locked'
  const overdue = isOverdue(task.due_date, task.status)
  const blockingTasks = isLocked && task.dep_task_ids.length > 0
    ? allTasks.filter(t => task.dep_task_ids.includes(t.id) && !['done', 'approved'].includes(t.status))
    : []
  const [editingDate, setEditingDate] = useState(false)
  const [dateValue, setDateValue] = useState(toDatetimeLocal(task.due_date))
  const [editingLabel, setEditingLabel] = useState(false)
  const [labelValue, setLabelValue] = useState(task.label)
  const [actionLoading, setActionLoading] = useState(false)
  const [sendBackOpen, setSendBackOpen] = useState(false)
  const [sendBackDate, setSendBackDate] = useState('')
  const [sendBackReason, setSendBackReason] = useState('')
  const [sendBackAutoApprove, setSendBackAutoApprove] = useState(false)
  const isAssignee = task.assignee_id === currentUser.id
  const isApprover = task.requires_approval &&
    (currentUser.id === task.approver_id || currentUser.role === 'admin')

  const isClientAction = task.track === 'Client Action'
  const [clientChangesOpen, setClientChangesOpen] = useState(false)
  const [clientChangesTaskIds, setClientChangesTaskIds] = useState<string[]>([])
  const [clientChangesLink, setClientChangesLink] = useState('')
  const [clientChangesNotes, setClientChangesNotes] = useState<Record<string, string>>({})
  // New due date applied to every reopened task. Prefilled suggestion:
  // 2 days from now at 09:00 local.
  const [clientChangesDate, setClientChangesDate] = useState(() => {
    const d = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
    d.setHours(9, 0, 0, 0)
    return format(d, "yyyy-MM-dd'T'HH:mm")
  })
  const depTasks = allTasks.filter(t => task.dep_task_ids.includes(t.id) && ['done', 'approved'].includes(t.status))

  const showAssigneeAction = !isLocked && isAssignee &&
    (task.status === 'in_progress' || task.status === 'revision')
  const showApproverActions = !isLocked && isApprover && task.status === 'in_review'

  const [lastHistory, setLastHistory] = useState<{ from_status: string; to_status: string } | null>(null)
  const [reverting, setReverting] = useState(false)

  useEffect(() => {
    if (!isExpanded) return
    supabase
      .from('task_history')
      .select('from_status, to_status')
      .eq('task_id', task.id)
      .neq('from_status', 'locked')
      .order('changed_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => setLastHistory(data))
  }, [isExpanded, task.id, task.status])

  const canRevert = !reverting &&
    lastHistory &&
    lastHistory.to_status === task.status &&
    lastHistory.from_status !== task.status &&
    lastHistory.from_status !== 'locked' &&
    (isAssignee || canReassign)

  async function handleRevert() {
    if (!lastHistory || reverting) return
    setReverting(true)
    const fromStatus = lastHistory.from_status
    const { data } = await withSaveMotion(supabase
      .from('tasks')
      .update({ status: fromStatus })
      .eq('id', task.id)
      .select('*')
      .single())
    if (data) {
      supabase.from('task_history').insert({
        task_id: task.id,
        episode_id: task.episode_id,
        from_status: task.status,
        to_status: fromStatus,
        changed_by: currentUser.id,
        note: 'Reverted',
      }).then(() => {})
      onTaskUpdate(data as unknown as Task)
      onReassignToast(`Reverted to ${STATUS_LABELS[fromStatus]}`)
      setLastHistory(null)
    }
    setReverting(false)
  }

  const actionLabel =
    task.status === 'in_progress' || task.status === 'revision' ? completionLabel(task) :
    ''

  const [actionError, setActionError] = useState<string | null>(null)
  const [reassignOpen, setReassignOpen] = useState(false)
  const [noteText, setNoteText] = useState('')
  const [nextUserForNote, setNextUserForNote] = useState<{ user: User; taskId: string } | null>(null)

  // Close send back form if status changes (e.g., via realtime)
  useEffect(() => {
    if (task.status !== 'in_review') setSendBackOpen(false)
  }, [task.status])

  useEffect(() => {
    if (!actionError) return
    const t = setTimeout(() => setActionError(null), 4000)
    return () => clearTimeout(t)
  }, [actionError])

  useEffect(() => {
    if (!editingDate) setDateValue(toDatetimeLocal(task.due_date))
  }, [task.due_date, editingDate])

  useEffect(() => {
    if (!editingLabel) setLabelValue(task.label)
  }, [task.label, editingLabel])

  // Eagerly determine next person for inline note
  useEffect(() => {
    setNoteText('')
    setNextUserForNote(null)
    async function compute() {
      if (showAssigneeAction) {
        const resolvedStatus =
          completionStatus(task)
        if (resolvedStatus === 'in_review' && task.approver_id && task.approver_id !== currentUser.id) {
          const approver = task.approver as User | undefined
          if (approver?.name) {
            setNextUserForNote({ user: approver, taskId: task.id })
          } else {
            const { data } = await supabase.from('users').select('*').eq('id', task.approver_id).single()
            if (data) setNextUserForNote({ user: data as User, taskId: task.id })
          }
        } else if (finishesWithoutReview(resolvedStatus)) {
          const { data: allTasks } = await supabase
            .from('tasks').select('id, status, dep_task_ids, assignee_id').eq('episode_id', task.episode_id)
          if (!allTasks) return
          const approvedIds = new Set([
            ...allTasks.filter(t => t.status === 'approved' || t.status === 'done').map(t => t.id),
            task.id,
          ])
          const unlocking = allTasks.find(t =>
            t.status === 'locked' && t.dep_task_ids.length > 0 &&
            t.dep_task_ids.every((depId: string) => approvedIds.has(depId))
          )
          if (unlocking && unlocking.assignee_id !== currentUser.id) {
            const { data } = await supabase.from('users').select('*').eq('id', unlocking.assignee_id).single()
            if (data) setNextUserForNote({ user: data as User, taskId: unlocking.id })
          }
        }
      } else if (showApproverActions) {
        const { data: allTasks } = await supabase
          .from('tasks').select('id, status, dep_task_ids, assignee_id').eq('episode_id', task.episode_id)
        if (!allTasks) return
        const approvedIds = new Set([
          ...allTasks.filter(t => t.status === 'approved' || t.status === 'done').map(t => t.id),
          task.id,
        ])
        const unlocking = allTasks.find(t =>
          t.status === 'locked' && t.dep_task_ids.length > 0 &&
          t.dep_task_ids.every((depId: string) => approvedIds.has(depId))
        )
        if (unlocking && unlocking.assignee_id !== currentUser.id) {
          const { data } = await supabase.from('users').select('*').eq('id', unlocking.assignee_id).single()
          if (data) setNextUserForNote({ user: data as User, taskId: unlocking.id })
        }
      }
    }
    compute()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, task.status])

  function commitDate() {
    if (dateValue && dateValue !== toDatetimeLocal(task.due_date)) {
      onDateChange(task.due_date, dateValue)
    }
    setEditingDate(false)
  }

  async function commitLabel() {
    const trimmed = labelValue.trim()
    setEditingLabel(false)
    if (!trimmed || trimmed === task.label) {
      setLabelValue(task.label)
      return
    }
    const { data, error } = await withSaveMotion(supabase
      .from('tasks')
      .update({ label: trimmed })
      .eq('id', task.id)
      .select('*')
      .single())
    if (data && !error) {
      onTaskUpdate(data as unknown as Task)
      onReassignToast(`Renamed to "${trimmed}"`)
    } else {
      setLabelValue(task.label)
    }
  }



  function handleStatusAction() {
    const capturedTask = task
    const resolvedStatus: TaskStatus | null =
      completionStatus(capturedTask)
    if (!resolvedStatus) return

    const capturedNote = noteText
    const capturedNextUser = nextUserForNote
    const updatePayload: Record<string, unknown> = { status: resolvedStatus }
    if (resolvedStatus === 'in_review') updatePayload.review_started_at = new Date().toISOString()

    onTaskUpdate({ ...capturedTask, ...updatePayload } as Task)
    setNoteText('')
    setNextUserForNote(null)
    setActionError(null)

    const label = resolvedStatus === 'in_review'
      ? `Submitted "${capturedTask.label}" for review`
      : resolvedStatus === 'approved'
        ? `Completed "${capturedTask.label}" (approved automatically)`
        : `Marked "${capturedTask.label}" done`

    const commit = async (silent: boolean) => {
      // Save FIRST. Until this succeeds: no comment, no notifications, no
      // Slack. The old order notified the approver before writing — when the
      // write was then rejected, the approver was pinged about a submission
      // that never happened and the UI silently snapped back later.
      const { data, error } = await withSaveMotion(supabase.from('tasks').update(updatePayload).eq('id', capturedTask.id).select('*').single())
      if (error || !data) {
        console.error('[Task] status update failed:', error)
        onTaskUpdate(capturedTask)
        setActionError('Couldn’t save that change — nothing was updated. Please try again.')
        return
      }

      // Save succeeded — now the side effects.
      // Comment + comment notification: skipped on silent
      if (!silent && capturedNote.trim() && capturedNextUser) {
        const body = `→ ${capturedNextUser.user.name}: ${capturedNote.trim()}`
        const { data: comment } = await supabase
          .from('comments')
          .insert({ task_id: capturedNextUser.taskId, episode_id: capturedTask.episode_id, author_id: currentUser.id, body, internal: false })
          .select('id').single()
        if (comment) {
          fetch('/api/notifications/comment', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ commentId: comment.id, authorId: currentUser.id, taskId: capturedNextUser.taskId, episodeId: capturedTask.episode_id, body, assigneeId: capturedNextUser.user.id }),
          }).catch(() => {})
        }
      }

      if (!silent && resolvedStatus === 'in_review' && capturedTask.requires_approval) {
        const nextVersion = (capturedTask.submission_count ?? 0) + 1
        const versionTag = nextVersion > 0 ? ` (v${nextVersion})` : ''
        if (capturedTask.approver_id && capturedTask.approver_id !== currentUser.id) {
          await sendNotification(supabase, {
            userId: capturedTask.approver_id,
            type: 'task_submitted_review',
            title: 'Task submitted for review',
            body: `${currentUser.name} submitted "${capturedTask.label}"${versionTag} for review`,
            taskId: capturedTask.id,
            episodeId: capturedTask.episode_id,
          })
        }
        fetch('/api/slack/notify', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'review_submitted', episodeId: capturedTask.episode_id, taskLabel: capturedTask.label, assigneeName: currentUser.name, version: nextVersion }),
        }).catch(err => console.error('[Slack]', err))
      }

      if (!silent && finishesWithoutReview(resolvedStatus)) {
        fetch('/api/slack/notify', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'done', episodeId: capturedTask.episode_id, taskLabel: capturedTask.label, assigneeName: currentUser.name }),
        }).catch(err => console.error('[Slack]', err))
      }
      if (!silent && resolvedStatus === 'approved') notifyAutoApproved(supabase, capturedTask, currentUser)

      onTaskUpdate(data as unknown as Task)
      markTaskNotificationsRead(supabase, currentUser.id, capturedTask.id).catch(() => {})
      supabase.from('task_history').insert({ task_id: capturedTask.id, episode_id: capturedTask.episode_id, from_status: capturedTask.status, to_status: resolvedStatus, changed_by: currentUser.id }).then(() => {})
      // Pass silent through so any auto-archive triggered by this status
      // change also stays silent.
      checkAndUnlockDependencies(capturedTask.episode_id, silent).catch(console.error)
      if (finishesWithoutReview(resolvedStatus)) {
        fetch('/api/episodes/check-triggers', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId: capturedTask.id, episodeId: capturedTask.episode_id }),
        }).catch(() => {})
      }
    }

    onPendingAction(label, () => onTaskUpdate(capturedTask), commit)
  }

  function handleApprove() {
    const capturedTask = task
    const capturedNote = noteText
    const capturedNextUser = nextUserForNote

    onTaskUpdate({ ...capturedTask, status: 'approved' } as Task)
    setNoteText('')
    setNextUserForNote(null)
    setActionError(null)

    const commit = async (silent: boolean) => {
      const { data, error } = await withSaveMotion(supabase.from('tasks').update({ status: 'approved' }).eq('id', capturedTask.id).select('*').single())
      if (error || !data) {
        // Put the card back and say so, instead of showing an approval
        // that never saved (and never send the hand-off note).
        console.error('[Task] approve failed:', error)
        onTaskUpdate(capturedTask)
        onReassignToast(`Couldn't approve "${capturedTask.label}". Please try again.`)
        return
      }

      if (!silent && capturedNote.trim() && capturedNextUser) {
        const body = `→ ${capturedNextUser.user.name}: ${capturedNote.trim()}`
        const { data: comment } = await supabase
          .from('comments')
          .insert({ task_id: capturedNextUser.taskId, episode_id: capturedTask.episode_id, author_id: currentUser.id, body, internal: false })
          .select('id').single()
        if (comment) {
          fetch('/api/notifications/comment', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ commentId: comment.id, authorId: currentUser.id, taskId: capturedNextUser.taskId, episodeId: capturedTask.episode_id, body, assigneeId: capturedNextUser.user.id }),
          }).catch(() => {})
        }
      }

      if (data) {
        onTaskUpdate(data as unknown as Task)
        markTaskNotificationsRead(supabase, currentUser.id, capturedTask.id).catch(() => {})
        supabase.from('task_history').insert({ task_id: capturedTask.id, episode_id: capturedTask.episode_id, from_status: capturedTask.status, to_status: 'approved', changed_by: currentUser.id }).then(() => {})
        checkAndUnlockDependencies(capturedTask.episode_id, silent).catch(console.error)
        if (!silent && capturedTask.assignee_id !== currentUser.id) {
          await sendNotification(supabase, {
            userId: capturedTask.assignee_id,
            type: 'task_approved',
            title: 'Task approved',
            body: `"${capturedTask.label}" was approved by ${currentUser.name}`,
            taskId: capturedTask.id,
            episodeId: capturedTask.episode_id,
          })
        }
        if (!silent) {
          const { data: allTasksForSlack } = await supabase
            .from('tasks')
            .select('id, label, status, dep_task_ids, assignee_id, assignee:users!assignee_id(name)')
            .eq('episode_id', capturedTask.episode_id)
          const nextTasksForSlack: Array<{ label: string; assigneeName: string }> = []
          if (allTasksForSlack) {
            const approvedIds = new Set(
              allTasksForSlack.filter(t => t.status === 'approved' || t.status === 'done' || t.id === capturedTask.id).map(t => t.id)
            )
            for (const t of allTasksForSlack) {
              if (t.status === 'in_progress' && t.dep_task_ids.length > 0 && t.dep_task_ids.every((d: string) => approvedIds.has(d))) {
                nextTasksForSlack.push({ label: t.label, assigneeName: (t.assignee as unknown as { name: string } | null)?.name ?? '—' })
              }
            }
          }
          fetch('/api/slack/notify', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'approval', episodeId: capturedTask.episode_id, completedTaskLabel: capturedTask.label, nextTasks: nextTasksForSlack, approverName: capturedTask.approver_id ? currentUser.name : undefined }),
          }).catch(err => console.error('[Slack]', err))
        }
        fetch('/api/episodes/check-triggers', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId: capturedTask.id, episodeId: capturedTask.episode_id }),
        }).catch(err => console.error('[check-triggers]', err))
      }
    }

    onPendingAction(`Approved "${capturedTask.label}"`, () => onTaskUpdate(capturedTask), commit)
  }

  function handleSendBack() {
    if (!sendBackDate || !Number.isFinite(new Date(sendBackDate).getTime()) || new Date(sendBackDate).getTime() <= Date.now()) return
    const capturedTask = task
    const capturedDate = sendBackDate
    const capturedReason = sendBackReason
    const capturedAutoApprove = sendBackAutoApprove
    const dueDateIso = fromDatetimeLocal(capturedDate)

    onTaskUpdate({ ...capturedTask, status: 'revision', due_date: dueDateIso, auto_approve_next: capturedAutoApprove } as Task)
    setActionError(null)
    setSendBackOpen(false)
    setSendBackDate('')
    setSendBackReason('')
    setSendBackAutoApprove(false)

    const commit = async (silent: boolean) => {
      const { data } = await withSaveMotion(supabase
        .from('tasks')
        .update({ status: 'revision', due_date: dueDateIso, auto_approve_next: capturedAutoApprove })
        .eq('id', capturedTask.id)
        .select('*')
        .single())

      if (!data) {
        // The write failed: put the card back the way it was instead of
        // leaving it showing a status that never saved.
        onTaskUpdate(capturedTask)
        onReassignToast(`Couldn't send back "${capturedTask.label}". Please try again.`)
        return
      }
      if (data) {
        let updatedTask = data as unknown as Task
        // Keep the reason on the task (stacked on the brief), even when silent.
        if (capturedReason.trim()) {
          const savedBrief = await saveRevisionNote(capturedTask.id, capturedReason)
          if (savedBrief !== undefined) updatedTask = { ...updatedTask, brief: savedBrief }
        }
        onTaskUpdate(updatedTask)
        markTaskNotificationsRead(supabase, currentUser.id, capturedTask.id).catch(() => {})
        supabase.from('task_history').insert({ task_id: capturedTask.id, episode_id: capturedTask.episode_id, from_status: capturedTask.status, to_status: 'revision', changed_by: currentUser.id }).then(() => {})
        if (!silent) {
          const { data: assignee } = await supabase.from('users').select('*').eq('id', capturedTask.assignee_id).single()
          if (assignee) {
            const noteBody = (capturedReason
              ? `"${capturedTask.label}" was sent back: ${capturedReason}`
              : `"${capturedTask.label}" was sent back for revision by ${currentUser.name}`)
              + (capturedAutoApprove ? ' (no second review: it will be approved when you mark it complete)' : '')
            await sendNotification(supabase, {
              userId: assignee.id,
              type: 'task_revision',
              title: 'Task sent back for revision',
              body: noteBody,
              taskId: capturedTask.id,
              episodeId: capturedTask.episode_id,
            })
            fetch('/api/slack/notify', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                type: 'revision',
                episodeId: capturedTask.episode_id,
                taskLabel: capturedTask.label,
                assigneeName: assignee.name,
              }),
            }).catch(err => console.error('[Slack]', err))
          }
        }
      }
    }

    onPendingAction(`Sent back "${capturedTask.label}"`, () => onTaskUpdate(capturedTask), commit)
  }

  async function handleClientChanges() {
    if (clientChangesTaskIds.length === 0 || actionLoading) return
    setActionLoading(true)
    let briefWriteFailed = false

    // Server-side route does everything as one operation: reopen the chosen
    // deps with the new due date, re-lock this task, history, notifications,
    // Slack. (Browser-side writes silently failed for non-admin/ops roles —
    // the task guard blocks members from re-locking tasks and editing dates.)
    try {
      const res = await fetch('/api/tasks/client-changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientTaskId: task.id,
          depTaskIds: clientChangesTaskIds,
          dueDate: new Date(clientChangesDate).toISOString(),
          reviewLink: clientChangesLink.trim() || null,
          instructions: clientChangesNotes,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        console.error('[Client changes] failed:', data?.error)
        setActionError(data?.error ?? 'Couldn’t send back for revisions — please try again.')
        setActionLoading(false)
        return
      }
      for (const reopened of data.reopenedTasks ?? []) {
        onTaskUpdate(reopened as Task)
      }
      if (data.clientTask) onTaskUpdate(data.clientTask as Task)
      briefWriteFailed = (data.briefFailures ?? []).length > 0
    } catch (e) {
      console.error('[Client changes] failed:', e)
      setActionError('Couldn’t send back for revisions — please try again.')
      setActionLoading(false)
      return
    }

    setClientChangesOpen(false)
    setClientChangesTaskIds([])
    setClientChangesLink('')
    setClientChangesNotes({})
    setActionLoading(false)
    onReassignToast(briefWriteFailed
      ? 'Sent back, but some briefs could not be updated. Please check them.'
      : 'Sent back for client revisions')
  }

  const commentCount = taskComment?.count ?? 0
  const showFootageLink = episode.footage_url && FOOTAGE_TRACKS.includes(task.track)

  return (
    <div className={cn(
      'group relative transition-colors',
      isSelected
        ? 'bg-[#2e2e2e] border-l-[3px] border-[#ff3c00]'
        : isRecentlyUnlocked
          ? 'border-l-[3px] task-unlock bg-[#272727]'
          : 'bg-[#272727] border-l-[3px] border-transparent hover:bg-[#2a2a2a]',
      isLocked && !canReassign && 'opacity-35'
    )}>
      {/* Main row — div not button: nested <button> elements inside a <button> are invalid HTML
           and trigger browser DOM repair that ejects content outside the track panel card */}
      <div
        role="button"
        tabIndex={(isLocked && !canReassign) ? -1 : 0}
        onClick={(isLocked && !canReassign) ? undefined : onClick}
        onKeyDown={e => { if (!(isLocked && !canReassign) && (e.key === 'Enter' || e.key === ' ')) onClick() }}
        className={cn('w-full text-left px-4 py-[14px]', (isLocked && !canReassign) ? 'cursor-default' : 'cursor-pointer')}
      >
        {/* Row 1: status + label + avatar */}
        <div className="flex items-center gap-2 mb-1.5">
          {isLocked
            ? <Lock className="w-3 h-3 text-[#555] shrink-0" />
            : <StatusBadge status={task.status} />
          }

          {!isLocked && <VersionBadge version={task.submission_count} />}
          {completionStatus(task) === 'approved' && <AutoApproveChip />}
          {editingLabel ? (
            <div className="flex items-center gap-1 flex-1 min-w-0" onClick={e => e.stopPropagation()}>
              <input
                value={labelValue}
                onChange={e => setLabelValue(e.target.value)}
                onKeyDown={e => {
                  e.stopPropagation()
                  if (e.key === 'Enter') commitLabel()
                  if (e.key === 'Escape') { setLabelValue(task.label); setEditingLabel(false) }
                }}
                autoFocus
                maxLength={120}
                className="flex-1 min-w-0 bg-[#1a1a1a] border border-[#333] rounded px-1.5 py-0.5 text-[15px] text-white leading-snug focus:outline-none focus:ring-1 focus:ring-[#ff3c00]"
              />
              <button
                onMouseDown={e => e.preventDefault()}
                onClick={commitLabel}
                className="p-0.5 rounded bg-[#ff3c00] text-white shrink-0"
              >
                <Check className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <span className={cn(
              'group/label flex items-center gap-1 flex-1 min-w-0 text-[15px] leading-snug',
              isLocked ? 'text-white/35 font-normal' : overdue ? 'text-white font-medium' : 'text-white/90 font-medium'
            )}>
              <span className="truncate">{task.label}</span>
              {canEditDates && !isLocked && (
                <button
                  onClick={e => { e.stopPropagation(); setEditingLabel(true) }}
                  className="opacity-0 group-hover/label:opacity-60 hover:!opacity-100 transition-opacity shrink-0"
                >
                  <Pencil className="w-2.5 h-2.5" />
                </button>
              )}
            </span>
          )}
          {task.assignee && !isLocked && (
            <Avatar
              name={task.assignee.name}
              color={task.assignee.avatar_color}
              size="sm"
              avatarUrl={task.assignee.avatar_url}
            />
          )}
        </div>

        {/* Waiting on indicator for locked tasks */}
        {isLocked && blockingTasks.length > 0 && (
          <span className="block text-[11px] text-[#444] mt-1 pl-[18px] truncate">
            Waiting on: {blockingTasks.map(t => t.label).join(', ')}
          </span>
        )}

        {/* Row 2: due date + comment count */}
        {!isLocked && (
          <div className="flex items-center gap-2.5 pl-[22px]">
            {task.due_date && !editingDate && (
              canEditDates ? (
                <button
                  onClick={e => { e.stopPropagation(); setEditingDate(true) }}
                  className={cn('flex items-center gap-1 text-[13px] tabular-nums hover:text-white transition-colors group/duedate', overdue ? 'text-[#ff5533]' : 'text-white/40')}
                >
                  {formatDate(task.due_date)}
                  <Pencil className="w-2.5 h-2.5 opacity-0 group-hover/duedate:opacity-60 transition-opacity shrink-0" />
                </button>
              ) : (
                <span className={cn('text-[13px] tabular-nums', overdue ? 'text-[#ff5533]' : 'text-white/40')}>
                  {formatDate(task.due_date)}
                </span>
              )
            )}
            {!task.due_date && !editingDate && canEditDates && !isLocked && (
              <button
                onClick={e => { e.stopPropagation(); setEditingDate(true) }}
                className="flex items-center gap-1 text-[13px] text-white/20 hover:text-white/50 transition-colors"
              >
                <Pencil className="w-2.5 h-2.5" />
                <span>Set deadline</span>
              </button>
            )}
            {commentCount > 0 && (
              <span className="flex items-center gap-1.5 text-xs">
                <MessageSquare className={cn('w-3 h-3 shrink-0', hasUnread ? 'text-[#f7931a]' : 'text-[#555]')} />
                <span className={hasUnread ? 'text-[#f7931a]' : 'text-[#555]'}>{commentCount}</span>
                {hasUnread && <span className="w-1 h-1 rounded-full bg-[#f7931a] ml-0.5" />}
                <button
                  onClick={e => { e.stopPropagation(); onReplyToLatest(task.id) }}
                  className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 text-[#555] hover:text-[#888] transition-all ml-0.5"
                >
                  <CornerDownLeft className="w-3 h-3" />
                  <span className="text-[10px]">Reply</span>
                </button>
              </span>
            )}
            {overdue && <AlertCircle className="w-3 h-3 text-[#ff3c00] shrink-0" />}
          </div>
        )}

        {/* Brief on the row itself (the editor stays in the expand panel) */}
        {task.brief && !isExpanded && (
          <BriefPreview brief={task.brief} lines={2} className="mt-2 ml-[22px]" />
        )}
      </div>

      {/* Inline note box + action buttons */}
      {(showAssigneeAction || showApproverActions) && (
        <div className="px-4 pb-4 space-y-2" onClick={e => e.stopPropagation()}>
          {nextUserForNote && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5">
                <Avatar name={nextUserForNote.user.name} color={nextUserForNote.user.avatar_color} size="sm" avatarUrl={nextUserForNote.user.avatar_url} />
                <span className="text-[11px] text-[#555]">
                  Note for <span className="text-[#888] font-medium">{nextUserForNote.user.name.split(' ')[0]}</span> <span className="text-[#444]">(optional)</span>
                </span>
              </div>
              <textarea
                value={noteText}
                onChange={e => { if (e.target.value.length <= 300) setNoteText(e.target.value) }}
                placeholder={`Note for ${nextUserForNote.user.name.split(' ')[0]}…`}
                rows={2}
                className="w-full px-2 py-1.5 bg-[#141414] border border-[#2e2e2e] rounded text-xs text-white placeholder-[#444] resize-none focus:outline-none focus:ring-1 focus:ring-[#ff3c00] leading-relaxed"
              />
            </div>
          )}
          <div className="flex items-center gap-2">
            {showAssigneeAction && isClientAction && (
              <>
                <button
                  onClick={() => { setClientChangesOpen(o => !o); }}
                  disabled={actionLoading}
                  className={cn(
                    'flex-1 py-1.5 px-3 border text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 cursor-pointer',
                    clientChangesOpen
                      ? 'border-[#ff3c00]/70 bg-[#ff3c00]/10 text-[#ff6644]'
                      : 'border-[#ff3c00]/30 hover:border-[#ff3c00]/60 hover:bg-[#ff3c00]/5 text-[#ff6644]'
                  )}
                >
                  Client Requested Changes
                </button>
                <button
                  onClick={handleStatusAction}
                  disabled={actionLoading}
                  className="btn-green flex-1 py-1.5 px-3 disabled:cursor-not-allowed cursor-pointer text-white text-xs font-semibold rounded-lg"
                >
                  {actionLoading ? <span className="flex items-center justify-center gap-1.5"><Spinner />Saving…</span> : 'Client Approved'}
                </button>
              </>
            )}
            {showAssigneeAction && !isClientAction && (
              <button
                onClick={handleStatusAction}
                disabled={actionLoading}
                className="btn-primary flex-1 py-1.5 px-3 disabled:cursor-not-allowed cursor-pointer text-white text-xs font-semibold rounded-lg"
              >
                {actionLoading
                  ? <span className="flex items-center justify-center gap-1.5"><Spinner />{
                      actionLabel === 'Submit for Review' ? 'Submitting…' :
                      actionLabel === 'Mark Complete' ? 'Saving…' :
                      actionLabel === 'Resubmit' ? 'Submitting…' : 'Updating…'
                    }</span>
                  : actionLabel}
              </button>
            )}
            {showApproverActions && (
              <>
                <button
                  onClick={() => setSendBackOpen(s => !s)}
                  disabled={actionLoading}
                  className={cn(
                    'flex-1 py-1.5 px-3 border text-xs font-semibold rounded-lg transition-colors disabled:opacity-50',
                    sendBackOpen
                      ? 'border-[#ff3c00]/70 bg-[#ff3c00]/10 text-[#ff6644] cursor-pointer'
                      : 'border-[#ff3c00]/30 hover:border-[#ff3c00]/60 hover:bg-[#ff3c00]/5 text-[#ff6644] cursor-pointer'
                  )}
                >
                  Send Back
                </button>
                <button
                  onClick={handleApprove}
                  disabled={actionLoading}
                  className="btn-green flex-1 py-1.5 px-3 disabled:cursor-not-allowed cursor-pointer text-white text-xs font-semibold rounded-lg"
                >
                  {actionLoading ? <span className="flex items-center justify-center gap-1.5"><Spinner />Approving…</span> : 'Approve'}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Send back inline form */}
      {sendBackOpen && (
        <div
          className="mx-4 mb-4 p-4 bg-[#2a2a2a] rounded-lg space-y-2.5"
          style={{ border: '1px solid rgba(255,255,255,0.09)' }}
          onClick={e => e.stopPropagation()}
        >
          <p className="text-xs font-semibold text-[#888]">Send back for revision</p>
          <div>
            <label className="text-[10px] text-[#555] uppercase tracking-wider">Revised deadline (required)</label>
            <DateHourPicker
              value={sendBackDate}
              min={format(new Date(), "yyyy-MM-dd'T'HH:mm")}
              onChange={setSendBackDate}
              className="w-full mt-1 px-2 py-1.5 bg-[#141414] border border-[#2e2e2e] rounded text-xs text-white focus:outline-none focus:ring-1 focus:ring-[#ff3c00]"
            />
          </div>
          <div>
            <label className="text-[10px] text-[#555] uppercase tracking-wider">Reason (optional)</label>
            <textarea
              value={sendBackReason}
              onChange={e => setSendBackReason(e.target.value)}
              placeholder="Add context for the assignee..."
              rows={2}
              className="w-full mt-1 px-2 py-1.5 bg-[#141414] border border-[#2e2e2e] rounded text-xs text-white placeholder-[#444] resize-none focus:outline-none focus:ring-1 focus:ring-[#ff3c00] leading-relaxed"
            />
          </div>
          <AutoApproveCheckbox task={task} checked={sendBackAutoApprove} onChange={setSendBackAutoApprove} disabled={actionLoading} />
          <div className="flex items-center gap-3 pt-0.5">
            <button
              onClick={() => { setSendBackOpen(false); setSendBackDate(''); setSendBackReason(''); setSendBackAutoApprove(false) }}
              className="text-xs text-[#555] hover:text-[#888] transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSendBack}
              disabled={actionLoading || !sendBackDate || !Number.isFinite(new Date(sendBackDate).getTime()) || new Date(sendBackDate).getTime() <= Date.now()}
              className="ml-auto py-1 px-3 bg-[#ff3c00] hover:bg-[#e63600] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer text-white text-xs font-semibold rounded transition-colors"
            >
              {actionLoading ? <span className="flex items-center justify-center gap-1.5"><Spinner />Sending…</span> : 'Confirm Send Back'}
            </button>
          </div>
        </div>
      )}

      {/* Client Requested Changes form */}
      {clientChangesOpen && isClientAction && (
        <div
          className="mx-4 mb-4 p-4 bg-[#2a2a2a] rounded-lg space-y-3"
          style={{ border: '1px solid rgba(255,255,255,0.09)' }}
          onClick={e => e.stopPropagation()}
        >
          <p className="text-xs font-semibold text-[#888]">Which tasks need to go back?</p>
          {depTasks.length === 0 ? (
            <p className="text-xs text-[#555]">No completed dependency tasks found.</p>
          ) : (
            <div className="space-y-1.5">
              {depTasks.map(dt => (
                <label key={dt.id} className="flex items-center gap-2.5 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={clientChangesTaskIds.includes(dt.id)}
                    onChange={() => setClientChangesTaskIds(prev =>
                      prev.includes(dt.id) ? prev.filter(id => id !== dt.id) : [...prev, dt.id]
                    )}
                    className="accent-[#ff3c00]"
                  />
                  <span className="text-xs text-[#ccc] group-hover:text-white transition-colors">{dt.label}</span>
                  {dt.assignee && <span className="text-[11px] text-[#555]">— {(dt.assignee as User).name}</span>}
                </label>
              ))}
            </div>
          )}
          <ClientRevisionFields
            selectedTasks={depTasks.filter(dt => clientChangesTaskIds.includes(dt.id))}
            link={clientChangesLink}
            onLinkChange={setClientChangesLink}
            notes={clientChangesNotes}
            onNoteChange={(id, value) => setClientChangesNotes(prev => ({ ...prev, [id]: value }))}
            disabled={actionLoading}
          />
          <div>
            <p className="text-xs font-semibold text-[#888] mb-1.5">New due date for the reopened tasks</p>
            <DateHourPicker
              value={clientChangesDate}
              onChange={setClientChangesDate}
              className="px-2 py-1.5 bg-[#141414] border border-[#2e2e2e] rounded text-xs text-white focus:outline-none focus:ring-1 focus:ring-[#ff3c00] [color-scheme:dark]"
            />
          </div>
          <div className="flex items-center gap-3 pt-0.5">
            <button
              onClick={() => { setClientChangesOpen(false); setClientChangesTaskIds([]) }}
              className="text-xs text-[#555] hover:text-[#888] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleClientChanges}
              disabled={actionLoading || clientChangesTaskIds.length === 0 || !clientChangesDate}
              className="ml-auto py-1 px-3 bg-[#ff3c00] hover:bg-[#e63600] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer text-white text-xs font-semibold rounded transition-colors"
            >
              {actionLoading ? <span className="flex items-center justify-center gap-1.5"><Spinner />Sending…</span> : 'Confirm'}
            </button>
          </div>
        </div>
      )}

      {/* Revert link */}
      {canRevert && (
        <div className="px-4 pb-3" onClick={e => e.stopPropagation()}>
          <button
            onClick={handleRevert}
            disabled={reverting}
            className="text-[11px] text-[#555] hover:text-[#888] transition-colors disabled:opacity-40 cursor-pointer"
          >
            {reverting ? 'Reverting…' : `↩ Undo — revert to ${STATUS_LABELS[lastHistory!.from_status]}`}
          </button>
        </div>
      )}

      {/* Expandable detail panel */}
      {isExpanded && (!isLocked || canReassign) && (
        <div
          className="mx-3 mb-3 p-3 bg-[#111111] border border-[#1e1e1e] rounded-lg space-y-2.5"
          onClick={e => e.stopPropagation()}
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[10px] text-[#555] uppercase tracking-wider mb-1">Assignee</p>
              {task.assignee ? (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Avatar name={task.assignee.name} color={task.assignee.avatar_color} size="sm" avatarUrl={task.assignee.avatar_url} />
                  <span className="text-xs text-[#ccc]">{task.assignee.name}</span>
                  {canReassign && !['done', 'approved'].includes(task.status) && (
                    <button
                      onClick={() => setReassignOpen(o => !o)}
                      className="text-[11px] text-[#f7931a]/60 hover:text-[#f7931a] hover:underline cursor-pointer transition-colors"
                    >
                      Reassign
                    </button>
                  )}
                </div>
              ) : <span className="text-xs text-[#555]">—</span>}
              {reassignOpen && (
                <ReassignDropdown
                  task={task}
                  currentUser={currentUser}
                  episode={episode}
                  onReassigned={(updated, msg) => {
                    onTaskUpdate(updated)
                    setReassignOpen(false)
                    onReassignToast(msg)
                  }}
                  onClose={() => setReassignOpen(false)}
                />
              )}
            </div>
            <div>
              <p className="text-[10px] text-[#555] uppercase tracking-wider mb-1">Due Date</p>
              {canEditDates && !isLocked ? (
                <button
                  onClick={e => { e.stopPropagation(); setEditingDate(true) }}
                  className={cn('flex items-center gap-1 text-xs hover:text-white transition-colors group/expandeddate', overdue ? 'text-[#ff3c00]' : task.due_date ? 'text-[#ccc]' : 'text-white/30')}
                >
                  {task.due_date ? formatDate(task.due_date) : 'Set deadline'}
                  <Pencil className="w-2.5 h-2.5 opacity-0 group-hover/expandeddate:opacity-60 transition-opacity" />
                </button>
              ) : (
                <span className={cn('text-xs', overdue ? 'text-[#ff3c00]' : 'text-[#ccc]')}>
                  {task.due_date ? formatDate(task.due_date) : '—'}
                </span>
              )}
            </div>
          </div>
          {task.requires_approval && task.approver && (
            <div>
              <p className="text-[10px] text-[#555] uppercase tracking-wider mb-1">Approver</p>
              <div className="flex items-center gap-1.5">
                <Avatar name={task.approver.name} color={task.approver.avatar_color} size="sm" avatarUrl={task.approver.avatar_url} />
                <span className="text-xs text-[#ccc]">{task.approver.name}</span>
              </div>
            </div>
          )}
          {showFootageLink && (
            <div>
              <p className="text-[10px] text-[#555] uppercase tracking-wider mb-1">Footage</p>
              <a
                href={episode.footage_url!}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-[#f7931a] hover:text-[#e07d10] transition-colors"
                onClick={e => e.stopPropagation()}
              >
                {getDomain(episode.footage_url!)} →
              </a>
            </div>
          )}
          {task.note && (
            <div>
              <p className="text-[10px] text-[#555] uppercase tracking-wider mb-1">Note</p>
              <p className="text-xs text-[#ff9980] leading-relaxed">{task.note}</p>
            </div>
          )}
          {/* Per-task brief — rich text instructions (e.g. thumbnail direction) */}
          {(task.brief || canManageClients(currentUser)) && (
            <div>
              <p className="text-[10px] text-[#555] uppercase tracking-wider mb-1">Brief</p>
              <TaskBriefEditor
                taskId={task.id}
                episodeId={task.episode_id}
                initialBrief={task.brief ?? null}
                canEdit={canManageClients(currentUser)}
                currentUser={currentUser}
                assigneeId={task.assignee_id}
                onSaved={(newBrief) => onTaskUpdate({ ...task, brief: newBrief } as Task)}
                compact
              />
            </div>
          )}
          {/* Approver: review the next version or approve it on completion */}
          {task.status === 'revision' && task.approver_id && !task.client_revision_parent_id && !episode.archived &&
            (currentUser.id === task.approver_id || currentUser.role === 'admin' || currentUser.role === 'ops_manager') && (
            <AutoApproveRevisionToggle task={task} onSaved={onTaskUpdate} />
          )}
          {canReassign && !episode.archived && (
            <TaskStructureEditor
              key={`${task.id}:${(task.dep_task_ids ?? []).join(',')}:${task.requires_approval ? task.approver_id : ''}`}
              task={task}
              allTasks={allTasks}
              allUsers={allUsers}
              onTasksReplace={onTasksReplace}
              onToast={onReassignToast}
            />
          )}
        </div>
      )}

      {/* Action error */}
      {actionError && (
        <div className="mx-3 mb-2 px-2 py-1.5 bg-[#ff3c00]/10 border border-[#ff3c00]/30 rounded text-[10px] text-[#ff9980]" onClick={e => e.stopPropagation()}>
          {actionError}
        </div>
      )}

      {/* Date edit inline */}
      {editingDate && !isLocked && (
        <div className="px-3 pb-3 flex items-center gap-1.5" onClick={e => e.stopPropagation()}
          onKeyDown={e => {
            if (e.key === 'Enter') commitDate()
            if (e.key === 'Escape') { setDateValue(toDatetimeLocal(task.due_date)); setEditingDate(false) }
          }}>
          <DateHourPicker
            value={dateValue}
            onChange={setDateValue}
            autoFocus
            className="flex-1"
          />
          <button onClick={commitDate} className="p-0.5 rounded bg-[#ff3c00] text-white shrink-0">
            <Check className="w-3 h-3" />
          </button>
        </div>
      )}

    </div>
  )
}
