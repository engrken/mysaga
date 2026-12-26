export const POSTURE_SQL = Object.freeze({
  identity: `
    SELECT
      current_database() AS database_name,
      current_user AS runtime_role,
      session_user AS login_role,
      current_schema() AS active_schema,
      current_setting('transaction_read_only') AS transaction_read_only
  `,
  runtimeRole: `
    SELECT
      rolname,
      rolsuper AS is_superuser,
      rolbypassrls AS bypasses_rls,
      rolcreaterole AS can_create_roles,
      rolcreatedb AS can_create_databases,
      rolinherit AS inherits_roles,
      rolcanlogin AS can_login,
      rolreplication AS can_replicate,
      rolconnlimit AS connection_limit
    FROM pg_roles
    WHERE rolname = current_user
  `,
  memberships: `
    SELECT
      granted.rolname AS granted_role,
      member.rolname AS member_role,
      membership.admin_option
    FROM pg_auth_members AS membership
    JOIN pg_roles AS granted ON granted.oid = membership.roleid
    JOIN pg_roles AS member ON member.oid = membership.member
    WHERE member.rolname = current_user
    ORDER BY granted.rolname
  `,
  tables: `
    SELECT
      namespace.nspname AS schema_name,
      relation.relname AS table_name,
      pg_get_userbyid(relation.relowner) AS owner_role,
      relation.relkind AS relation_kind,
      relation.relrowsecurity AS rls_enabled,
      relation.relforcerowsecurity AS rls_forced,
      EXISTS (
        SELECT 1 FROM pg_attribute AS attribute
        WHERE attribute.attrelid = relation.oid
          AND attribute.attname = 'schoolId'
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
      ) AS has_school_id,
      EXISTS (
        SELECT 1 FROM pg_attribute AS attribute
        WHERE attribute.attrelid = relation.oid
          AND attribute.attname = 'organizationId'
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
      ) AS has_organization_id,
      (
        SELECT count(*)::int
        FROM pg_policies AS policy
        WHERE policy.schemaname = namespace.nspname
          AND policy.tablename = relation.relname
      ) AS policy_count,
      has_table_privilege(current_user, relation.oid, 'SELECT') AS can_select,
      has_table_privilege(current_user, relation.oid, 'INSERT') AS can_insert,
      has_table_privilege(current_user, relation.oid, 'UPDATE') AS can_update,
      has_table_privilege(current_user, relation.oid, 'DELETE') AS can_delete,
      has_table_privilege(current_user, relation.oid, 'TRUNCATE') AS can_truncate,
      has_table_privilege(current_user, relation.oid, 'REFERENCES') AS can_reference,
      has_table_privilege(current_user, relation.oid, 'TRIGGER') AS can_trigger
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relkind IN ('r', 'p')
    ORDER BY namespace.nspname, relation.relname
  `,
  policies: `
    SELECT
      schemaname AS schema_name,
      tablename AS table_name,
      policyname AS policy_name,
      permissive,
      roles,
      cmd AS command,
      qual AS using_expression,
      with_check AS check_expression
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname
  `,
  grants: `
    SELECT
      grantee,
      table_schema AS schema_name,
      table_name,
      privilege_type,
      is_grantable
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND grantee IN (current_user, 'PUBLIC')
    ORDER BY table_name, grantee, privilege_type
  `,
  sequences: `
    SELECT
      schemaname AS schema_name,
      sequencename AS sequence_name,
      sequenceowner AS owner_role,
      has_sequence_privilege(
        current_user,
        format('%I.%I', schemaname, sequencename),
        'USAGE'
      ) AS can_use,
      has_sequence_privilege(
        current_user,
        format('%I.%I', schemaname, sequencename),
        'SELECT'
      ) AS can_select,
      has_sequence_privilege(
        current_user,
        format('%I.%I', schemaname, sequencename),
        'UPDATE'
      ) AS can_update
    FROM pg_sequences
    WHERE schemaname = 'public'
    ORDER BY sequencename
  `
});

export function summarizeTenantPosture({ tables = [], policies = [], memberships = [], grants = [], sequences = [] }) {
  const directTenantKeyTables = tables.filter(table =>
    table.has_school_id === true || table.has_organization_id === true
  );
  const rlsEnabledTables = tables.filter(table => table.rls_enabled === true);
  const rlsForcedTables = tables.filter(table => table.rls_forced === true);
  const missingPolicies = directTenantKeyTables.filter(table => Number(table.policy_count ?? 0) === 0);
  const missingRls = directTenantKeyTables.filter(table => table.rls_enabled !== true);

  return {
    publicTableCount: tables.length,
    directTenantKeyTableCount: directTenantKeyTables.length,
    rlsEnabledTableCount: rlsEnabledTables.length,
    rlsForcedTableCount: rlsForcedTables.length,
    directTenantKeyTablesMissingRls: missingRls.map(table => table.table_name),
    directTenantKeyTablesMissingPolicies: missingPolicies.map(table => table.table_name),
    policyCount: policies.length,
    directRoleMembershipCount: memberships.length,
    visibleTableGrantCount: grants.length,
    publicSequenceCount: sequences.length
  };
}

export async function collectTenantPosture(transaction) {
  const query = async name => transaction.$queryRawUnsafe(POSTURE_SQL[name]);
  const identityRows = await query('identity');
  const identity = identityRows[0] ?? null;

  if (!identity || identity.transaction_read_only !== 'on') {
    throw new Error('Tenant posture audit requires an active read-only PostgreSQL transaction.');
  }

  const runtimeRoleRows = await query('runtimeRole');
  const memberships = await query('memberships');
  const tables = await query('tables');
  const policies = await query('policies');
  const grants = await query('grants');
  const sequences = await query('sequences');

  const report = { identity, runtimeRole: runtimeRoleRows[0] ?? null, memberships, tables, policies, grants, sequences };
  report.summary = summarizeTenantPosture(report);
  return report;
}
