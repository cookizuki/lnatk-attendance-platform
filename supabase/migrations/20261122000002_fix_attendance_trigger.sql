CREATE OR REPLACE FUNCTION public.trg_validate_attendance_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_allowed TEXT[];
BEGIN
  SELECT allowed_statuses INTO v_allowed
  FROM sessions
  WHERE id = NEW.session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session % was not found. Reload the sheet and try again.', NEW.session_id;
  END IF;

  IF NOT (NEW.status = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'Invalid status "%" for session %. Allowed: %', NEW.status, NEW.session_id, v_allowed;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;
