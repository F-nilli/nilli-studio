// Rush projects and the unlock deadline floor.
//
// Template deadlines are "release − due_days". When a project is created with
// less time before release than its template needs, those dates land in the
// past and every task starts overdue. Two layers fix that:
//
// 1. Compression (at creation): the template's offsets are scaled by a rush
//    factor stored on the episode, so the whole schedule fits between now and
//    release with the same proportions.
// 2. Floor (at unlock): a task never unlocks already overdue. A computed
//    deadline gets at least RUSH_MIN_WINDOW_HOURS from the moment it starts,
//    capped at the release time when release is still in the future.
//
// The database trigger `unlock_dependent_tasks` mirrors this logic (see
// supabase/migration_rush_deadlines.sql). Keep the two in sync.

export const RUSH_MIN_WINDOW_HOURS = 24
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/**
 * Scale factor (0 to 1) for a rush project, or null when the template fits.
 * A project is a rush when there is less time before release than the
 * template's longest offset plus one day (the first task's working time).
 */
export function computeRushFactor(releaseAtMs: number, nowMs: number, maxDueDays: number): number | null {
  if (!Number.isFinite(releaseAtMs) || !(maxDueDays > 0)) return null
  const availableDays = (releaseAtMs - nowMs) / DAY_MS
  const neededDays = maxDueDays + 1
  if (availableDays >= neededDays) return null
  const factor = Math.max(0, availableDays) / neededDays
  return Math.round(factor * 10000) / 10000
}

/** Deadline for a task: release − due_days, compressed by the rush factor. */
export function scheduledDueMs(releaseAtMs: number, dueDays: number, rushFactor: number | null | undefined): number {
  return releaseAtMs - dueDays * (rushFactor ?? 1) * DAY_MS
}

/**
 * Minimum working window. `computed` deadlines (from due_days) always get the
 * full window; explicit deadlines someone typed are only adjusted when they
 * are already in the past.
 */
export function applyDeadlineFloor(
  dueMs: number,
  releaseAtMs: number,
  nowMs: number,
  computed: boolean,
  minHours: number = RUSH_MIN_WINDOW_HOURS
): number {
  const floorAt = nowMs + minHours * HOUR_MS
  if (dueMs >= floorAt) return dueMs
  if (!computed && dueMs >= nowMs) return dueMs
  if (releaseAtMs > nowMs) return Math.max(dueMs, Math.min(floorAt, releaseAtMs))
  return floorAt
}

export function maxDueDays(tasks: Array<{ due_days?: number | null; dueDays?: number | null }>): number {
  let max = 0
  for (const t of tasks) {
    const d = t.due_days ?? t.dueDays ?? null
    if (d !== null && d > max) max = d
  }
  return max
}
