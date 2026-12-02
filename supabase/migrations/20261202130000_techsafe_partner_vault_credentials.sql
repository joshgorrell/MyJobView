ALTER TABLE techsafe_source.sandbox_receiver_credentials DROP CONSTRAINT sandbox_receiver_credentials_environment_check, ADD CONSTRAINT sandbox_receiver_credentials_environment_check CHECK(environment IN ('sandbox','production'));
CREATE OR REPLACE FUNCTION techsafe_source.guard_sandbox_receiver_credential()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c techsafe_source.integration_connections%ROWTYPE;secret_name text;
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM techsafe_source.integration_connections WHERE connection_id=OLD.connection_id) THEN
   RAISE EXCEPTION 'Revoke managed credentials; do not remove their authority record' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.connection_id IS DISTINCT FROM OLD.connection_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
  OR NEW.generation IS DISTINCT FROM OLD.generation OR NEW.vault_secret_id IS DISTINCT FROM OLD.vault_secret_id OR NEW.environment IS DISTINCT FROM OLD.environment) THEN
  RAISE EXCEPTION 'Sandbox credential scope is immutable' USING ERRCODE='23514';
 END IF;
 SELECT * INTO c FROM techsafe_source.integration_connections WHERE connection_id=NEW.connection_id FOR UPDATE;
 IF NOT FOUND OR c.organization_id IS DISTINCT FROM NEW.organization_id
   OR (NEW.status<>'revoked' AND (c.connection_generation IS DISTINCT FROM NEW.generation OR c.dispatch_environment IS DISTINCT FROM NEW.environment)) THEN
  RAISE EXCEPTION 'Sandbox credential connection scope invalid' USING ERRCODE='23514';
 END IF;
 SELECT name INTO secret_name FROM vault.secrets WHERE id=NEW.vault_secret_id;
 IF secret_name IS DISTINCT FROM 'techsafe_receiver_'||NEW.connection_id::text||'_g'||NEW.generation::text THEN
  RAISE EXCEPTION 'Sandbox Vault secret ownership invalid' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

CREATE FUNCTION techsafe_source.stage_partner_receiver_credential(p_connection uuid,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE conn techsafe_source.integration_connections%ROWTYPE;
 binding techsafe_source.sandbox_receiver_credentials%ROWTYPE;secret_id uuid;fingerprint text;
BEGIN
 SELECT * INTO conn FROM techsafe_source.integration_connections WHERE connection_id=p_connection FOR UPDATE;
 IF NOT FOUND OR conn.dispatch_environment IS DISTINCT FROM p_environment OR p_environment IS NULL OR p_environment NOT IN ('sandbox','production') THEN
  RAISE EXCEPTION 'Explicit environment-bound connection required' USING ERRCODE='23514';
 END IF;
 SELECT * INTO binding FROM techsafe_source.sandbox_receiver_credentials
  WHERE connection_id=p_connection AND generation=conn.connection_generation FOR UPDATE;
 IF FOUND THEN
  IF binding.status='revoked' OR binding.environment IS DISTINCT FROM p_environment THEN RAISE EXCEPTION 'Revoked credential requires generation rotation' USING ERRCODE='23514'; END IF;
 ELSE
  secret_id:=vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),
   'techsafe_receiver_'||p_connection::text||'_g'||conn.connection_generation::text,'Private Techsafe sandbox receiver credential');
  INSERT INTO techsafe_source.sandbox_receiver_credentials(connection_id,organization_id,generation,vault_secret_id,environment)
   VALUES(p_connection,conn.organization_id,conn.connection_generation,secret_id,p_environment) RETURNING * INTO binding;
 END IF;
 SELECT encode(sha256(convert_to(v.decrypted_secret,'UTF8')),'hex') INTO fingerprint FROM vault.decrypted_secrets v
  WHERE v.id=binding.vault_secret_id AND v.name='techsafe_receiver_'||p_connection::text||'_g'||conn.connection_generation::text
   AND v.decrypted_secret ~ '^[a-f0-9]{64}$';
 IF fingerprint IS NULL THEN RAISE EXCEPTION 'Sandbox Vault credential invalid' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('connectionId',p_connection,'organizationId',conn.organization_id,
  'generation',conn.connection_generation,'environment',p_environment,'tokenSha256',fingerprint);
END;
$$;
REVOKE ALL ON FUNCTION techsafe_source.stage_partner_receiver_credential(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
