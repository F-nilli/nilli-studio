// Marks a project created with less time than its template needs, so the
// team knows its deadlines were compressed (lib/rushSchedule.ts).
export function RushBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center text-[10px] font-bold uppercase tracking-wider bg-[#ff3c00]/15 text-[#ff7a4d] border border-[#ff3c00]/35 rounded px-1.5 py-0.5 leading-none ${className}`}
      title="Rush project: deadlines were compressed to fit the release date"
    >
      Rush
    </span>
  )
}
