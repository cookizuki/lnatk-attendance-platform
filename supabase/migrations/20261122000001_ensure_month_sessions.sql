CREATE OR REPLACE FUNCTION public.ensure_month_sessions_for_month(p_month text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_first DATE; v_last DATE; v_today DATE; w DATE; t RECORD; d DATE;
BEGIN
  IF p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Invalid month: %', p_month;
  END IF;
  v_first := (p_month || '-01')::DATE;
  v_today := (NOW() AT TIME ZONE 'Asia/Manila')::DATE;
  IF v_first < DATE '2026-01-01'
     OR v_first > (date_trunc('month', v_today) + interval '24 months')::DATE THEN
    RAISE EXCEPTION 'Month out of range: %', p_month;
  END IF;
  v_last := (v_first + interval '1 month - 1 day')::DATE;

  FOR w IN
    SELECT g::DATE
    FROM generate_series(date_trunc('week', v_first)::DATE, v_last, interval '7 days') g
  LOOP
    IF EXISTS (SELECT 1 FROM sessions
               WHERE event_name IS NOT NULL AND session_date BETWEEN w AND w + 6) THEN
      CONTINUE;
    END IF;
    FOR t IN SELECT * FROM session_templates LOOP
      d := w + (t.weekday - 1);
      INSERT INTO sessions (session_type, session_date, opens_at, live_closes_at,
                            entries_close_at, confirm_viewing, allowed_statuses)
      VALUES (
        t.session_type, d,
        (d + t.opens_time) AT TIME ZONE 'Asia/Manila',
        CASE WHEN t.live_closes_time IS NULL THEN NULL
             ELSE (d + t.live_closes_time) AT TIME ZONE 'Asia/Manila' END,
        ((d + t.entries_close_after_days + 1)::TIMESTAMP - interval '1 second')
          AT TIME ZONE 'Asia/Manila',
        FALSE, t.allowed_statuses)
      ON CONFLICT (session_type, session_date) WHERE event_name IS NULL DO NOTHING;
    END LOOP;
  END LOOP;
END; $function$;

GRANT EXECUTE ON FUNCTION public.ensure_month_sessions_for_month(text)
  TO authenticated, anon;
