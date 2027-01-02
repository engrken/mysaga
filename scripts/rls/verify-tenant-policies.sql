-- Behaviour check for tenant-school-policies.sql. Disposable local database only.
-- Seeds one synthetic row per protected table for two schools, then acts as a
-- restricted role (not owner, not superuser, NOBYPASSRLS).
\set ON_ERROR_STOP 1
BEGIN;
DO $$
DECLARE t text; c record; org text; cols text; vals text; v text;
BEGIN
  SET LOCAL session_replication_role = replica; -- skip parent rows for synthetic seeds
  FOR t IN SELECT tablename FROM pg_policies WHERE policyname = 'tenant_isolation' LOOP
    FOREACH org IN ARRAY ARRAY['rls-school-a','rls-school-b'] LOOP
      cols := '"schoolId"'; vals := quote_literal(org);
      FOR c IN SELECT column_name, data_type, udt_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = t AND column_name <> 'schoolId'
          AND is_nullable = 'NO' AND column_default IS NULL
      LOOP
        v := CASE
          WHEN c.data_type IN ('text','character varying') THEN quote_literal(org || '-' || c.column_name)
          WHEN c.data_type IN ('integer','bigint','numeric','double precision') THEN '1'
          WHEN c.data_type = 'boolean' THEN 'false'
          WHEN c.data_type LIKE 'timestamp%' OR c.data_type = 'date' THEN 'now()'
          WHEN c.data_type IN ('json','jsonb') THEN quote_literal('{}')
          WHEN c.data_type = 'ARRAY' THEN quote_literal('{}')
          WHEN c.data_type = 'USER-DEFINED' THEN quote_literal((SELECT e.enumlabel FROM pg_enum e
            JOIN pg_type y ON y.oid = e.enumtypid WHERE y.typname = c.udt_name ORDER BY e.enumsortorder LIMIT 1))
        END;
        cols := cols || ', ' || quote_ident(c.column_name); vals := vals || ', ' || v;
      END LOOP;
      EXECUTE format('INSERT INTO %I (%s) VALUES (%s)', t, cols, vals);
    END LOOP;
  END LOOP;
END $$;

CREATE ROLE saga_rls_probe NOSUPERUSER NOBYPASSRLS NOLOGIN;
GRANT USAGE ON SCHEMA public TO saga_rls_probe;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO saga_rls_probe;
SET LOCAL ROLE saga_rls_probe;

DO $$
DECLARE t text; n bigint; total int := 0;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies WHERE policyname = 'tenant_isolation' LOOP
    PERFORM set_config('app.current_school_id', '', true);
    EXECUTE format('SELECT count(*) FROM %I', t) INTO n;
    ASSERT n = 0, t || ': rows visible without context';

    PERFORM set_config('app.current_school_id', 'rls-school-a', true);
    EXECUTE format('SELECT count(*) FROM %I WHERE "schoolId" = %L', t, 'rls-school-a') INTO n;
    ASSERT n = 1, t || ': own row hidden';
    EXECUTE format('SELECT count(*) FROM %I WHERE "schoolId" = %L', t, 'rls-school-b') INTO n;
    ASSERT n = 0, t || ': other school visible';
    EXECUTE format('UPDATE %I SET "schoolId" = "schoolId" WHERE "schoolId" = %L', t, 'rls-school-b');
    GET DIAGNOSTICS n = ROW_COUNT; ASSERT n = 0, t || ': other school updatable';
    EXECUTE format('DELETE FROM %I WHERE "schoolId" = %L', t, 'rls-school-b');
    GET DIAGNOSTICS n = ROW_COUNT; ASSERT n = 0, t || ': other school deletable';
    BEGIN
      EXECUTE format('UPDATE %I SET "schoolId" = %L WHERE "schoolId" = %L', t, 'rls-school-b', 'rls-school-a');
      RAISE EXCEPTION '%: row moved to another school', t;
    EXCEPTION WHEN insufficient_privilege THEN NULL; -- the policy's WITH CHECK
    END;
    total := total + 1;
  END LOOP;
  ASSERT total = 20, 'expected 20 protected tables, found ' || total;
  RAISE NOTICE 'verified % tables', total;
END $$;
ROLLBACK;
