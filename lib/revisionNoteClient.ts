// Browser helper for /api/tasks/revision-note. Returns the saved brief, or
// undefined when the note could not be stored (the send back itself stands).
export async function saveRevisionNote(taskId: string, note: string): Promise<string | null | undefined> {
  try {
    const res = await fetch('/api/tasks/revision-note', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, note: note.trim() }),
    })
    if (!res.ok) {
      console.error('[revision-note] failed:', res.status)
      return undefined
    }
    const data = await res.json()
    return (data.brief as string | null) ?? null
  } catch (e) {
    console.error('[revision-note] failed:', e)
    return undefined
  }
}
