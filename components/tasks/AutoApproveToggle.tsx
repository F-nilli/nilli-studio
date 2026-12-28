'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { withSaveMotion } from '@/lib/saveMotion'
import type { Task } from '@/lib/types'
import { cn } from '@/lib/utils'

// The approver's choice for the next version of a sent-back task: review it
// again, or approve it as soon as the assignee marks it complete. Covers one
// version only (the database clears it when the task leaves revision).

function nextVersion(task: Pick<Task, 'submission_count'>) {
  return (task.submission_count ?? 0) + 1
}

/** Controlled checkbox for the Send Back forms. */
export function AutoApproveCheckbox({
  task,
  checked,
  onChange,
  disabled,
}: {
  task: Pick<Task, 'submission_count'>
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className={cn('flex items-start gap-2.5 select-none', disabled ? 'opacity-60' : 'cursor-pointer')}>
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        disabled={disabled}
        className="mt-0.5 accent-[#ff3c00]"
      />
      <span className="text-[13px] leading-snug">
        <span className="text-[#ccc]">Approve v{nextVersion(task)} automatically</span>
        <span className="block text-[12px] text-[#666]">No second review: it counts as approved when it&apos;s marked complete.</span>
      </span>
    </label>
  )
}

/** Self-saving switch shown to the approver while the task is in revision. */
export function AutoApproveRevisionToggle({
  task,
  onSaved,
}: {
  task: Task
  onSaved: (task: Task) => void
}) {
  const supabase = createClient()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const on = Boolean(task.auto_approve_next)

  async function toggle() {
    if (saving) return
    setSaving(true)
    setError(null)
    const { data, error: err } = await withSaveMotion(
      supabase.from('tasks').update({ auto_approve_next: !on }).eq('id', task.id).eq('status', 'revision').select('*').single()
    )
    setSaving(false)
    if (err || !data) {
      console.error('[AutoApprove] save failed:', err)
      setError('Couldn’t save. Please try again.')
      return
    }
    onSaved({ ...task, ...(data as Task) })
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={toggle}
        disabled={saving}
        className="w-full flex items-center gap-3 text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ff3c00] rounded disabled:opacity-60"
      >
        <span
          className={cn(
            'relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none',
            on ? 'bg-[#ff3c00]' : 'bg-[#333]'
          )}
          aria-hidden
        >
          <span
            className={cn(
              'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform duration-200 motion-reduce:transition-none',
              on ? 'translate-x-[18px]' : 'translate-x-0.5'
            )}
          />
        </span>
        <span className="text-[13px] leading-snug">
          <span className="text-[#ccc]">Approve v{nextVersion(task)} automatically</span>
          <span className="block text-[12px] text-[#666]">
            {on ? 'No second review: it counts as approved when it’s marked complete.' : 'Off: the next version comes back to you for review.'}
          </span>
        </span>
      </button>
      {error && <p role="alert" className="text-xs text-[#ff6644]">{error}</p>}
    </div>
  )
}

/** Small chip telling the assignee no review is needed for this version. */
export function AutoApproveChip() {
  return (
    <span
      className="inline-flex items-center text-[10px] font-semibold uppercase tracking-wider text-green-300/90 bg-green-500/10 border border-green-500/25 rounded px-1.5 py-0.5 leading-none whitespace-nowrap"
      title="The approver chose to skip review of this version: marking it complete approves it."
    >
      No review needed
    </span>
  )
}
