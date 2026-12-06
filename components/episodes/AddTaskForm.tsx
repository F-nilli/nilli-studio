'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { Task, Track, User } from '@/lib/types'
import { TRACKS } from '@/lib/constants'
import { Spinner } from '@/components/ui/Spinner'
import { DateHourPicker } from '@/components/ui/DateHourPicker'
import { ResizeMotion } from '@/components/motion/WorkflowMotion'
import { DependencyPicker } from './DependencyPicker'
import { changeTaskStructure } from '@/lib/taskStructureClient'

// "Add task" on the project page (admin/ops). The task starts right away when
// it waits on nothing (or only on finished tasks), otherwise it is queued.

interface Props {
  episodeId: string
  allTasks: Task[]
  allUsers: User[]
  onTasksReplace: (tasks: Task[]) => void
  onToast: (msg: string) => void
}

const fieldClass =
  'w-full px-2.5 py-2 bg-[#141414] border border-[#2e2e2e] rounded-lg text-sm text-white placeholder-[#555] focus:outline-none focus:ring-1 focus:ring-[#f7931a] disabled:opacity-60'

export function AddTaskForm({ episodeId, allTasks, allUsers, onTasksReplace, onToast }: Props) {
  const activeUsers = allUsers.filter(u => u.active !== false)
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [track, setTrack] = useState<Track>('Long-form')
  const [assigneeId, setAssigneeId] = useState('')
  const [approverId, setApproverId] = useState('')
  const [deps, setDeps] = useState<string[]>([])
  const [dueDate, setDueDate] = useState('')
  const [brief, setBrief] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function reset() {
    setLabel(''); setTrack('Long-form'); setAssigneeId(''); setApproverId('')
    setDeps([]); setDueDate(''); setBrief(''); setError(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!label.trim() || !assigneeId || busy) return
    setBusy(true)
    setError(null)
    try {
      const { tasks, message } = await changeTaskStructure({
        action: 'create',
        episodeId,
        label: label.trim(),
        track,
        assigneeId,
        approverId: approverId || null,
        depTaskIds: deps,
        dueDate: dueDate ? new Date(dueDate).toISOString() : null,
        brief: brief.trim() || null,
      })
      onTasksReplace(tasks)
      onToast(message)
      reset()
      setOpen(false)
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-sm text-[#666] hover:text-[#f7931a] transition-colors font-medium focus:outline-none focus-visible:ring-1 focus-visible:ring-[#f7931a] rounded"
      >
        <Plus className="w-4 h-4" /> Add task
      </button>
    )
  }

  return (
    <ResizeMotion>
      <form onSubmit={submit} className="bg-[#1e1e1e] rounded-xl p-4 space-y-3" style={{ border: '1px solid rgba(255,255,255,0.1)' }}>
        <p className="text-sm font-semibold text-white">Add a task to this project</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block sm:col-span-2">
            <span className="block text-xs text-[#888] mb-1">Task name</span>
            <input value={label} onChange={e => setLabel(e.target.value)} maxLength={200} required autoFocus disabled={busy} className={fieldClass} placeholder="e.g. Extra short for X" />
          </label>
          <label className="block">
            <span className="block text-xs text-[#888] mb-1">Track</span>
            <select value={track} onChange={e => setTrack(e.target.value as Track)} disabled={busy} className={fieldClass}>
              {TRACKS.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs text-[#888] mb-1">Assignee</span>
            <select value={assigneeId} onChange={e => setAssigneeId(e.target.value)} required disabled={busy} className={fieldClass}>
              <option value="">Choose…</option>
              {activeUsers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs text-[#888] mb-1">Approver</span>
            <select value={approverId} onChange={e => setApproverId(e.target.value)} disabled={busy} className={fieldClass}>
              <option value="">No approval</option>
              {activeUsers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <div>
            <span className="block text-xs text-[#888] mb-1">Deadline <span className="text-[#555]">(optional)</span></span>
            <DateHourPicker value={dueDate} onChange={setDueDate} disabled={busy} className="w-full" />
          </div>
        </div>
        <div>
          <p className="text-xs text-[#888] mb-1">Waits on <span className="text-[#555]">(optional; with none, it starts right away)</span></p>
          <DependencyPicker tasks={allTasks} selected={deps} onChange={setDeps} disabled={busy} label="Tasks the new task waits on" />
        </div>
        <label className="block">
          <span className="block text-xs text-[#888] mb-1">Brief <span className="text-[#555]">(optional)</span></span>
          <textarea value={brief} onChange={e => setBrief(e.target.value)} rows={3} maxLength={10000} disabled={busy} className={`${fieldClass} resize-y leading-relaxed`} placeholder="Instructions, reference links…" />
        </label>
        {error && <p role="alert" className="text-xs text-[#ff6644]">{error}</p>}
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => { reset(); setOpen(false) }} disabled={busy} className="text-sm text-[#888] hover:text-white transition-colors">Cancel</button>
          <button
            type="submit"
            disabled={busy || !label.trim() || !assigneeId}
            className="ml-auto px-4 py-1.5 rounded-lg bg-[#f7931a] hover:bg-[#e07d10] text-black text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            {busy && <Spinner />}{busy ? 'Adding…' : 'Add task'}
          </button>
        </div>
      </form>
    </ResizeMotion>
  )
}
