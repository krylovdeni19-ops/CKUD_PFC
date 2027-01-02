-- Run locally with psql and redirect stdout to a private JSON file.
DO $$
DECLARE t text; v jsonb; result jsonb := '{}'::jsonb;
BEGIN
 FOREACH t IN ARRAY ARRAY['profiles','attendance_events','employee_schedules','employee_day_statuses','pfc_schedule_templates','pfc_employee_schedule_settings','pfc_schedule_entries','pfc_schedule_audit','pfc_geofence_settings','pfc_geofence_attempts'] LOOP
 IF to_regclass('public.'||t) IS NOT NULL THEN
 EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) FROM public.%I r',t) INTO v;
 result := result || jsonb_build_object(t,v);
 END IF;
 END LOOP;
 CREATE TEMP TABLE export_result AS SELECT result AS payload;
END $$;
SELECT payload FROM export_result;
