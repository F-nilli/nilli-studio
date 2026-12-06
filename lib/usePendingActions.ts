import { useState, useRef, useEffect } from 'react'

export interface PendingAction {
  id: string
  label: string
  expiresAt: number
}

interface PendingEntry extends PendingAction {
  revert: () => void
  // commit accepts a silent flag — when true, the action is committed but
  // any notification side effects (in-app, push, slack, downstream comment
  // pings) are skipped. The DB write and activity log still happen.
  commit: (silent: boolean) => Promise<void>
  timer: ReturnType<typeof setTimeout>
}

export function usePendingActions() {
  const [visible, setVisible] = useState<PendingAction[]>([])
  const entriesRef = useRef<Map<string, PendingEntry>>(new Map())

  function addPending(
    label: string,
    revert: () => void,
    commit: (silent: boolean) => Promise<void>
  ): string {
    const id = Math.random().toString(36).slice(2, 9)
    const expiresAt = Date.now() + 5000

    const timer = setTimeout(async () => {
      entriesRef.current.delete(id)
      setVisible(prev => prev.filter(a => a.id !== id))
      await commit(false).catch(console.error)
    }, 5000)

    entriesRef.current.set(id, { id, label, expiresAt, revert, commit, timer })
    setVisible(prev => [...prev, { id, label, expiresAt }])
    return id
  }

  function undoPending(id: string) {
    const entry = entriesRef.current.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    entriesRef.current.delete(id)
    setVisible(prev => prev.filter(a => a.id !== id))
    entry.revert()
  }

  // Commit immediately, but tell the commit to skip all notifications.
  function silentPending(id: string) {
    const entry = entriesRef.current.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    entriesRef.current.delete(id)
    setVisible(prev => prev.filter(a => a.id !== id))
    entry.commit(true).catch(console.error)
  }

  // Closing or reloading the tab doesn't unmount React, so pending actions
  // would silently never be written. While any are pending, the browser
  // asks before leaving; if the user leaves anyway, commit them right away
  // (best effort: the request may not finish before the page is gone).
  useEffect(() => {
    if (visible.length === 0) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (entriesRef.current.size === 0) return
      e.preventDefault()
      e.returnValue = ''
    }
    const onPageHide = () => {
      const entries = Array.from(entriesRef.current.values())
      entriesRef.current.clear()
      for (const entry of entries) {
        clearTimeout(entry.timer)
        entry.commit(false).catch(console.error)
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [visible.length])

  // Auto-commit all pending on unmount (page navigation). Falls back to
  // non-silent commit so the user's action isn't lost if they navigate away.
  useEffect(() => {
    return () => {
      const entries = Array.from(entriesRef.current.values())
      for (const entry of entries) {
        clearTimeout(entry.timer)
        entry.commit(false).catch(console.error)
      }
      entriesRef.current.clear()
    }
  }, [])

  return { pendingActions: visible, addPending, undoPending, silentPending }
}
