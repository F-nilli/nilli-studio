'use client'

import { STATUS_LABELS, cn } from '@/lib/utils'
import type { Task } from '@/lib/types'

// Checkbox list of the project's other tasks, used to pick what a task waits
// on. Tasks are grouped by track and show their status so it is clear which
// dependencies are already complete.

interface Props {
  tasks: Task[]
  selected: string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
  /** Shown as the list's accessible name. */
  label: string
}

export function DependencyPicker({ tasks, selected, onChange, disabled, label }: Props) {
  if (tasks.length === 0) return <p className="text-xs text-[#555]">No other tasks in this project.</p>
  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id])
  return (
    <fieldset className="max-h-48 overflow-y-auto rounded-lg border border-[#2a2a2a] divide-y divide-[#222]" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      {tasks.map(t => {
        const complete = t.status === 'done' || t.status === 'approved'
        return (
          <label key={t.id} className="flex items-center gap-2.5 px-2.5 py-1.5 cursor-pointer hover:bg-white/[0.03] transition-colors">
            <input
              type="checkbox"
              checked={selected.includes(t.id)}
              onChange={() => toggle(t.id)}
              className="accent-[#ff3c00]"
            />
            <span className="flex-1 min-w-0 truncate text-xs text-[#ccc]">{t.label}</span>
            <span className="text-[10px] text-[#555] shrink-0">{t.track}</span>
            <span className={cn('text-[10px] shrink-0', complete ? 'text-green-400/80' : 'text-[#666]')}>
              {STATUS_LABELS[t.status]}
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}
