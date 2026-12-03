-- ALBUKHR Mainnet Contributor Application / Invitation security update
-- Project: ribpntyqdleytsyktdfb
-- Applied: 2026-12-03
-- IMPORTANT: This SQL records the production changes already applied.
-- Do not replay casually. It replaces existing SECURITY DEFINER functions
-- and revokes the legacy direct invitation RPC execution grants.

BEGIN;

CREATE OR REPLACE FUNCTION albukhr_security.gateway_submit_contributor_application(
 p_pi_uid text,
 p_full_name text,
 p_contact_email text,
 p_country text,
 p_occupation text,
 p_primary_expertise text,
 p_experience_summary text,
 p_contribution_areas jsonb,
 p_contribution_statement text,
 p_privacy_version text,
 p_privacy_consent boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','albukhr_security','public','extensions'
AS $function$
DECLARE
 v_pi_uid text := nullif(trim(coalesce(p_pi_uid,'')),'');
 v_user public.users%rowtype;
 v_app albukhr_security.contributor_applications%rowtype;
 v_areas_count integer;
BEGIN
 IF coalesce(auth.role(),'') <> 'service_role' THEN
  RETURN jsonb_build_object('success',false,'message','Server authorization required.');
 END IF;
 IF v_pi_uid IS NULL OR length(v_pi_uid)>200 THEN
  RETURN jsonb_build_object('success',false,'message','Verified Pi identity is required.');
 END IF;
 SELECT * INTO v_user FROM public.users u
 WHERE u.pi_uid=v_pi_uid AND lower(trim(u.network))='mainnet' LIMIT 1;
 IF NOT FOUND THEN
  RETURN jsonb_build_object('success',false,'message','Sign in to ALBUKHR Mainnet before submitting an application.');
 END IF;
 IF coalesce(p_privacy_consent,false) IS NOT TRUE
    OR nullif(trim(coalesce(p_privacy_version,'')),'') IS NULL
    OR length(trim(p_privacy_version))>64 THEN
  RETURN jsonb_build_object('success',false,'message','Current application privacy consent is required.');
 END IF;
 IF nullif(trim(coalesce(p_contact_email,'')),'') IS NULL
    OR length(trim(p_contact_email))>254
    OR nullif(trim(coalesce(p_contact_email,'')),'') !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$' THEN
  RETURN jsonb_build_object('success',false,'message','A valid contact email address is required.');
 END IF;
 IF jsonb_typeof(p_contribution_areas) IS DISTINCT FROM 'array' THEN
  RETURN jsonb_build_object('success',false,'message','Contribution areas must be an array.');
 END IF;
 v_areas_count := jsonb_array_length(p_contribution_areas);
 IF v_areas_count<1 OR v_areas_count>5 THEN
  RETURN jsonb_build_object('success',false,'message','Select between 1 and 5 contribution areas.');
 END IF;
 IF EXISTS (
  SELECT 1 FROM jsonb_array_elements(p_contribution_areas) e
  WHERE jsonb_typeof(e) IS DISTINCT FROM 'string'
     OR e #>> '{}' NOT IN ('technology','security','business','research','design','finance','operations','community','agriculture','legal')
 ) THEN
  RETURN jsonb_build_object('success',false,'message','One or more contribution areas are invalid.');
 END IF;
 IF length(trim(coalesce(p_full_name,''))) NOT BETWEEN 2 AND 120
 OR length(trim(coalesce(p_country,''))) NOT BETWEEN 2 AND 100
 OR length(trim(coalesce(p_occupation,''))) NOT BETWEEN 2 AND 120
 OR length(trim(coalesce(p_primary_expertise,''))) NOT BETWEEN 2 AND 120
 OR length(trim(coalesce(p_experience_summary,''))) NOT BETWEEN 50 AND 2000
 OR length(trim(coalesce(p_contribution_statement,''))) NOT BETWEEN 50 AND 2000 THEN
  RETURN jsonb_build_object('success',false,'message','One or more application fields have invalid lengths.');
 END IF;
 IF EXISTS (
  SELECT 1 FROM albukhr_security.contributors c
  WHERE c.albukhr_user_id=v_user.id AND lower(trim(c.status::text))='active'
 ) THEN
  RETURN jsonb_build_object('success',false,'message','This Mainnet identity already has an active Contributor account.');
 END IF;
 INSERT INTO albukhr_security.contributor_applications (
  applicant_albukhr_user_id,applicant_pi_uid,applicant_pi_username_snapshot,full_name,contact_email,country,occupation,primary_expertise,
  experience_summary,contribution_areas,contribution_statement,privacy_version,privacy_consent,privacy_consent_at,status,applicant_status_message,created_at,updated_at
 ) VALUES (
  v_user.id,v_user.pi_uid,v_user.username,trim(p_full_name),lower(trim(p_contact_email)),trim(p_country),trim(p_occupation),trim(p_primary_expertise),
  trim(p_experience_summary),p_contribution_areas,trim(p_contribution_statement),trim(p_privacy_version),true,now(),'submitted',
  'Your application has been received and is awaiting review.',now(),now()
 ) RETURNING * INTO v_app;
 INSERT INTO albukhr_security.contributor_application_events (
  application_id,actor_type,actor_pi_uid,event_type,previous_status,new_status,details
 ) VALUES (
  v_app.id,'applicant',v_pi_uid,'application_submitted',NULL,'submitted',
  jsonb_build_object('network','mainnet','privacy_version',v_app.privacy_version,'email_verified',false)
 );
 RETURN jsonb_build_object(
  'success',true,'network','mainnet',
  'application',jsonb_build_object(
   'application_id',v_app.id,'application_ref',v_app.application_ref,
   'status',v_app.status,'applicant_status_message',v_app.applicant_status_message,
   'submitted_at',v_app.created_at
  )
 );
EXCEPTION WHEN unique_violation THEN
 RETURN jsonb_build_object('success',false,'code','duplicate_application','message','An active Contributor application already exists for this Pi identity.');
END;
$function$;

CREATE OR REPLACE FUNCTION albukhr_security.list_contributor_applications()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog','albukhr_security','public','auth'
AS $function$
DECLARE
 v_actor uuid := auth.uid();
 v_records jsonb;
BEGIN
 IF v_actor IS NULL OR coalesce(auth.jwt()->>'aal','')<>'aal2'
    OR NOT albukhr_security.is_super_admin(v_actor) THEN
  RAISE EXCEPTION 'Active Mainnet Super Admin with AAL2 is required.';
 END IF;
 SELECT coalesce(
  jsonb_agg(jsonb_build_object(
   'id',a.id,
   'application_ref',a.application_ref,
   'network',a.network,
   'applicant_pi_uid',a.applicant_pi_uid,
   'pi_username',a.applicant_pi_username_snapshot,
   'full_name',a.full_name,
   'contact_email',a.contact_email,
   'email_verified',a.email_verified_at IS NOT NULL,
   'country',a.country,
   'occupation',a.occupation,
   'primary_expertise',a.primary_expertise,
   'experience_summary',a.experience_summary,
   'contribution_areas',a.contribution_areas,
   'contribution_statement',a.contribution_statement,
   'privacy_version',a.privacy_version,
   'status',a.status,
   'applicant_status_message',a.applicant_status_message,
   'admin_notes',a.admin_notes,
   'reviewed_by',a.reviewed_by,
   'reviewed_at',a.reviewed_at,
   'created_at',a.created_at,
   'updated_at',a.updated_at,
   'has_active_invitation',EXISTS(
    SELECT 1 FROM albukhr_security.contributor_invitations i
    WHERE i.application_id=a.id AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
   ),
   'active_invitation_id',(
    SELECT i.id FROM albukhr_security.contributor_invitations i
    WHERE i.application_id=a.id AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
    ORDER BY i.created_at DESC LIMIT 1
   )
  ) ORDER BY a.created_at DESC),
  '[]'::jsonb
 ) INTO v_records
 FROM albukhr_security.contributor_applications a
 WHERE a.network='mainnet';
 RETURN jsonb_build_object('success',true,'authorized',true,'network','mainnet','records',v_records);
END;
$function$;

CREATE OR REPLACE FUNCTION albukhr_security.gateway_assert_contributor_invitation_identity(
 p_pi_uid text,
 p_invitation_token text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog','albukhr_security','public','extensions'
AS $function$
DECLARE
 v_pi_uid text:=nullif(trim(coalesce(p_pi_uid,'')),'');
 v_token text:=nullif(trim(coalesce(p_invitation_token,'')),'');
 v_invitation albukhr_security.contributor_invitations%rowtype;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN
  RETURN jsonb_build_object('success',false,'authorized',false,'message','Server authorization required.');
 END IF;
 IF v_pi_uid IS NULL OR v_token IS NULL OR v_token !~ '^albukhr_contributor_[0-9a-f]{64}$' THEN
  RETURN jsonb_build_object('success',false,'authorized',true,'message','Verified Pi identity and valid invitation token are required.');
 END IF;
 SELECT * INTO v_invitation
 FROM albukhr_security.contributor_invitations
 WHERE token_hash=encode(digest(v_token,'sha256'),'hex')
 LIMIT 1;
 IF NOT FOUND OR v_invitation.revoked_at IS NOT NULL
    OR v_invitation.used_at IS NOT NULL OR v_invitation.expires_at<=now() THEN
  RETURN jsonb_build_object('success',false,'authorized',true,'message','Contributor invitation is invalid or unavailable.');
 END IF;
 IF v_invitation.application_id IS NULL OR v_invitation.invited_pi_uid IS NULL THEN
  RETURN jsonb_build_object('success',false,'authorized',true,'message','This invitation is not linked to an approved Mainnet Contributor application.');
 END IF;
 IF v_invitation.invited_pi_uid<>v_pi_uid THEN
  RETURN jsonb_build_object('success',false,'authorized',true,'message','This invitation is bound to a different verified Pi identity.');
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM albukhr_security.contributor_applications a
  WHERE a.id=v_invitation.application_id
    AND a.applicant_pi_uid=v_pi_uid
    AND a.network='mainnet'
    AND a.status IN ('invite_issued','onboarded')
 ) THEN
  RETURN jsonb_build_object('success',false,'authorized',true,'message','Contributor application identity binding could not be verified.');
 END IF;
 RETURN jsonb_build_object('success',true,'authorized',true,'network','mainnet');
END;
$function$;

-- Disable all legacy unbound/direct entry points. The current onboarding UI
-- uses the API gateway; the API uses the following service_role-only RPCs.
REVOKE EXECUTE ON FUNCTION albukhr_security.create_contributor_invitation(text,integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION albukhr_security.accept_contributor_invitation(text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION albukhr_security.validate_contributor_invitation(text) FROM authenticated;

-- Permission assertions used in the applied transaction.
DO $verify$
BEGIN
 IF NOT has_function_privilege('service_role','albukhr_security.gateway_submit_contributor_application(text,text,text,text,text,text,text,jsonb,text,text,boolean)','EXECUTE') THEN
  RAISE EXCEPTION 'Trusted application submission gateway permission missing.';
 END IF;
 IF NOT has_function_privilege('service_role','albukhr_security.gateway_assert_contributor_invitation_identity(text,text)','EXECUTE') THEN
  RAISE EXCEPTION 'Trusted invitation identity gateway permission missing.';
 END IF;
 IF NOT has_function_privilege('authenticated','albukhr_security.create_contributor_invitation_for_application(uuid,integer)','EXECUTE') THEN
  RAISE EXCEPTION 'Application-bound invitation RPC permission missing.';
 END IF;
 IF has_function_privilege('authenticated','albukhr_security.create_contributor_invitation(text,integer)','EXECUTE')
 OR has_function_privilege('authenticated','albukhr_security.accept_contributor_invitation(text)','EXECUTE')
 OR has_function_privilege('authenticated','albukhr_security.validate_contributor_invitation(text)','EXECUTE') THEN
  RAISE EXCEPTION 'A legacy invitation RPC remains executable.';
 END IF;
END;
$verify$;

COMMIT;

-- Post-change non-mutating checks:
SELECT
 ('name@example.com' ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$') AS valid_email_accepted,
 NOT ('name@exampleXcom' ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$') AS malformed_email_rejected,
 position('[.]' IN pg_get_functiondef('albukhr_security.gateway_submit_contributor_application(text,text,text,text,text,text,text,jsonb,text,text,boolean)'::regprocedure))>0 AS email_pattern_in_function,
 position('WHERE a.network=''mainnet''' IN pg_get_functiondef('albukhr_security.list_contributor_applications()'::regprocedure))>0 AS queue_is_mainnet_only;
