'use client'

import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

// Lightweight accessible dialog: Escape and backdrop click close it, focus
// moves into it on open and back to the opener on close, and the page behind
// does not scroll. Content scrolls inside the panel.

interface Props {
  open: boolean
  title: string
  onClose: () => void
  children: React.ReactNode
  /** Tailwind max-width class for the panel. */
  width?: string
}

export function Modal({ open, title, onClose, children, width = 'max-w-3xl' }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    openerRef.current = document.activeElement as HTMLElement | null
    panelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      openerRef.current?.focus?.()
    }
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 sm:p-8 overflow-y-auto">
      <div className="fixed inset-0 bg-black/70 motion-safe:animate-[nilli-fade-in_160ms_ease-out]" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`relative w-full ${width} my-auto rounded-2xl bg-[#141414] shadow-2xl focus:outline-none motion-safe:animate-[nilli-dialog-in_180ms_ease-out]`}
        style={{ border: '1px solid rgba(255,255,255,0.1)' }}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#222]">
          <h2 className="text-[17px] font-bold text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#888] hover:text-white hover:bg-white/5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff3c00]/60"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[75vh] overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body
  )
}
