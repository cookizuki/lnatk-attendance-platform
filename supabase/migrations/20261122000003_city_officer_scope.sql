-- City-scoped officer accounts. A NULL officers.city_id remains district-wide.
ALTER TABLE public.officers
  ADD COLUMN IF NOT EXISTS city_id integer NULL
  REFERENCES public.cities(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.current_officer_city_id()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.city_id
  FROM public.officers o
  WHERE o.user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_district_officer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.officers o
    WHERE o.user_id = auth.uid() AND o.city_id IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.get_officer_scope()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_city_id integer; v_city_name text;
BEGIN
  IF NOT public.is_officer() THEN RAISE EXCEPTION 'Officers only.'; END IF;
  v_city_id := public.current_officer_city_id();
  IF v_city_id IS NOT NULL THEN
    SELECT c.name INTO v_city_name FROM public.cities c WHERE c.id = v_city_id;
  END IF;
  RETURN jsonb_build_object('city_id', v_city_id, 'city_name', v_city_name,
                            'district_wide', v_city_id IS NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.current_officer_city_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_district_officer() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_officer_scope() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_officer_city_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_district_officer() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_officer_scope() TO authenticated;

-- Replace the existing district-wide policies with scope-aware access.
DROP POLICY IF EXISTS officer_all_cities ON public.cities;
DROP POLICY IF EXISTS officer_all_locales ON public.locales;
DROP POLICY IF EXISTS officer_all_officers ON public.officers;
DROP POLICY IF EXISTS officer_all_templates ON public.session_templates;
DROP POLICY IF EXISTS officer_all_sessions ON public.sessions;
DROP POLICY IF EXISTS officer_all_logs ON public.attendance_logs;
DROP POLICY IF EXISTS officer_all_edits ON public.attendance_edits;
DROP POLICY IF EXISTS officer_all_reports ON public.monthly_reports;
DROP POLICY IF EXISTS officer_all_snapshots ON public.report_snapshots;
DROP POLICY IF EXISTS officer_all_members ON public.members;
DROP POLICY IF EXISTS officer_all_coord_reports ON public.coordinator_reports;
DROP POLICY IF EXISTS officer_all_events ON public.events;

CREATE POLICY officer_read_scoped_cities ON public.cities
  FOR SELECT TO authenticated
  USING (public.is_officer() AND
    (public.is_district_officer() OR id = public.current_officer_city_id()));
CREATE POLICY district_manage_cities ON public.cities
  FOR ALL TO authenticated
  USING (public.is_district_officer()) WITH CHECK (public.is_district_officer());

CREATE POLICY officer_read_scoped_locales ON public.locales
  FOR SELECT TO authenticated
  USING (public.is_officer() AND
    (public.is_district_officer() OR city_id = public.current_officer_city_id()));
CREATE POLICY district_manage_locales ON public.locales
  FOR ALL TO authenticated
  USING (public.is_district_officer()) WITH CHECK (public.is_district_officer());
CREATE POLICY city_insert_own_locales ON public.locales
  FOR INSERT TO authenticated
  WITH CHECK (public.is_officer() AND NOT public.is_district_officer()
              AND city_id = public.current_officer_city_id());
CREATE POLICY city_update_own_locales ON public.locales
  FOR UPDATE TO authenticated
  USING (public.is_officer() AND NOT public.is_district_officer()
         AND city_id = public.current_officer_city_id())
  WITH CHECK (public.is_officer() AND NOT public.is_district_officer()
              AND city_id = public.current_officer_city_id());

-- Only district officers may read or alter account assignments.
CREATE POLICY district_manage_officers ON public.officers
  FOR ALL TO authenticated
  USING (public.is_district_officer()) WITH CHECK (public.is_district_officer());
CREATE POLICY district_manage_session_templates ON public.session_templates
  FOR ALL TO authenticated
  USING (public.is_district_officer()) WITH CHECK (public.is_district_officer());

-- Sessions are district-wide schedule rows. City officers can read schedules;
-- SPBB create/delete remains available through its scoped officer RPCs below.
CREATE POLICY officer_read_sessions ON public.sessions
  FOR SELECT TO authenticated USING (public.is_officer());
CREATE POLICY district_manage_sessions ON public.sessions
  FOR ALL TO authenticated
  USING (public.is_district_officer()) WITH CHECK (public.is_district_officer());

CREATE POLICY officer_manage_scoped_members ON public.members
  FOR ALL TO authenticated
  USING (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.locales l
      WHERE l.id = members.locale_id AND l.city_id = public.current_officer_city_id())))
  WITH CHECK (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.locales l
      WHERE l.id = members.locale_id AND l.city_id = public.current_officer_city_id())));

CREATE POLICY officer_manage_scoped_attendance ON public.attendance_logs
  FOR ALL TO authenticated
  USING (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.members m JOIN public.locales l ON l.id = m.locale_id
      WHERE m.id = attendance_logs.member_id AND l.city_id = public.current_officer_city_id())))
  WITH CHECK (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.members m JOIN public.locales l ON l.id = m.locale_id
      WHERE m.id = attendance_logs.member_id AND l.city_id = public.current_officer_city_id())));

CREATE POLICY officer_manage_scoped_attendance_edits ON public.attendance_edits
  FOR ALL TO authenticated
  USING (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.attendance_logs al JOIN public.members m ON m.id = al.member_id
      JOIN public.locales l ON l.id = m.locale_id
      WHERE al.id = attendance_edits.log_id AND l.city_id = public.current_officer_city_id())))
  WITH CHECK (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.attendance_logs al JOIN public.members m ON m.id = al.member_id
      JOIN public.locales l ON l.id = m.locale_id
      WHERE al.id = attendance_edits.log_id AND l.city_id = public.current_officer_city_id())));

CREATE POLICY officer_manage_scoped_monthly_reports ON public.monthly_reports
  FOR ALL TO authenticated
  USING (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.locales l WHERE l.id = monthly_reports.locale_id
        AND l.city_id = public.current_officer_city_id())))
  WITH CHECK (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.locales l WHERE l.id = monthly_reports.locale_id
        AND l.city_id = public.current_officer_city_id())));

CREATE POLICY officer_manage_scoped_coordinator_reports ON public.coordinator_reports
  FOR ALL TO authenticated
  USING (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.locales l WHERE l.id = coordinator_reports.locale_id
        AND l.city_id = public.current_officer_city_id())))
  WITH CHECK (public.is_officer() AND
    (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.locales l WHERE l.id = coordinator_reports.locale_id
        AND l.city_id = public.current_officer_city_id())));

-- Snapshots do not carry locale ownership, so keep them district-only.
CREATE POLICY district_manage_report_snapshots ON public.report_snapshots
  FOR ALL TO authenticated
  USING (public.is_district_officer()) WITH CHECK (public.is_district_officer());

CREATE POLICY district_manage_events ON public.events
  FOR ALL TO authenticated
  USING (public.is_district_officer()) WITH CHECK (public.is_district_officer());
CREATE POLICY city_read_events ON public.events
  FOR SELECT TO authenticated
  USING (public.is_officer() AND NOT public.is_district_officer());

-- Public locale selection remains unchanged for TK/coordinator users. An
-- authenticated city officer gets only their city's locale rows here too.
CREATE OR REPLACE FUNCTION public.get_active_locales()
RETURNS TABLE(locale_id integer, city_name character varying, locale_name character varying,
  access_code character varying, coordinator_name character varying)
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  SELECT l.id, c.name, l.name, NULL::varchar, l.coordinator_name
  FROM public.locales l JOIN public.cities c ON c.id = l.city_id
  WHERE l.is_active = TRUE
    AND (NOT public.is_officer() OR public.is_district_officer()
         OR l.city_id = public.current_officer_city_id())
  ORDER BY c.name, l.name;
$$;

-- Coordinator PIN RPCs share this verifier, so a city officer cannot use a
-- known PIN to operate on a locale in another city.
CREATE OR REPLACE FUNCTION public._verify_coordinator(p_code character varying, p_pin character varying)
RETURNS TABLE(locale_id integer, locale_name character varying, err text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE v record;
BEGIN
  SELECT * INTO v FROM public.locales
  WHERE (upper(access_code) = upper(trim(COALESCE(p_code, ''))) OR id::text = trim(COALESCE(p_code, '')))
    AND is_active;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::integer, NULL::varchar, 'Invalid locale or PIN.'::text; RETURN;
  END IF;
  IF public.is_officer() AND NOT public.is_district_officer()
     AND v.city_id <> public.current_officer_city_id() THEN
    RETURN QUERY SELECT NULL::integer, NULL::varchar, 'Locale is outside your city scope.'::text; RETURN;
  END IF;
  IF v.pin_locked_until IS NOT NULL AND v.pin_locked_until > NOW() THEN
    RETURN QUERY SELECT NULL::integer, NULL::varchar,
      ('Too many attempts. Try again after ' || to_char(v.pin_locked_until, 'HH24:MI'))::text; RETURN;
  END IF;
  IF v.coordinator_pin_hash IS NULL OR v.coordinator_pin_hash <> crypt(COALESCE(p_pin, ''), v.coordinator_pin_hash) THEN
    UPDATE public.locales SET
      pin_locked_until = CASE WHEN pin_failed_attempts + 1 >= 5 THEN NOW() + interval '15 minutes' ELSE pin_locked_until END,
      pin_failed_attempts = CASE WHEN pin_failed_attempts + 1 >= 5 THEN 0 ELSE pin_failed_attempts + 1 END
    WHERE id = v.id;
    RETURN QUERY SELECT NULL::integer, NULL::varchar, 'Invalid locale or PIN.'::text; RETURN;
  END IF;
  UPDATE public.locales SET pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = v.id;
  RETURN QUERY SELECT v.id, v.name, NULL::text;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_locale_duty_sheet(p_locale_id integer,
  p_month_year character varying DEFAULT to_char(CURRENT_DATE::timestamp with time zone, 'YYYY-MM'))
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_start date := (p_month_year || '-01')::date;
BEGIN
  IF public.is_officer() AND NOT public.is_district_officer()
     AND NOT EXISTS (SELECT 1 FROM public.locales l
       WHERE l.id = p_locale_id AND l.city_id = public.current_officer_city_id()) THEN
    RAISE EXCEPTION 'Locale is outside your city scope.';
  END IF;
  RETURN jsonb_build_object(
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'fullName', m.full_name,
      'joinedAt', m.joined_at, 'leftAt', m.left_at) ORDER BY m.full_name)
      FROM public.members m WHERE m.locale_id = p_locale_id
        AND m.joined_at < (v_start + interval '1 month')
        AND (m.left_at IS NULL OR m.left_at >= v_start)), '[]'::jsonb),
    'sessions', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'type', s.session_type,
      'date', s.session_date, 'allowed', s.allowed_statuses, 'opensAt', s.opens_at,
      'liveClosesAt', s.live_closes_at, 'entriesCloseAt', s.entries_close_at,
      'confirmViewing', s.confirm_viewing, 'dayNumber', s.day_number, 'eventName', s.event_name)
      ORDER BY s.session_date, s.opens_at) FROM public.sessions s
      WHERE date_trunc('month', date_trunc('week', s.session_date)::date + 5)::date = v_start), '[]'::jsonb),
    'logs', COALESCE((SELECT jsonb_agg(jsonb_build_object('memberId', al.member_id,
      'sessionId', al.session_id, 'status', al.status, 'source', al.source,
      'attendedVia', al.attended_via, 'confirmed', al.confirmed, 'updatedAt', al.updated_at))
      FROM public.attendance_logs al JOIN public.members m ON m.id = al.member_id AND m.locale_id = p_locale_id
      JOIN public.sessions s ON s.id = al.session_id
      WHERE date_trunc('month', date_trunc('week', s.session_date)::date + 5)::date = v_start), '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_table_cell_status(p_locale_id integer, p_member_id uuid,
  p_session_id uuid, p_status character varying, p_source character varying DEFAULT 'self',
  p_locale_code character varying DEFAULT NULL, p_pin character varying DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_auth record; v_sess record; v_existing record; v_member_locale integer;
  v_old varchar; v_log_id uuid; v_via varchar; v_confirmed boolean;
BEGIN
  IF public.is_officer() AND NOT public.is_district_officer()
     AND NOT EXISTS (SELECT 1 FROM public.locales l
       WHERE l.id = p_locale_id AND l.city_id = public.current_officer_city_id()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Locale is outside your city scope.');
  END IF;
  IF p_source NOT IN ('self', 'coordinator') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Invalid source.');
  END IF;
  IF p_source = 'coordinator' THEN
    SELECT * INTO v_auth FROM public._verify_coordinator(p_locale_code, p_pin);
    IF v_auth.err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', v_auth.err); END IF;
    IF v_auth.locale_id <> p_locale_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Code does not match this locale.');
    END IF;
  END IF;
  SELECT locale_id INTO v_member_locale FROM public.members WHERE id = p_member_id AND left_at IS NULL;
  IF v_member_locale IS NULL OR v_member_locale <> p_locale_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Member does not belong to this locale.');
  END IF;
  SELECT * INTO v_sess FROM public.sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Session not found.'); END IF;
  IF NOW() < v_sess.opens_at OR NOW() > v_sess.entries_close_at THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Entries are closed for this session. Ask an officer.');
  END IF;
  SELECT * INTO v_existing FROM public.attendance_logs
    WHERE member_id = p_member_id AND session_id = p_session_id;
  IF FOUND THEN
    v_old := v_existing.status;
    IF v_existing.source = 'officer' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'This entry was set by an officer.');
    END IF;
    IF p_source = 'self' AND v_existing.source = 'coordinator' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'This entry was set by your coordinator.');
    END IF;
    IF p_source = 'self' AND v_sess.session_type <> 'Practice' AND v_existing.confirmed
       AND v_existing.status IN ('S','P') AND p_status NOT IN ('S','P') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Confirmed duty cannot be downgraded without an officer.');
    END IF;
  END IF;
  v_via := CASE WHEN v_sess.live_closes_at IS NOT NULL AND NOW() > v_sess.live_closes_at THEN 'viewing' ELSE 'live' END;
  v_confirmed := NOT (p_source = 'self' AND v_sess.confirm_viewing AND v_via = 'viewing');
  INSERT INTO public.attendance_logs (member_id, session_id, status, source, attended_via, confirmed)
    VALUES (p_member_id, p_session_id, p_status, p_source, v_via, v_confirmed)
    ON CONFLICT (member_id, session_id) DO UPDATE SET status = EXCLUDED.status,
      source = EXCLUDED.source, attended_via = EXCLUDED.attended_via,
      confirmed = EXCLUDED.confirmed, updated_at = NOW() RETURNING id INTO v_log_id;
  INSERT INTO public.attendance_edits (log_id, old_status, new_status, reason)
    VALUES (v_log_id, v_old, p_status, 'Locale table update (' || p_source || ')');
  RETURN jsonb_build_object('ok', true, 'log_id', v_log_id, 'status', p_status, 'confirmed', v_confirmed);
END;
$$;

-- The legacy view is directly queryable through PostgREST. Route officer reads
-- through a scoped RPC so a city user cannot fetch the full district rollup.
REVOKE SELECT ON public.v_monthly_district_summary FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.officer_district_rollup(p_month text)
RETURNS SETOF public.v_monthly_district_summary
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT v.* FROM public.v_monthly_district_summary v
  WHERE v.month_year = p_month AND public.is_officer()
    AND (public.is_district_officer() OR EXISTS (
      SELECT 1 FROM public.locales l
      WHERE l.id = v.locale_id AND l.city_id = public.current_officer_city_id()))
  ORDER BY v.city, v.locale;
$$;
GRANT EXECUTE ON FUNCTION public.officer_district_rollup(text) TO authenticated;

-- SECURITY DEFINER functions bypass table RLS, so explicitly scope each payload.
CREATE OR REPLACE FUNCTION public.officer_load_month(p_month character varying)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_start date := (p_month || '-01')::date; v_city_id integer;
BEGIN
  IF NOT public.is_officer() THEN RAISE EXCEPTION 'Officers only.'; END IF;
  v_city_id := public.current_officer_city_id();
  RETURN jsonb_build_object(
    'locales', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'city', c.name,
      'name', l.name, 'code', l.access_code, 'coordinator', l.coordinator_name,
      'contact', l.coordinator_contact, 'active', l.is_active) ORDER BY c.id, l.id)
      FROM public.locales l JOIN public.cities c ON c.id = l.city_id
      WHERE v_city_id IS NULL OR l.city_id = v_city_id), '[]'::jsonb),
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'localeId', m.locale_id,
      'fullName', m.full_name, 'joinedAt', m.joined_at, 'leftAt', m.left_at) ORDER BY m.full_name)
      FROM public.members m JOIN public.locales l ON l.id = m.locale_id
      WHERE v_city_id IS NULL OR l.city_id = v_city_id), '[]'::jsonb),
    'sessions', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'type', s.session_type,
      'date', s.session_date, 'allowed', s.allowed_statuses, 'opensAt', s.opens_at,
      'liveClosesAt', s.live_closes_at, 'entriesCloseAt', s.entries_close_at,
      'confirmViewing', s.confirm_viewing, 'dayNumber', s.day_number, 'eventName', s.event_name)
      ORDER BY s.session_date, s.opens_at) FROM public.sessions s
      WHERE date_trunc('month', date_trunc('week', s.session_date)::date + 5)::date = v_start), '[]'::jsonb),
    'logs', COALESCE((SELECT jsonb_agg(jsonb_build_object('memberId', al.member_id,
      'sessionId', al.session_id, 'status', al.status, 'source', al.source,
      'attendedVia', al.attended_via, 'confirmed', al.confirmed, 'updatedAt', al.updated_at)
      ORDER BY al.updated_at) FROM public.attendance_logs al
      JOIN public.members m ON m.id = al.member_id JOIN public.locales l ON l.id = m.locale_id
      JOIN public.sessions s ON s.id = al.session_id
      WHERE date_trunc('month', date_trunc('week', s.session_date)::date + 5)::date = v_start
        AND (v_city_id IS NULL OR l.city_id = v_city_id)), '[]'::jsonb),
    'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'localeId', r.locale_id,
      'month', r.month_year, 'position', r.position, 'coordinatorName', r.coordinator_name,
      'tkConcerns', r.tk_concerns, 'general', r.general_concerns, 'actions', r.actions_taken,
      'other', COALESCE(r.other_suggestions, ''), 'reviewed', r.reviewed, 'submittedAt', r.submitted_at)
      ORDER BY r.locale_id) FROM public.coordinator_reports r JOIN public.locales l ON l.id = r.locale_id
      WHERE r.month_year = p_month AND (v_city_id IS NULL OR l.city_id = v_city_id)), '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.officer_member_profiles()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_city_id integer;
BEGIN
  IF NOT public.is_officer() THEN RAISE EXCEPTION 'Officers only.'; END IF;
  v_city_id := public.current_officer_city_id();
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'category', m.category,
    'onHold', m.on_hold, 'holdReason', COALESCE(m.hold_reason, '')))
    FROM public.members m JOIN public.locales l ON l.id = m.locale_id
    WHERE v_city_id IS NULL OR l.city_id = v_city_id), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_coordinator_pin(p_locale_id integer, p_pin character varying)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
BEGIN
  IF NOT public.is_officer() THEN RAISE EXCEPTION 'Officers only.'; END IF;
  IF p_pin !~ '^[0-9]{6,}$' THEN RAISE EXCEPTION 'PIN must be at least 6 digits.'; END IF;
  UPDATE public.locales SET coordinator_pin_hash = crypt(p_pin, gen_salt('bf')),
    pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = p_locale_id
    AND (public.is_district_officer() OR city_id = public.current_officer_city_id());
  IF NOT FOUND THEN RAISE EXCEPTION 'Locale is outside your city scope.'; END IF;
  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- City accounts are allowed to create/delete these district-wide SPBB days.
CREATE OR REPLACE FUNCTION public.create_spbb_event(p_event_name character varying,
  p_dates date[], p_live_start time without time zone DEFAULT '14:30:00',
  p_live_end time without time zone DEFAULT '15:30:00')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_name varchar := trim(COALESCE(p_event_name, ''));
  v_week date; v_tue_end timestamptz; v_logs integer; i integer; d date;
BEGIN
  IF NOT public.is_officer() THEN RAISE EXCEPTION 'Officers only.'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Event name is required.'; END IF;
  IF p_dates IS NULL OR array_length(p_dates, 1) IS NULL THEN RAISE EXCEPTION 'Add at least one day.'; END IF;
  IF array_length(p_dates, 1) > 3 THEN RAISE EXCEPTION 'An SPBB event has at most 3 days.'; END IF;
  IF p_live_end <= p_live_start THEN RAISE EXCEPTION 'The live roster must close after it opens.'; END IF;
  v_week := date_trunc('week', p_dates[1])::date;
  FOR i IN 1..array_length(p_dates, 1) LOOP
    IF date_trunc('week', p_dates[i])::date <> v_week THEN
      RAISE EXCEPTION 'All SPBB days must fall in the same week (Monday to Sunday).';
    END IF;
    IF i > 1 AND p_dates[i] <= p_dates[i - 1] THEN
      RAISE EXCEPTION 'List the days in order: D1 first, then D2, then D3.';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.sessions WHERE session_type = 'SPBB' AND event_name = v_name) THEN
    RAISE EXCEPTION 'An event named "%" already exists.', v_name;
  END IF;
  IF EXISTS (SELECT 1 FROM public.sessions WHERE event_name IS NOT NULL AND session_date BETWEEN v_week AND v_week + 6) THEN
    RAISE EXCEPTION 'That week already has an SPBB event.';
  END IF;
  SELECT count(*) INTO v_logs FROM public.attendance_logs al JOIN public.sessions s ON s.id = al.session_id
    WHERE s.event_name IS NULL AND s.session_date BETWEEN v_week AND v_week + 6;
  IF v_logs > 0 THEN
    RAISE EXCEPTION 'Attendance is already recorded on this week''s regular sessions (% entries). Create the SPBB event before the week starts.', v_logs;
  END IF;
  DELETE FROM public.sessions WHERE event_name IS NULL AND session_date BETWEEN v_week AND v_week + 6;
  v_tue_end := ((v_week + 9)::timestamp - interval '1 second') AT TIME ZONE 'Asia/Manila';
  INSERT INTO public.sessions (session_type, event_name, session_date, opens_at, entries_close_at,
    confirm_viewing, allowed_statuses, created_by)
    VALUES ('CPMWS', v_name, v_week + 2, ((v_week + 2) + time '04:30') AT TIME ZONE 'Asia/Manila',
      v_tue_end, FALSE, '{D,A,S,N}', auth.uid());
  FOR i IN 1..array_length(p_dates, 1) LOOP
    d := p_dates[i];
    INSERT INTO public.sessions (session_type, event_name, day_number, session_date, opens_at,
      entries_close_at, confirm_viewing, allowed_statuses, created_by)
      VALUES ('Practice', v_name, i, d, (d + time '04:30') AT TIME ZONE 'Asia/Manila',
      v_tue_end, FALSE, '{A,K,D,S,N,NP}', auth.uid());
    INSERT INTO public.sessions (session_type, event_name, day_number, session_date, opens_at,
      live_closes_at, entries_close_at, confirm_viewing, allowed_statuses, created_by)
      VALUES ('SPBB', v_name, i, d, (d + p_live_start) AT TIME ZONE 'Asia/Manila',
      (d + p_live_end) AT TIME ZONE 'Asia/Manila', v_tue_end, FALSE, '{D,A,S,P,N}', auth.uid());
  END LOOP;
  RETURN jsonb_build_object('ok', TRUE, 'days', array_length(p_dates, 1));
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_spbb_event(p_event_name character varying)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_officer() THEN RAISE EXCEPTION 'Officers only.'; END IF;
  IF EXISTS (SELECT 1 FROM public.attendance_logs al JOIN public.sessions s ON s.id = al.session_id
    WHERE s.event_name = p_event_name) THEN
    RAISE EXCEPTION 'Attendance is already recorded for this event, so it can''t be deleted.';
  END IF;
  DELETE FROM public.sessions WHERE event_name = p_event_name;
  PERFORM public.ensure_sessions();
  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- These RPCs are executable only by authenticated officers; table RLS protects
-- direct access and the city-aware filters above protect SECURITY DEFINER reads.
GRANT EXECUTE ON FUNCTION public.officer_load_month(character varying) TO authenticated;
GRANT EXECUTE ON FUNCTION public.officer_member_profiles() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_coordinator_pin(integer, character varying) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_spbb_event(character varying, date[], time without time zone, time without time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_spbb_event(character varying) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_active_locales() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_locale_duty_sheet(integer, character varying) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_table_cell_status(integer, uuid, uuid, character varying, character varying, character varying, character varying) TO anon, authenticated;

