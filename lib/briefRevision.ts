// Revision notes are stacked on top of a task's brief as labelled blocks, so
// the assignee sees the newest ask first and the original brief stays intact.
//
//   [Client revision · Dec 6]
//   Tighten the intro, fix the lower third at 12:40
//   Frame.io: https://f.io/abc
//
//   <original brief>
//
// The header line is recognised by renderBriefBody (TaskBriefEditor) and
// rendered as a small heading. Everything is plain text, so the brief stays
// editable by hand afterwards.

export type RevisionKind = 'client' | 'internal'

export const REVISION_HEADER_RE = /^\[(Client revision|Revision requested)(?: · [^\]]*)?\]$/

export const MAX_REVISION_NOTE = 2000
export const MAX_REVISION_LINK = 2000

/** Accepts only http(s) links; bare domains get https:// prepended. */
export function normalizeRevisionLink(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname.includes('.')) return null
    return url.toString()
  } catch {
    return null
  }
}

function linkLabel(link: string): string {
  try {
    const host = new URL(link).hostname.toLowerCase()
    if (host === 'f.io' || host.endsWith('.frame.io') || host === 'frame.io') return 'Frame.io'
  } catch {}
  return 'Link'
}

export function buildRevisionBlock(opts: {
  kind: RevisionKind
  note?: string | null
  link?: string | null
  version?: number | null
  date?: Date
}): string | null {
  const note = (opts.note ?? '').trim().slice(0, MAX_REVISION_NOTE)
  const link = normalizeRevisionLink(opts.link)
  if (!note && !link) return null

  const date = opts.date ?? new Date()
  const dateLabel = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const parts = [opts.kind === 'client' ? 'Client revision' : 'Revision requested']
  if (opts.version && opts.version > 0) parts.push(`for v${opts.version}`)
  parts.push(dateLabel)

  const lines = [`[${parts.join(' · ')}]`]
  if (note) lines.push(note)
  if (link) lines.push(`${linkLabel(link)}: ${link}`)
  return lines.join('\n')
}

/** Returns the new brief text, or the existing brief unchanged when there is nothing to add. */
export function stackRevisionOnBrief(
  existingBrief: string | null | undefined,
  opts: Parameters<typeof buildRevisionBlock>[0]
): string | null {
  const existing = (existingBrief ?? '').trim()
  const block = buildRevisionBlock(opts)
  if (!block) return existing || null
  return existing ? `${block}\n\n${existing}` : block
}
