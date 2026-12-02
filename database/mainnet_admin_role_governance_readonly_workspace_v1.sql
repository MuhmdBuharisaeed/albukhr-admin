-- ALBUKHR MAINNET ONLY
-- Migration: mainnet_admin_role_governance_readonly_workspace_v1
-- This migration has already been applied to the connected Mainnet project.
-- Do not re-apply it to the same database.

CREATE OR REPLACE FUNCTION albukhr_security.get_admin_role_governance_workspace_v1()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid;
  v_admins jsonb;
  v_catalogue jsonb;
  v_financial_assignments jsonb;
  v_appointment_events jsonb;
BEGIN
  v_actor := albukhr_security.assert_financial_control_super_admin();

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'user_id', au.user_id,
        'email_snapshot', au.email_snapshot,
        'status', au.status::text,
        'mfa_required', au.mfa_required,
        'created_at', au.created_at,
        'updated_at', au.updated_at,
        'roles', COALESCE((
          SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'role', ara.role::text,
              'active', ara.active,
              'granted_at', ara.granted_at,
              'revoked_at', ara.revoked_at,
              'granted_by', ara.granted_by
            ) ORDER BY ara.granted_at
          )
          FROM albukhr_security.admin_role_assignments ara
          WHERE ara.user_id = au.user_id
        ), '[]'::jsonb),
        'core_bindings', COALESCE((
          SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'core_slot', cab.core_slot,
              'core_project_id', cab.core_project_id,
              'active', cab.active,
              'revoked_at', cab.revoked_at,
              'granted_at', cab.granted_at
            ) ORDER BY cab.core_slot
          )
          FROM albukhr_security.core_admin_bindings cab
          WHERE cab.user_id = au.user_id
        ), '[]'::jsonb),
        'scoped_bindings', COALESCE((
          SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'role', sab.role::text,
              'project_id', sab.project_id,
              'active', sab.active,
              'revoked_at', sab.revoked_at,
              'granted_at', sab.granted_at
            ) ORDER BY sab.granted_at
          )
          FROM albukhr_security.scoped_admin_bindings sab
          WHERE sab.user_id = au.user_id
        ), '[]'::jsonb)
      ) ORDER BY au.created_at, au.user_id
    ),
    '[]'::jsonb
  )
  INTO v_admins
  FROM albukhr_security.admin_users au;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) ORDER BY c.role_code),
    '[]'::jsonb
  )
  INTO v_catalogue
  FROM albukhr_security.admin_invitation_role_catalogue c
  WHERE c.is_current = true;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'grant_id', g.id,
        'role_code', g.role_code,
        'target_user_id', g.target_user_id,
        'scope_type', g.scope_type,
        'project_id', g.project_id,
        'requested_by', g.requested_by,
        'approved_by', g.approved_by,
        'authorization_mode', g.authorization_mode,
        'granted_at', g.granted_at,
        'active', (r.id IS NULL),
        'revocation_id', r.id,
        'revoked_at', r.revoked_at
      ) ORDER BY g.granted_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_financial_assignments
  FROM albukhr_security.financial_control_role_grants g
  LEFT JOIN albukhr_security.financial_control_role_revocations r
    ON r.grant_id = g.id
  WHERE g.network = 'mainnet';

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', e.id,
        'event_type', e.event_type,
        'actor_user_id', e.actor_user_id,
        'target_user_id', e.target_user_id,
        'role_code', e.role_code,
        'scope_type', e.scope_type,
        'invitation_id', e.invitation_id,
        'role_assignment_id', e.role_assignment_id,
        'reason', e.reason,
        'details', e.details,
        'occurred_at', e.occurred_at
      ) ORDER BY e.occurred_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_appointment_events
  FROM (
    SELECT *
    FROM albukhr_security.admin_appointment_events
    WHERE network = 'mainnet'
    ORDER BY occurred_at DESC
    LIMIT 100
  ) e;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'network', 'mainnet',
    'actor_user_id', v_actor,
    'generated_at', pg_catalog.now(),
    'admins', v_admins,
    'invitation_catalogue', v_catalogue,
    'financial_assignments', v_financial_assignments,
    'appointment_events', v_appointment_events
  );
END;
$function$;

REVOKE ALL ON FUNCTION albukhr_security.get_admin_role_governance_workspace_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION albukhr_security.get_admin_role_governance_workspace_v1() TO authenticated;
COMMENT ON FUNCTION albukhr_security.get_admin_role_governance_workspace_v1()
IS 'Read-only Mainnet Admin role governance workspace. Requires active Super Admin and AAL2 through assert_financial_control_super_admin; exposes only Admin roster, role/scope bindings, current invitation catalogue, financial-control assignments and append-only appointment events.';
