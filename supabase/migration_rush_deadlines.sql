-- Rush projects + unlock deadline floor.
--
-- 1. episodes.rush_factor: set at creation when there is less time before
--    release than the template needs. Template offsets (tasks.due_days) are
--    multiplied by it when a task unlocks, so the schedule fits with the same
--    proportions. NULL = normal project.
-- 2. A task never unlocks already overdue: a computed deadline gets at least
--    24 hours from the moment it unlocks, capped at the release time while
--    release is still in the future. Explicit deadlines are only adjusted
--    when they are already in the past.
--
-- Mirrors lib/rushSchedule.ts. Safe to run more than once. Apply before
-- deploying the code that sets rush_factor.

BEGIN;

ALTER TABLE public.episodes ADD COLUMN IF NOT EXISTS rush_factor numeric(6,4);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'episodes_rush_factor_range') THEN
    ALTER TABLE public.episodes
      ADD CONSTRAINT episodes_rush_factor_range CHECK (rush_factor IS NULL OR (rush_factor >= 0 AND rush_factor <= 1));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.unlock_due_floor(p_due timestamptz, p_release timestamptz, p_computed boolean)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_due IS NULL THEN NULL
    WHEN p_due >= now() + interval '24 hours' THEN p_due
    WHEN NOT p_computed AND p_due >= now() THEN p_due
    WHEN p_release > now() THEN GREATEST(p_due, LEAST(now() + interval '24 hours', p_release))
    ELSE now() + interval '24 hours'
  END
$$;

-- Same as the version in migration_client_revision_rounds.sql, plus the rush
-- factor and the floor.
CREATE OR REPLACE FUNCTION public.unlock_dependent_tasks()
RETURNS trigger AS $$
DECLARE
  ws_tz text;
BEGIN
  IF NEW.status IN ('done', 'approved') AND OLD.status NOT IN ('done', 'approved') THEN
    SELECT COALESCE(NULLIF(timezone, ''), 'UTC') INTO ws_tz
    FROM public.workspace_settings LIMIT 1;
    ws_tz := COALESCE(ws_tz, 'UTC');

    UPDATE public.tasks t
    SET status = 'in_progress',
        due_date = public.unlock_due_floor(
          CASE
            -- No due date yet: release − due_days (× rush factor), at the
            -- release time, in the workspace timezone.
            WHEN t.due_date IS NULL AND t.due_days IS NOT NULL THEN
              (((e.release_date::timestamp + COALESCE(e.release_time, time '09:00'))
                - ((t.due_days * COALESCE(e.rush_factor, 1))::float8 * interval '1 day')) AT TIME ZONE ws_tz)
            ELSE t.due_date
          END,
          ((e.release_date::timestamp + COALESCE(e.release_time, time '09:00')) AT TIME ZONE ws_tz),
          t.due_date IS NULL AND t.due_days IS NOT NULL
        )
    FROM public.episodes e
    WHERE t.episode_id = NEW.episode_id
      AND e.id = t.episode_id
      AND t.status = 'locked'
      AND cardinality(t.client_revision_task_ids) = 0
      AND array_length(t.dep_task_ids, 1) > 0
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(t.dep_task_ids) AS dep_id
        LEFT JOIN public.tasks t2 ON t2.id = dep_id
        WHERE t2.id IS NULL OR t2.status NOT IN ('done', 'approved')
      );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

COMMIT;

NOTIFY pgrst, 'reload schema';
