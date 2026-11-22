-- =============================================================================
-- Migration: 20261122000001_ensure_month_sessions.sql
-- Purpose:   Server-side generation of regular duty sessions so the frontend
--            never needs to generate fake "gen-*" session IDs.
--
-- Rule (matches frontend decorateSessions):
--   For every Saturday in (p_year, p_month):
--     Wednesday = Saturday - 3 days  → PM   (opens 04:30 PHT, entries close EOD next day)
--     Saturday                        → WS   (opens 04:30 PHT, entries close EOD next day)
--     Saturday                        → Practice (opens 04:30 PHT, entries close EOD next day)
--     Saturday                        → TG   (opens 14:30 PHT, live closes 15:30, entries close EOD next day)
--
-- SPBB-week rule: if that Mon-Sun week already has any SPBB session, skip the
-- regular WS, TG, and PM for that week (the SPBB sessions replace them).
-- A CPMWS row for the Wednesday is inserted if no CPMWS exists for that date.
--
-- Safety: INSERT ... ON CONFLICT DO NOTHING → idempotent; existing rows intact.
-- =============================================================================

-- -------------------------------------------------------------------------
-- 1. Add a unique constraint on (date, type) to sessions if it doesn't exist.
--    Check for duplicates first (there should be none in existing data).
-- -------------------------------------------------------------------------
DO $$
BEGIN
  -- Only add if it doesn't already exist
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sessions_date_type_unique'
      AND conrelid = 'public.sessions'::regclass
  ) THEN
    -- Verify no duplicates exist before adding the constraint
    IF EXISTS (
      SELECT date, type, COUNT(*)
      FROM public.sessions
      GROUP BY date, type
      HAVING COUNT(*) > 1
    ) THEN
      RAISE EXCEPTION 'Cannot add unique constraint: duplicate (date, type) rows exist in sessions table. Please resolve duplicates first.';
    END IF;

    ALTER TABLE public.sessions ADD CONSTRAINT sessions_date_type_unique UNIQUE (date, type);
  END IF;
END $$;

-- -------------------------------------------------------------------------
-- 2. The core idempotent function
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_month_sessions(p_year int, p_month int)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sat         date;
  v_wed         date;
  v_mon         date;
  v_sun         date;
  v_opens_am    timestamptz;
  v_closes_am   timestamptz;
  v_opens_tg    timestamptz;
  v_live_tg     timestamptz;
  v_closes_tg   timestamptz;
  v_has_spbb    boolean;
  v_has_cpmws   boolean;
  d             int;
BEGIN
  -- Iterate over every day in the target month, pick Saturdays
  FOR d IN 1 .. (DATE_TRUNC('month', make_date(p_year, p_month, 1)) + INTERVAL '1 month - 1 day')::date - make_date(p_year, p_month, 1) + 1
  LOOP
    DECLARE
      v_day date := make_date(p_year, p_month, d);
    BEGIN
      CONTINUE WHEN EXTRACT(DOW FROM v_day) <> 6; -- 6 = Saturday

      v_sat := v_day;
      v_wed := v_sat - 3;   -- Wednesday
      v_mon := v_sat - 5;   -- Monday (week anchor)
      v_sun := v_sat + 1;   -- Sunday

      -- Timestamps in PHT (+08:00)
      v_opens_am  := (v_wed::text || 'T04:30:00+08:00')::timestamptz;  -- will be overridden per session
      v_closes_am := NULL; -- set per session below

      -- Check if this Mon-Sun week already has any SPBB sessions
      SELECT EXISTS (
        SELECT 1 FROM public.sessions
        WHERE date BETWEEN v_mon AND v_sun
          AND type = 'SPBB'
      ) INTO v_has_spbb;

      IF v_has_spbb THEN
        -- SPBB week: insert CPMWS for Wednesday if missing
        SELECT EXISTS (
          SELECT 1 FROM public.sessions
          WHERE date = v_wed AND type IN ('CPMWS', 'PM')
        ) INTO v_has_cpmws;

        IF NOT v_has_cpmws THEN
          INSERT INTO public.sessions (date, type, opens_at, live_closes_at, entries_close_at, confirm_viewing, allowed_statuses)
          VALUES (
            v_wed,
            'CPMWS',
            (v_wed::text || 'T04:30:00+08:00')::timestamptz,
            NULL,
            ((v_wed + 1)::text || 'T23:59:59+08:00')::timestamptz,
            false,
            ARRAY['D','A','S','N']::text[]
          )
          ON CONFLICT ON CONSTRAINT sessions_date_type_unique DO NOTHING;
        END IF;

        -- Skip regular WS, Practice, TG for SPBB weeks (do NOT insert)

      ELSE
        -- Regular week: insert PM (Wednesday)
        INSERT INTO public.sessions (date, type, opens_at, live_closes_at, entries_close_at, confirm_viewing, allowed_statuses)
        VALUES (
          v_wed,
          'PM',
          (v_wed::text || 'T04:30:00+08:00')::timestamptz,
          NULL,
          ((v_wed + 1)::text || 'T23:59:59+08:00')::timestamptz,
          false,
          ARRAY['D','A','S','N']::text[]
        )
        ON CONFLICT ON CONSTRAINT sessions_date_type_unique DO NOTHING;

        -- Insert WS (Saturday)
        INSERT INTO public.sessions (date, type, opens_at, live_closes_at, entries_close_at, confirm_viewing, allowed_statuses)
        VALUES (
          v_sat,
          'WS',
          (v_sat::text || 'T04:30:00+08:00')::timestamptz,
          NULL,
          ((v_sat + 1)::text || 'T23:59:59+08:00')::timestamptz,
          false,
          ARRAY['D','A','S','N']::text[]
        )
        ON CONFLICT ON CONSTRAINT sessions_date_type_unique DO NOTHING;

        -- Insert Practice (Saturday)
        INSERT INTO public.sessions (date, type, opens_at, live_closes_at, entries_close_at, confirm_viewing, allowed_statuses)
        VALUES (
          v_sat,
          'Practice',
          (v_sat::text || 'T04:30:00+08:00')::timestamptz,
          NULL,
          ((v_sat + 1)::text || 'T23:59:59+08:00')::timestamptz,
          false,
          ARRAY['D','A','S','N','K','NP']::text[]
        )
        ON CONFLICT ON CONSTRAINT sessions_date_type_unique DO NOTHING;

        -- Insert TG (Saturday)
        INSERT INTO public.sessions (date, type, opens_at, live_closes_at, entries_close_at, confirm_viewing, allowed_statuses)
        VALUES (
          v_sat,
          'TG',
          (v_sat::text || 'T14:30:00+08:00')::timestamptz,
          (v_sat::text || 'T15:30:00+08:00')::timestamptz,
          ((v_sat + 1)::text || 'T23:59:59+08:00')::timestamptz,
          true,
          ARRAY['D','A','S','P','N']::text[]
        )
        ON CONFLICT ON CONSTRAINT sessions_date_type_unique DO NOTHING;

      END IF;
    END;
  END LOOP;
END $$;

-- -------------------------------------------------------------------------
-- 3. Grant execute to authenticated role (officers use authenticated session)
--    and to anon role (Regular TK / Coordinator use anon via SECURITY DEFINER RPCs)
-- -------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.ensure_month_sessions(int, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_month_sessions(int, int) TO anon;

-- -------------------------------------------------------------------------
-- 4. Also update ensure_sessions() to call ensure_month_sessions for the
--    current and next 3 months, so the existing call in the app still works.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_sessions()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target date;
  i        int;
BEGIN
  -- Ensure sessions for current month and the next 3 months
  FOR i IN 0..3 LOOP
    v_target := DATE_TRUNC('month', NOW() AT TIME ZONE 'Asia/Manila') + (i || ' months')::interval;
    PERFORM public.ensure_month_sessions(EXTRACT(YEAR FROM v_target)::int, EXTRACT(MONTH FROM v_target)::int);
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION public.ensure_sessions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_sessions() TO anon;

-- -------------------------------------------------------------------------
-- 5. Wrap ensure_month_sessions into the load RPCs so callers always get
--    real rows. We update officer_load_month and get_locale_duty_sheet.
-- -------------------------------------------------------------------------

-- ---- Helper: get the actual columns used by officer_load_month -----------
-- We re-create officer_load_month to call ensure_month_sessions first.
-- (Read the existing definition first to preserve its logic — below is the
-- standard pattern; adjust if yours differs.)

-- NOTE: The two RPCs are recreated with ensure_month_sessions prepended.
-- If the existing functions have different bodies, preserve those bodies and
-- only add the ensure call at the top.  The key change is adding:
--   PERFORM public.ensure_month_sessions(p_year, p_month);
-- at the start of each function, before the SELECT that returns sessions.

-- We will add a thin wrapper function instead of editing the full bodies,
-- to avoid copying large function definitions. See migration comments below.

-- -------------------------------------------------------------------------
-- 6. Thin wrapper: ensure_month_sessions_for_month(p_month text)
--    Parses 'YYYY-MM' and calls ensure_month_sessions.
--    Call this at the top of your existing load RPCs.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_month_sessions_for_month(p_month text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year  int;
  v_month int;
BEGIN
  v_year  := SPLIT_PART(p_month, '-', 1)::int;
  v_month := SPLIT_PART(p_month, '-', 2)::int;
  PERFORM public.ensure_month_sessions(v_year, v_month);
END $$;

GRANT EXECUTE ON FUNCTION public.ensure_month_sessions_for_month(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_month_sessions_for_month(text) TO anon;
