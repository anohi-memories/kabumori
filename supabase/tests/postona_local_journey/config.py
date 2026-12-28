"""Test constants for a new namespace, never environment or connection file values."""
import base64
import hashlib
import hmac
import json

PG_SOCKET='/var/run/postgresql'
PORT=55721
HOST='127.0.0.1'
BASE='http://127.0.0.1:55721'
PRIVATE='http://127.0.0.1:8000'
TAG='h4.journey.run'
MACHINE='podman-machine-default'
PASS='synthetic-H4-local-journey-18'
SIGN='synthetic-mac-H4-postona-no-production-use-00000'
WORKER=SIGN+'-runner'
PREFIX='public.ecr.aws/supabase/'


def fixture_jwt(role):
    assert role in ('anon','service_role')
    def b(v):
        return base64.urlsafe_b64encode(v).rstrip(b'=')
    body=json.dumps(dict(iss='h4-synthetic',role=role,iat=1700000000,exp=1956528000),
                    separators=(',',':')).encode()
    data=b(b'{"alg":"HS256","typ":"JWT"}')+b'.'+b(body)
    return (data+b'.'+b(hmac.digest(SIGN.encode(),data,'sha256'))).decode()


def settings():
    pg='postgres://'
    dsn=lambda role:pg+role+':'+PASS+'@localhost/postgres?host='+PG_SOCKET
    return {
      'pg':dict(POSTGRES_PASSWORD=PASS,POSTGRES_DB='postgres',PGPASSWORD=PASS,JWT_SECRET=SIGN,
                PGHOST=PG_SOCKET,POSTGRES_HOST=PG_SOCKET,PGPORT='5432',POSTGRES_PORT='5432',JWT_EXP='3600'),
      'auth':dict(GOTRUE_API_HOST=HOST,GOTRUE_API_PORT=9999,GOTRUE_SITE_URL=BASE,
        API_EXTERNAL_URL=BASE+'/auth/v1',GOTRUE_DB_DRIVER='postgres',GOTRUE_DB_DATABASE_URL=dsn('supabase_auth_admin'),
        GOTRUE_JWT_SECRET=SIGN,GOTRUE_JWT_EXP=3600,GOTRUE_JWT_DEFAULT_GROUP_NAME='authenticated',
        GOTRUE_JWT_ADMIN_ROLES='service_role',GOTRUE_EXTERNAL_EMAIL_ENABLED=True,GOTRUE_MAILER_AUTOCONFIRM=True,
        GOTRUE_DISABLE_SIGNUP=False,GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED=False,
        GOTRUE_SMTP_HOST=HOST,GOTRUE_SMTP_PORT=1,GOTRUE_RATE_LIMIT_EMAIL_SENT=20,
        GOTRUE_JWT_AUD='authenticated',GOTRUE_DB_NAMESPACE='auth',GOTRUE_LOG_LEVEL='error'),
      'rest':dict(PGRST_DB_URI=dsn('authenticator'),PGRST_DB_SCHEMAS='public,storage',
        PGRST_DB_ANON_ROLE='anon',PGRST_JWT_SECRET=SIGN,PGRST_DB_POOL=4,PGRST_SERVER_HOST=HOST,
        PGRST_SERVER_PORT=3000,PGRST_LOG_LEVEL='error',PGRST_DB_EXTRA_SEARCH_PATH='public,extensions'),
      'gateway':dict(KONG_DATABASE='off',KONG_DECLARATIVE_CONFIG='/tmp/routes.yml',
        KONG_PROXY_LISTEN=HOST+':8000',KONG_ADMIN_LISTEN='off',KONG_NGINX_WORKER_PROCESSES=1,
        KONG_PROXY_ACCESS_LOG='/dev/null',KONG_ANONYMOUS_REPORTS='off',KONG_PLUGINS='bundled',
        KONG_DNS_RESOLVER=HOST+':1',KONG_LOG_LEVEL='error'),
      'edge':dict(H4_ISOLATED='synthetic-v1',SUPABASE_URL=PRIVATE,SUPABASE_ANON_KEY=fixture_jwt('anon'),
        SUPABASE_SERVICE_ROLE_KEY=fixture_jwt('service_role'),POSTONA_AUTOPILOT_WORKER_SECRET=WORKER,
        POSTONA_RESV_WORKER_SECRET=WORKER,
        H4_FIXTURE_PASSWORD=PASS,X_CLIENT_ID='local-x',X_CLIENT_SECRET='local-x-only',
        DENO_NO_UPDATE_CHECK='1',SUPABASE_INTERNAL_HOST_PORT='127.0.0.1:8000'),
      'storage':dict(ANON_KEY=fixture_jwt('anon'),SERVICE_KEY=fixture_jwt('service_role'),
        PGRST_JWT_SECRET=SIGN,AUTH_JWT_SECRET=SIGN,POSTGREST_URL='http://127.0.0.1:3000',
        DATABASE_URL=dsn('supabase_storage_admin'),STORAGE_BACKEND='file',FILE_STORAGE_BACKEND_PATH='/tmp/storage',
        TENANT_ID='h4-mac-journey',REGION='synthetic',GLOBAL_S3_BUCKET='journey',FILE_SIZE_LIMIT=1048576,
        ENABLE_IMAGE_TRANSFORMATION=False,IS_MULTITENANT=False,SERVER_HOST=HOST,PORT=5000,LOG_LEVEL='error'),
    }


def kong():
    routes={"auth":("auth",9999),"rest":("rest",3000),"storage":("storage",5000),"functions":("edge",9000)}
    services=[]
    for path,(name,port) in routes.items():
        services.append(dict(name=name,url='http://127.0.0.1:'+str(port)+'/',
          routes=[dict(name=name,strip_path=True,paths=['/'+path+'/v1/'])]))
    return json.dumps({"_format_version":"2.1","services":services})
