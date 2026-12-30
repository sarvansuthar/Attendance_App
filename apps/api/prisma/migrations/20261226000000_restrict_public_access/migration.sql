-- The public schema is exposed by Supabase's data API. All access to these
-- tables must go through the trusted attendance backend, not its anon roles.
DO $$
DECLARE
  target_schema text := current_schema();
  table_name text;
  role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'Student', 'RegistrationChallenge', 'DeviceSession', 'Admin', 'AuditLog',
    'Course', 'AttendanceSession', 'SessionAttendance', 'MasterAttendance',
    'QrToken', '_prisma_migrations'
  ] LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', target_schema, table_name);
    EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC', target_schema, table_name);
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I', target_schema, table_name, role_name);
      END IF;
    END LOOP;
  END LOOP;
END $$;
