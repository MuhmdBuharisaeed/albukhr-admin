-- ALBUKHR Mainnet — Contributor Invitations page dependency repair
-- Corrects the existing email regex without changing the established
-- Super Admin + AAL2, 32-byte token, SHA-256 storage, audit, or expiry flow.

CREATE OR REPLACE FUNCTION albukhr_security.create_contributor_invitation(
 p_invited_email text,
 p_expires_in_hours integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','albukhr_security','public','auth','extensions'
AS $function$
DECLARE
 v_user_id uuid;
 v_invited_email text;
 v_expires_in_hours integer;
 v_raw_token text;
 v_token_hash text;
 v_invitation_id uuid;
 v_expires_at timestamptz;
BEGIN
 v_user_id:=auth.uid();
 IF v_user_id IS NULL THEN
  RETURN jsonb_build_object('success',false,'authorized',false,'message','Authenticated session required.');
 END IF;
 IF coalesce(auth.jwt()->>'aal','')<>'aal2' THEN
  RETURN jsonb_build_object('success',false,'authorized',false,'message','AAL2 MFA assurance is required.');
 END IF;
 IF NOT albukhr_security.is_super_admin(v_user_id) THEN
  RETURN jsonb_build_object('success',false,'authorized',false,'message','Super Admin authorization required.');
 END IF;

 v_invited_email:=nullif(lower(trim(coalesce(p_invited_email,''))),'');
 IF v_invited_email IS NOT NULL THEN
  IF length(v_invited_email)>254 OR v_invited_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$' THEN
   RAISE EXCEPTION 'Invalid invited email address.';
  END IF;
 END IF;

 v_expires_in_hours:=coalesce(p_expires_in_hours,0);
 IF v_expires_in_hours<1 THEN RAISE EXCEPTION 'Invitation expiration must be at least 1 hour.'; END IF;
 IF v_expires_in_hours>720 THEN RAISE EXCEPTION 'Invitation expiration cannot exceed 720 hours.'; END IF;

 v_expires_at:=now()+make_interval(hours=>v_expires_in_hours);
 v_raw_token:='albukhr_contributor_'||encode(gen_random_bytes(32),'hex');
 v_token_hash:=encode(digest(v_raw_token,'sha256'),'hex');

 INSERT INTO albukhr_security.contributor_invitations(
  token_hash,invited_email,created_by,expires_at,created_at,updated_at
 ) VALUES (
  v_token_hash,v_invited_email,v_user_id,v_expires_at,now(),now()
 ) RETURNING id INTO v_invitation_id;

 INSERT INTO albukhr_security.admin_audit_log(
  actor_user_id,action,target_user_id,target_table,target_id,success,details
 ) VALUES (
  v_user_id,'contributor_invitation_created',NULL,
  'albukhr_security.contributor_invitations',v_invitation_id::text,true,
  jsonb_build_object('invited_email',v_invited_email,'expires_at',v_expires_at,'network','mainnet','email_bound',v_invited_email IS NOT NULL)
 );

 RETURN jsonb_build_object(
  'success',true,'authorized',true,'invitation_id',v_invitation_id,
  'invited_email',v_invited_email,'expires_at',v_expires_at,
  'invitation_token',v_raw_token,
  'message','Contributor invitation created successfully. Copy and deliver the one-time link securely.'
 );
END;
$function$;

REVOKE ALL ON FUNCTION albukhr_security.create_contributor_invitation(text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION albukhr_security.create_contributor_invitation(text,integer) TO authenticated;
