'use client'

import { useState } from 'react'
import { Trash2, ChevronDown } from 'lucide-react'
import { ResizeMotion } from '@/components/motion/WorkflowMotion'
import { cn } from '@/lib/utils'
import type { Task, User } from '@/lib/types'
import { Spinner } from '@/components/ui/Spinner'
import { DependencyPicker } from './DependencyPicker'
import { changeTaskStructure } from '@/lib/taskStructureClient'

// Admin/ops controls in a task's expand panel: what it waits on, who approves
// it, and removing it. Every change goes through /api/tasks/structure, which
// checks permissions, prevents dependency loops and starts any task whose
// dependencies become complete.

interface Props {
  task: Task
  allTasks: Task[]
  allUsers: User[]
  onTasksReplace: (tasks: Task[]) => void
  onToast: (msg: string) => void
}

const selectClass =
  'w-full px-2 py-1.5 bg-[#141414] border border-[#2e2e2e] rounded text-xs text-white focus:outline-none focus:ring-1 focus:ring-[#ff3c00] disabled:opacity-60'

export function TaskStructureEditor({ task, allTasks, allUsers, onTasksReplace, onToast }: Props) {
  const others = allTasks.filter(t => t.id !== task.id)
  const [deps, setDeps] = useState<string[]>(task.dep_task_ids ?? [])
  const [approverId, setApproverId] = useState<string>(task.requires_approval ? task.approver_id ?? '' : '')
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Collapsed by default: it's admin housekeeping, not part of the task.
  const [open, setOpen] = useState(false)

  const originalDeps = [...(task.dep_task_ids ?? [])].sort().join(',')
  const depsChanged = [...deps].sort().join(',') !== originalDeps
  const originalApprover = task.requires_approval ? task.approver_id ?? '' : ''
  const approverChanged = approverId !== originalApprover
  const dirty = depsChanged || approverChanged

  const activeUsers = allUsers.filter(u => u.active !== false || u.id === originalApprover)
  const dependents = others.filter(t => (t.dep_task_ids ?? []).includes(task.id))

  async function save() {
    setBusy('save')
    setError(null)
    try {
      const { tasks, message } = await changeTaskStructure({
        action: 'update',
        taskId: task.id,
        ...(depsChanged ? { depTaskIds: deps } : {}),
        ...(approverChanged ? { approverId: approverId || null } : {}),
      })
      onTasksReplace(tasks)
      onToast(message)
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(null)
  }

  async function remove() {
    setBusy('delete')
    setError(null)
    try {
      const { tasks, message } = await changeTaskStructure({ action: 'delete', taskId: task.id })
      onTasksReplace(tasks)
      onToast(message)
    } catch (e) {
      setError((e as Error).message)
      setBusy(null)
      setConfirmDelete(false)
    }
  }

  return (
    <div className="pt-2.5 mt-1 border-t border-[#1e1e1e]">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-1.5 text-[10px] text-[#555] hover:text-[#999] uppercase tracking-wider transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ff3c00] rounded"
      >
        Project structure
        {!open && (
          <span className="normal-case tracking-normal text-[11px] text-[#444]">
            · waits on {(task.dep_task_ids ?? []).length} · {task.requires_approval ? 'approval' : 'no approval'}
          </span>
        )}
        <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      <ResizeMotion>
      {open && (
      <div className="space-y-2.5 pt-2.5">

      <div>
        <p className="text-[11px] text-[#888] mb-1">Waits on</p>
        <DependencyPicker tasks={others} selected={deps} onChange={setDeps} disabled={busy !== null} label={`Tasks "${task.label}" waits on`} />
      </div>

      <label className="block">
        <span className="block text-[11px] text-[#888] mb-1">Approver</span>
        <select value={approverId} onChange={e => setApproverId(e.target.value)} disabled={busy !== null} className={selectClass}>
          <option value="">No approval (finishes as done)</option>
          {activeUsers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </label>

      {error && <p role="alert" className="text-xs text-[#ff6644]">{error}</p>}

      <div className="flex items-center gap-2">
        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={busy !== null}
            className="flex items-center gap-1 text-[11px] text-[#666] hover:text-[#ff6644] transition-colors disabled:opacity-50"
          >
            <Trash2 className="w-3 h-3" /> Remove task
          </button>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] text-[#ff9980]">
              Remove &ldquo;{task.label}&rdquo; and its comments?{dependents.length > 0 ? ` ${dependents.length} task${dependents.length === 1 ? '' : 's'} will stop waiting on it.` : ''}
            </span>
            <button type="button" onClick={() => setConfirmDelete(false)} disabled={busy !== null} className="text-[11px] text-[#888] hover:text-white">Cancel</button>
            <button
              type="button"
              onClick={remove}
              disabled={busy !== null}
              className="px-2 py-0.5 rounded bg-[#ff3c00] hover:bg-[#e63600] text-white text-[11px] font-semibold disabled:opacity-60 flex items-center gap-1"
            >
              {busy === 'delete' && <Spinner />}Remove
            </button>
          </div>
        )}
        {!confirmDelete && (
          <button
            type="button"
            onClick={save}
            disabled={!dirty || busy !== null}
            className="ml-auto px-3 py-1 rounded bg-[#f7931a] hover:bg-[#e07d10] text-black text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            {busy === 'save' && <Spinner />}{busy === 'save' ? 'Saving…' : 'Save changes'}
          </button>
        )}
      </div>
      </div>
      )}
      </ResizeMotion>
    </div>
  )
}
