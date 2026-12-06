'use client'

import { MAX_REVISION_NOTE } from '@/lib/briefRevision'

// Shared by both "Client Requested Changes" forms (project page + task modal).
// One review link for the whole round, plus an instruction box per selected
// task. On confirm these are stacked on top of each reopened task's brief, so
// nobody has to edit the briefs one by one afterwards.

interface Props {
  selectedTasks: Array<{ id: string; label: string }>
  link: string
  onLinkChange: (value: string) => void
  notes: Record<string, string>
  onNoteChange: (taskId: string, value: string) => void
  disabled?: boolean
}

const fieldClass =
  'w-full px-2.5 py-2 bg-[#141414] border border-[#2e2e2e] rounded-lg text-xs text-white placeholder-[#555] focus:outline-none focus:ring-1 focus:ring-[#ff3c00] leading-relaxed disabled:opacity-60'

export function ClientRevisionFields({ selectedTasks, link, onLinkChange, notes, onNoteChange, disabled }: Props) {
  if (selectedTasks.length === 0) return null
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="block text-xs font-semibold text-[#888] mb-1.5">
          Client review link <span className="font-normal text-[#555]">(optional, added to every reopened brief)</span>
        </span>
        <input
          type="url"
          inputMode="url"
          value={link}
          onChange={e => onLinkChange(e.target.value)}
          placeholder="Frame.io folder link"
          disabled={disabled}
          className={fieldClass}
        />
      </label>
      <div className="space-y-2">
        <p className="text-xs font-semibold text-[#888]">
          What needs to change? <span className="font-normal text-[#555]">(optional, shown at the top of each brief)</span>
        </p>
        {selectedTasks.map(t => (
          <label key={t.id} className="block">
            <span className="block text-[11px] text-[#aaa] mb-1">{t.label}</span>
            <textarea
              value={notes[t.id] ?? ''}
              onChange={e => onNoteChange(t.id, e.target.value.slice(0, MAX_REVISION_NOTE))}
              placeholder={`Instructions for ${t.label}`}
              rows={2}
              disabled={disabled}
              className={`${fieldClass} resize-y`}
            />
          </label>
        ))}
      </div>
    </div>
  )
}
