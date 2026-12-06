'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ResizeMotion } from '@/components/motion/WorkflowMotion'

// Optional brief per task in the New Project form. Collapsed by default so the
// form stays short; each task expands on its own. Drafts stay in the parent's
// state, so collapsing a row never loses what was typed.

interface TaskRef {
  key: number
  label: string
  assigneeName?: string
}

interface Props {
  tasks: TaskRef[]
  briefs: Record<number, string>
  onChange: (key: number, value: string) => void
  disabled?: boolean
}

export function TaskBriefInputs({ tasks, briefs, onChange, disabled }: Props) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  const written = tasks.filter(t => briefs[t.key]?.trim()).length

  function toggle(key: number) {
    setOpen(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <div>
      <p className="text-[13px] font-medium text-[#ccc] mb-1">
        Task briefs <span className="text-[#555] font-normal">(optional{written > 0 ? `, ${written} written` : ''})</span>
      </p>
      <p className="text-[12px] text-[#555] mb-2">Each brief shows on its assignee&apos;s dashboard once the task starts.</p>
      <div className="rounded-xl overflow-hidden divide-y divide-[#242424]" style={{ border: '1px solid rgba(255,255,255,0.08)' }}>
        {tasks.map(t => {
          const isOpen = open.has(t.key)
          const hasBrief = Boolean(briefs[t.key]?.trim())
          const inputId = `task-brief-${t.key}`
          return (
            <div key={t.key} style={{ background: '#1a1a1a' }}>
              <button
                type="button"
                onClick={() => toggle(t.key)}
                aria-expanded={isOpen}
                aria-controls={inputId}
                className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#202020] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#f7931a]"
              >
                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', hasBrief ? 'bg-[#f7931a]' : 'bg-[#333]')} aria-hidden />
                <span className="flex-1 truncate text-[#ccc]">{t.label}</span>
                {t.assigneeName && <span className="text-xs text-[#555] shrink-0">{t.assigneeName}</span>}
                <span className="text-[11px] text-[#666] shrink-0">{hasBrief ? 'Edit brief' : 'Add brief'}</span>
                <ChevronDown className={cn('w-3.5 h-3.5 text-[#555] shrink-0 transition-transform duration-200 motion-reduce:transition-none', isOpen && 'rotate-180')} />
              </button>
              <ResizeMotion>
                {isOpen && (
                  <div className="px-3 pb-3">
                    <label htmlFor={inputId} className="sr-only">Brief for {t.label}</label>
                    <textarea
                      id={inputId}
                      value={briefs[t.key] ?? ''}
                      onChange={e => onChange(t.key, e.target.value.slice(0, 10000))}
                      placeholder="Instructions, reference links, style notes…"
                      rows={3}
                      disabled={disabled}
                      autoFocus
                      className="w-full px-3 py-2 bg-[#141414] border border-[#2e2e2e] rounded-lg text-[13px] text-white placeholder-[#444] resize-y focus:outline-none focus:ring-1 focus:ring-[#f7931a] leading-relaxed disabled:opacity-60"
                    />
                  </div>
                )}
              </ResizeMotion>
            </div>
          )
        })}
      </div>
    </div>
  )
}
