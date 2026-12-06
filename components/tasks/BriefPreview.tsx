'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { renderBriefBody } from '@/components/tasks/TaskBriefEditor'

// Compact, read-only brief shown on task rows and cards so it is visible
// without opening the task. Long briefs are clamped with a "Show all" toggle.
// Clicks inside never bubble to the row/card (links open, rows don't toggle).

interface Props {
  brief: string
  /** Visible lines while collapsed. */
  lines?: 2 | 3 | 4
  className?: string
}

const CLAMP: Record<NonNullable<Props['lines']>, string> = {
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
}

export function BriefPreview({ brief, lines = 3, className }: Props) {
  const [expanded, setExpanded] = useState(false)
  const text = brief.trim()
  if (!text) return null
  const isLong = text.split('\n').length > lines || text.length > lines * 90

  return (
    <div
      className={cn('px-3 py-2.5 rounded-lg', className)}
      style={{ background: 'rgba(247,147,26,0.06)', border: '1px solid rgba(247,147,26,0.15)' }}
      onClick={e => e.stopPropagation()}
    >
      <p className="text-[10px] font-semibold text-[#f7931a]/60 uppercase tracking-wider mb-1.5">Brief</p>
      <p
        className={cn('whitespace-pre-wrap text-[13px] leading-relaxed break-words', !expanded && CLAMP[lines])}
        style={{ color: 'rgba(255,255,255,0.82)' }}
      >
        {renderBriefBody(text)}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          className="mt-1 text-[11px] font-medium text-[#f7931a]/70 hover:text-[#f7931a] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#f7931a] rounded"
        >
          {expanded ? 'Show less' : 'Show all'}
        </button>
      )}
    </div>
  )
}
