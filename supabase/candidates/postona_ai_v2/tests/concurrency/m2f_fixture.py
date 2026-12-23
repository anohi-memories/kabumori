"""Synthetic actors for W-G4 with G4's real verdict and RLS constraints.

OAuth exchange and refresh transport are never exercised. The fixture models
their persisted, coherent state using the pinned G4 lineage and Vault schema.
"""
import hashlib
import json
import uuid

from acl import lit


def seed_identity(owner, user, session):
    brand = 'u_' + hashlib.md5(user.encode()).hexdigest()[:24]
    x = 'sa_' + hashlib.md5((brand + ':x').encode()).hexdigest()[:24]
    threads = 'th_' + user.replace('-', '')
    owner.query(f"SELECT public.fixture_login({lit(user)}::uuid);"
                f"INSERT INTO auth.sessions(id,user_id) VALUES ({lit(session)}::uuid,{lit(user)}::uuid);")
    return brand, x, threads


def token(account, stage='old'):
    return hashlib.sha256(('synthetic-m2f-'+account+'-'+stage).encode()).hexdigest()


def secret_reference(account, purpose):
    return str(uuid.uuid5(uuid.NAMESPACE_URL,'synthetic-m2f-'+account+'-'+purpose))


def seed_providers(owner, user, session, brand, x, threads):
    # The real service-start RPC initializes the personal workspace.
    owner.query(f"""
SET request.jwt.claims={lit(json.dumps({'sub':user,'role':'authenticated','session_id':session,'is_anonymous':False}))};
SELECT private.social_mobile_ensure_personal_workspace({lit(user)}::uuid);
INSERT INTO vault.secrets(id,name,secret) VALUES
 ({lit(secret_reference(x,'access'))}::uuid,{lit(x+'_access_token')},{lit(token(x))}),
 ({lit(secret_reference(x,'refresh'))}::uuid,{lit(x+'_refresh_token')},{lit(token(x,'refresh'))}),
 ({lit(secret_reference(threads,'access'))}::uuid,{lit(threads+'_access_token')},{lit(token(threads))});
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,publish_enabled,connection_status,verified_at,
 vault_access_token_secret_id,vault_refresh_token_secret_id)
VALUES ({lit(x)},{lit(brand)},'x',{lit(str(uuid.uuid4().int)[:20])},true,'identity_verified',now(),
 (SELECT id FROM vault.secrets WHERE name={lit(x+'_access_token')}),
 (SELECT id FROM vault.secrets WHERE name={lit(x+'_refresh_token')}))
ON CONFLICT(id) DO UPDATE SET platform_user_id=excluded.platform_user_id,connection_status='identity_verified',
 publish_enabled=true,verified_at=excluded.verified_at,last_connection_error_code=NULL,
 vault_access_token_secret_id=excluded.vault_access_token_secret_id,
 vault_refresh_token_secret_id=excluded.vault_refresh_token_secret_id;
INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
 VALUES({lit(x)},{lit(brand)},{lit(hashlib.sha256((x+'-state').encode()).hexdigest())},{lit(user)}::uuid,now());
INSERT INTO postona_g4_x_oauth.connections(social_account_id,connection_epoch) VALUES({lit(x)},2);
INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch)
 SELECT s.id,{lit(user)}::uuid,{lit(brand)},{lit(x)},c.lifecycle_version,1
 FROM public.social_account_oauth_states s,public.common_accounts c
 WHERE s.social_account_id={lit(x)} AND s.state_hash={lit(hashlib.sha256((x+'-state').encode()).hexdigest())}
 AND c.user_id={lit(user)}::uuid;
INSERT INTO public.x_account_refresh_state_v2(social_account_id,generation,access_expires_at)
 VALUES({lit(x)},7,now()+interval '1 hour')
 ON CONFLICT(social_account_id) DO UPDATE SET generation=7,access_expires_at=excluded.access_expires_at;
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,publish_enabled,connection_status,verified_at,vault_access_token_secret_id)
 VALUES({lit(threads)},{lit(brand)},'threads',{lit(str(uuid.uuid4().int)[:20])},false,'identity_verified',now(),
 (SELECT id FROM vault.secrets WHERE name={lit(threads+'_access_token')}));
INSERT INTO postona_threads_binding.bindings(social_account_id,brand_id,threads_user_id,bound_by,oauth_state_id,connect_proof,lifecycle_version)
 SELECT a.id,a.brand_id,a.platform_user_id,{lit(user)}::uuid,gen_random_uuid(),gen_random_uuid(),c.lifecycle_version
 FROM public.social_accounts a,public.common_accounts c WHERE a.id={lit(threads)} AND c.user_id={lit(user)}::uuid;
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by)
 SELECT id,vault_access_token_secret_id,now()+interval '1 day',{lit(user)}::uuid FROM public.social_accounts WHERE id={lit(threads)};
""")
    return json.loads(owner.query(f"""SELECT jsonb_build_object(
      'x',postona_x_resv.x_credential_generation({lit(x)}),
      'threads',postona_threads_resv.threads_credential_generation({lit(threads)}),
      'x_verified',postona_x_resv.g4_x_account_verified({lit(user)}::uuid,{lit(x)}),
      'threads_verified',postona_threads_resv.g4_threads_account_verified({lit(user)}::uuid,{lit(threads)}));"""))


def reconnect_sql(user, brand, x):
    """Model the committed G4 reconnect writer, including valid new lineage.

    The actual RPC exchange needs a provider transport. The same account row
    is locked first and the new epoch, consumed state and token are atomic.
    """
    state=hashlib.sha256((x+'-reconnect').encode()).hexdigest()
    return f"""
SELECT id IS NOT NULL FROM public.social_accounts WHERE id={lit(x)} FOR UPDATE;
UPDATE vault.secrets SET secret={lit(token(x,'new'))} WHERE name={lit(x+'_access_token')};
UPDATE public.social_accounts SET verified_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE id={lit(x)};
INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
 VALUES({lit(x)},{lit(brand)},{lit(state)},{lit(user)}::uuid,clock_timestamp());
INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch)
 SELECT s.id,{lit(user)}::uuid,{lit(brand)},{lit(x)},a.lifecycle_version,c.connection_epoch
 FROM public.social_account_oauth_states s,public.common_accounts a,postona_g4_x_oauth.connections c
 WHERE s.state_hash={lit(state)} AND a.user_id={lit(user)}::uuid AND c.social_account_id={lit(x)};
UPDATE postona_g4_x_oauth.connections SET connection_epoch=connection_epoch+1,latest_state_id=NULL WHERE social_account_id={lit(x)};
SELECT 'committed';
"""


def refresh_sql(x):
    """Model the refresh commit's shared account-row serialization boundary."""
    return f"""
SELECT id IS NOT NULL FROM public.social_accounts WHERE id={lit(x)} FOR UPDATE;
UPDATE vault.secrets SET secret={lit(token(x,'new'))} WHERE name={lit(x+'_access_token')};
UPDATE public.x_account_refresh_state_v2 SET generation=generation+1,status='idle',
 access_expires_at=clock_timestamp()+interval '1 hour' WHERE social_account_id={lit(x)};
SELECT 'committed';
"""
