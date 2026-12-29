"""Fixed requests against the isolated synthetic H4 stack, never a public endpoint."""
from datetime import datetime,timezone
import hashlib
import time
import uuid
import re

import guard as g
import runtime as r

POST='/functions/v1/postona-x-single-post'
BOOK='/functions/v1/postona-x-reservations'
WORKER='/functions/v1/postona-x-reservation-worker'
DELETE='/functions/v1/account-delete'
REFRESH='POSTONA_RESV_X_REFRESH_REQUIRED'
NOW_TEXT='H4 now'
LATER_TEXT='H4 scheduled'
BLOCKED_TEXT='H4 refresh'


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def single(account,text,request_id):
    return dict(socialAccountId=account,clientRequestId=str(uuid.UUID(request_id)),text=text,
                consent=dict(confirmed=True,contentSha256=digest(text)))


def booking(account,at,batch):
    at=datetime.fromtimestamp(at,timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
    item=dict(draft_id='trial23',scheduled_at=at,body=LATER_TEXT,
              consent=dict(confirmed=True,content_sha256=digest(LATER_TEXT)))
    return dict(action='create',payload=dict(socialAccountId=account,clientBatchId=str(uuid.UUID(batch)),
             revision=1,mode='manual_exact',band=None,items=[item]))


def name_fixture(stack,user,brand):
    user=str(uuid.UUID(user))
    x = 'sa_' + hashlib.md5((brand + ':x').encode()).hexdigest()[:24]
    g.expect(brand=='u_' + hashlib.md5(user.encode()).hexdigest()[:24],'TRIAL_ONLY')
    rows=r.sql(stack,f"""BEGIN;
      SET LOCAL ROLE postgres;
      WITH trial AS (
        UPDATE public.social_accounts SET handle='h4_trial'
        WHERE brand_id='{brand}' AND (id='{x}' OR id='th_'||replace('{user}','-',''))
          AND EXISTS (SELECT FROM public.brand_memberships WHERE brand_id='{brand}' AND user_id='{user}' AND role='owner')
        RETURNING platform)
      SELECT string_agg(platform,',' ORDER BY platform) FROM trial;
      COMMIT;""",admin=True)
    g.expect(rows=='threads,x','H4_FIXTURES')
    stack.result['trial_handles']=rows.split(',')
    return x


def audit(stack,count):
    status,log=r.request(stack,'POST','/functions/v1/h4-audit',{},worker=True)
    ids=log.get('publishedIds',[])
    if log.get('slotRead') in ('not_called','declined','returned','threw'):
        stack.result['scheduled_read']=log['slotRead']
    g.expect(status==200 and log.get('counts',{}).get('refused')==0 and len(ids)==count
             and len(set(ids))==count and all(re.fullmatch(r'[0-9]{1,30}',n) for n in ids),'MOCK_COUNT_'+str(count))
    stack.result['mock_arrivals']=len(ids)
    stack.result['synthetic_post_ids']=ids
    return ids


def release_word(stack,reservation):
    # Project a fixed reason word only. The audit document and IDs never leave PG.
    rid=str(uuid.UUID(reservation))
    reason=r.sql(stack,f"""SELECT coalesce((
            SELECT CASE WHEN a.detail->>'reason' IN
              ('WORKER_SHUTDOWN','SERVICE_BUSY','QUOTA_BUSY','LEASE_EXPIRED_BEFORE_SEND',
               'LEASE_TOO_SHORT_BEFORE_SEND','LEASE_BUDGET_LOW','CREDENTIAL_GENERATION_CHANGED',
               'X_CREDENTIALS_UNAVAILABLE','REFRESH_REQUIRED','NOT_PUBLISHABLE_AT_SEND','LEASE_LOST')
              THEN a.detail->>'reason' ELSE 'OTHER' END
            FROM postona_x_resv.audit a WHERE a.reservation_id='{rid}' AND a.detail ? 'reason'
            ORDER BY a.id DESC LIMIT 1),'NO_REASON');""",admin=True)
    return reason if re.fullmatch('[A-Z_]{3,46}',reason) else 'OTHER'


class Manual:
    def __init__(self,stack,session,account):
        self.stack=stack
        self.account=account
        self.session=session
        self.steps=stack.result['manual_checks']=[]

    def passed(self,test,key):
        g.expect(test,key)
        self.steps.append(key)

    def call(self,path,body,tag):
        status,answer=r.request(self.stack,'POST',path,body,self.session if path!=WORKER else None,worker=path==WORKER)
        code=answer.get('code')
        if not isinstance(code,str) or not re.fullmatch('[A-Z0-9_]{1,62}',code):code='NONE'
        self.stack.result.setdefault('manual_calls',[]).append(dict(tag=tag,status=status,code=code))
        g.expect(status==200 and answer.get('ok') is True,'X_'+tag+'_'+str(status)+'_'+code)
        return answer

    def immediate(self,body):
        g.expect(body==single(self.account,NOW_TEXT,body['clientRequestId']),'SIGNED_NOW')
        audit(self.stack,0)
        first=self.call(POST,body,'NOW')
        self.passed(first['status']=='sent' and first['simulated'] is True,'IMMEDIATE')
        self.now_id=str(uuid.UUID(first['reservationId']))
        ids=audit(self.stack,1)
        self.passed(first['xPostId']==ids[0],'FAKE_ID_MATCH')
        second=self.call(POST,body,'REPLAY')
        self.passed(second['status']=='sent' and second['reservationId']==first['reservationId']
                    and second['xPostId']==ids[0] and audit(self.stack,1)==ids,'REPLAY_ONE')
        return first

    def book(self,body):
        p=body['payload']
        at=p['items'][0]['scheduled_at']
        self.due=datetime.fromisoformat(at.replace('Z','+00:00')).timestamp()
        g.expect(300<self.due-time.time()<440 and body==booking(self.account,self.due,p['clientBatchId']),'TEST_SLOT')
        try:
            reply=self.call(BOOK,body,'BOOK')
        except g.Stop:
            # Only a status and a signed interval, never an identity, payload or timestamp.
            conflicts=r.sql(self.stack,f"""SELECT status,round(extract(epoch FROM
                scheduled_at-'{at}'::timestamptz))::int
                FROM postona_x_resv.reservations
                WHERE social_account_id='{self.account}' AND status IN ('planned','claimed','published','uncertain')
                AND abs(extract(epoch FROM scheduled_at-'{at}'::timestamptz))<3600
                ORDER BY 2 LIMIT 6;""",admin=True)
            pairs=[]
            for row in conflicts.splitlines():
                match=re.fullmatch(r'(planned|claimed|published|uncertain)\|(-?[0-9]{1,4})',row)
                if match:
                    pairs.append(dict(state=match[1],delta_seconds=int(match[2])))
            self.stack.result['conflicts']=pairs
            raise
        rows=reply['reservations']
        self.passed(len(rows)==1 and rows[0]['status']=='planned','SCHEDULED')
        self.reservation=str(uuid.UUID(rows[0]['reservationId']))
        self.stack.result['manual_due']=at
        self.tick(0)
        self.passed(len(audit(self.stack,0))==0 and time.time()<self.due,'NOT_EARLY')
        return dict(delay=max(0,int((self.due-time.time())*1000)))

    def tick(self,n):
        result=self.call(WORKER,{},'TICK')['report']
        counts=[result.get(k) for k in ('claimed','sends','published')]
        self.stack.result.setdefault('manual_ticks',[]).append(counts)
        if n==1 and counts[1]==0:
            self.stack.result['audit_reason']=release_word(self.stack,self.reservation)
        if counts!=[n,n,n]:
            audit(self.stack,1 if not counts[1] else 2)
        g.expect(counts==[n,n,n],'WORKER_COUNT')

    def deliver(self):
        g.expect(time.time()>=self.due,'BEFORE_BOOKING')
        self.tick(1)
        ids=audit(self.stack,2)
        sent=r.sql(self.stack,f"""SELECT count(*) FROM postona_x_resv.reservations
            WHERE id='{self.reservation}' AND status='published';""",admin=True)
        self.passed(sent=='1' and ids[0]!=ids[1],'SCHEDULED_ONCE')
        self.tick(0)
        self.passed(audit(self.stack,2)==ids,'REPEAT_TICK_ZERO')

    def check_after_pause(self):
        # Match the same two manual reservations and their original synthetic receipts.
        ids=audit(self.stack,2)
        summary=r.sql(self.stack,f"""SELECT
          count(*) FILTER (WHERE ai_run_id IS NOT NULL),
          count(*) FILTER (WHERE ai_run_id IS NOT NULL AND status='published'),
          count(*) FILTER (WHERE ai_run_id IS NULL AND status='published'),
          count(*) FILTER (WHERE ai_run_id IS NULL AND status='published' AND
            ((id='{self.now_id}' AND provider_post_id='{ids[0]}') OR
             (id='{self.reservation}' AND provider_post_id='{ids[1]}')))
          FROM postona_x_resv.reservations WHERE social_account_id='{self.account}';""",admin=True)
        self.passed(summary=='1|0|2|2','AI_ZERO_MANUAL_PAIR_INTACT')
        self.stack.result['after_pause']=dict(ai_published=0,manual_unchanged=2)

    def check_quota(self):
        # A separate credential port declines *after* claim. Verify SQL 21 via its retained audit row.
        def used():
            return int(r.sql(self.stack,"""SELECT count(*) FROM postona_ai.x_daily_quota_v2
                WHERE released_at IS NULL;""",admin=True))
        before=used()
        ids=audit(self.stack,2)
        payload=single(self.account,'H4 no credential',str(uuid.uuid4()))
        path=POST.rsplit('/',1)[0]+'/h4-quota'
        answer=self.call(path,payload,'SQL21')
        self.passed(answer.get('status')=='failed' and answer.get('code')=='X_CREDENTIALS_UNAVAILABLE',
                    'NO_CREDENTIAL_NO_SEND')
        rid=str(uuid.UUID(answer['reservationId']))
        proof=r.sql(self.stack,f"""SELECT count(*)=1 AND bool_and(
            q.origin='manual_now' AND q.released_at IS NOT NULL AND q.release_reason='X_CREDENTIALS_UNAVAILABLE'
            AND p.ai_run_id IS NULL AND p.status='failed' AND p.social_account_id='{self.account}')
            FROM postona_ai.x_daily_quota_v2 q JOIN postona_x_resv.reservations p
             ON p.id=q.reservation_id AND p.user_id=q.user_id WHERE p.id='{rid}';""",admin=True)
        after=used()
        self.stack.result['quota21']=dict(active_before=before,active_after=after,released=proof=='t')
        self.passed(before>=2 and before==after and proof=='t' and audit(self.stack,2)==ids,'SQL21_SLOT_BACK')

    def expire(self):
        count=r.sql(self.stack,f"""WITH changed AS (UPDATE public.x_account_refresh_state_v2
          SET access_expires_at=now()+interval '30 seconds'
          WHERE social_account_id='{self.account}' AND generation=7 RETURNING 1)
          SELECT count(*) FROM changed;""",admin=True)
        self.passed(count=='1','EXPIRY_NEAR')
        audit(self.stack,2)

    def block(self,body):
        g.expect(body==single(self.account,BLOCKED_TEXT,body['clientRequestId']),'SIGNED_BLOCKED')
        before=audit(self.stack,2)
        status,reply=r.request(self.stack,'POST',POST,body,self.session)
        self.stack.result['refresh_http']=status
        self.passed(status==409 and reply.get('code')==REFRESH and reply.get('ok') is False,'REFRESH_REQUIRED')
        self.passed(audit(self.stack,2)==before,'REFRESH_ZERO')
        return dict(http=status,code=REFRESH)


def run_manual(stack,session,account):
    case=Manual(stack,session,account)
    # SQL 001: creating a booking within 60 minutes after a send is refused.
    # Reserve first. Neither timestamps nor the product slot guard are modified.
    case.book(booking(account,time.time()+333,str(uuid.uuid4())))
    case.immediate(single(account,NOW_TEXT,str(uuid.uuid4())))
    while time.time()<case.due:
        stack.check_pressure()
        time.sleep(min(4,max(0.15,case.due-time.time()+0.2)))
    case.deliver()
    return case



def common(stack,a,b):
    """Run only in a new isolated cluster, after re-login and scoped withdrawal."""
    a,b=[str(uuid.UUID(u)) for u in (a,b)]
    g.expect(a!=b and len(stack.ids)==6 and stack.result.get('pg_connection')=='unix_only','COMMON_LOCAL_ONLY')
    stack.assert_network()

    def query(txt):
        return r.sql(stack,txt,admin=True)

    def call():
        uid,session=r.local_auth(stack,'a')
        g.expect(uid==a,'COMMON_PERSON')
        status,preview=r.request(stack,'POST',DELETE,dict(action='preview'),session)
        g.expect(status==200 and preview.get('ok') and preview.get('deletion_available') is True,
                 'COMMON_PREVIEW_'+str(status))
        data=dict(action='delete_common_account',confirmation='DELETE_COMMON_ACCOUNT',
                  expected_lifecycle_version=preview['lifecycle_version'])
        code,result=r.request(stack,'POST',DELETE,data,session)
        tag=result.get('error') or result.get('outcome')
        if not isinstance(tag,str) or not re.fullmatch('[a-zA-Z_]{2,65}',tag):tag='OTHER'
        stack.result.setdefault('common_http',[]).append(dict(status=code,tag=tag))
        return code,tag

    # The release gate is open only on this new, offline PG, for these two GoTrue users.
    # Keep the original restriction on every fixed Git object. Abort on any other subject.
    g.expect(query(f"""SELECT current_setting('listen_addresses')='' AND inet_server_addr() IS NULL
        AND (SELECT count(*)=2 AND bool_and(id IN ('{a}','{b}') AND email LIKE '%@example.invalid') FROM auth.users)
        AND (SELECT count(*)=1 AND bool_and(state='blocked') FROM private.account_lifecycle_release_gates);""")=='t','COMMON_FIXTURE_SCOPE')
    query("""BEGIN;
      ALTER TABLE private.account_lifecycle_release_gates DROP CONSTRAINT account_lifecycle_release_gates_blocked_only;
      UPDATE private.account_lifecycle_release_gates SET state='open', reason='H4_DISPOSABLE_ONLY'
      WHERE gate='managed_auth_delete' AND state='blocked';
      ALTER TABLE private.account_lifecycle_release_gates ADD CONSTRAINT h4_fixture_only
        CHECK (gate='managed_auth_delete' AND state='open' AND reason='H4_DISPOSABLE_ONLY');
      COMMIT;""")
    def remaining(u):
        return int(query(f"SELECT public.common_account_ai_ledger_remaining('{u}');"))
    def charges():
        return query(f"""SELECT coalesce(jsonb_agg(id ORDER BY id),'[]')::text
                     FROM ai_ledger.usage_events WHERE user_id='{a}';""")
    def pseudonymous(identities):
        return query(f"""SELECT count(*)>0 AND bool_and(user_id IS NOT NULL AND user_id<>'{a}'
               AND ai_ledger.is_erased_subject(user_id)) FROM ai_ledger.usage_events
               WHERE id IN (SELECT jsonb_array_elements_text('{identities}'::jsonb)::bigint);""")=='t'
    def other():
        return query(f"""SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY call_key)::text,'[]'))
                   FROM ai_calls.consumer_calls r WHERE user_id='{b}';""")

    # SQL 19's M8 call fixture uses no provider or API. Keep another user's charge as control.
    query(f"""BEGIN;
      CREATE FUNCTION pg_temp.h4_call(k text,u uuid,b text,running boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO ai_calls.consumer_calls(call_key,tenant_tag,fingerprint,application,feature,subject_kind,user_id,
   brand_ref,claim_token,state,result,audit,completed_at)
 VALUES ('h5m2_'||repeat(k,64),repeat('c',64),repeat('d',64),'postona','consult',
  'user',u,b,gen_random_uuid(),
  CASE WHEN running THEN 'acquired' ELSE 'complete' END,
  CASE WHEN NOT running THEN '{{}}'::jsonb END,CASE WHEN NOT running THEN '{{}}'::jsonb END,
  CASE WHEN NOT running THEN now() END);
      $$;
      SELECT pg_temp.h4_call('a','{a}',NULL,true);
      SELECT pg_temp.h4_call('b','{b}',NULL,false);
      SELECT pg_temp.h4_call('c','{a}',NULL,false);
      COMMIT;""")
    before=remaining(a)
    event_ids=charges()
    g.expect(event_ids!='[]','COST_FIXTURE_MISSING')
    peer=other()
    g.expect(before>=2 and remaining(b)>0,'LEDGER_SETUP')
    status,err=call()
    g.expect(status==409 and err=='AI_LEDGER_BUSY','SQL19_EXPECTED_BUSY_'+str(status)+'_'+err)
    g.expect(before==remaining(a) and charges()==event_ids and peer==other() and
        query(f"SELECT EXISTS (SELECT FROM auth.users WHERE id='{a}');")=='t','BUSY_PARTIAL_DELETE')
    stack.result['ledger_before']=before
    stack.result['assertions'].append('SQL19_BUSY_PRESERVES_ROWS')
    # Finish only this run's in-flight synthetic call. No second provider invocation.
    query(f"""UPDATE ai_calls.consumer_calls SET state='complete',result='{{}}',audit='{{}}',completed_at=clock_timestamp()
               WHERE user_id='{a}' AND state='acquired' AND call_key='h5m2_'||repeat('a',64);""")
    status,out=call()
    g.expect(status==200 and out=='deleted','DELETE_COMMON_'+str(status)+'_'+out)
    g.expect(remaining(a)==0 and peer==other() and pseudonymous(event_ids),'LEDGER_REMAINS')
    g.expect(query(f"""SELECT NOT EXISTS(SELECT FROM auth.users WHERE id='{a}')
                  AND EXISTS(SELECT FROM auth.users WHERE id='{b}')
                  AND NOT EXISTS(SELECT FROM ai_calls.consumer_calls WHERE user_id='{a}');""")=='t','COMMON_LOGIN_SCOPE')
    stack.result['ledger_after']=0
    stack.result['preserved_cost_rows']=len(r.json.loads(event_ids))
    stack.result['assertions'].extend(['HTTP_COMMON_DELETE','SQL19_NO_PERSON_LINK','COMMON_OTHER_UNCHANGED'])


def immediate_pair(stack,user,token,check):
    """Real owner-scoped begin, claim, publish and readback. Only SNS HTTP is synthetic."""
    import world
    label='b'
    user=str(uuid.UUID(user))
    brand,seed=world.synthetic_x(user,label)
    r.sql(stack,seed,admin=True)
    account=name_fixture(stack,user,brand)
    threads_id='th_'+user.replace('-','')
    r.sql(stack,"""SELECT vault.create_secret('synthetic-h4-only-no-provider-0000000000000000',
        'postona_threads_publish_attestation_v1');""",admin=True)
    route='/functions/v1/social-mobile-threads-publish'
    report=stack.result['immediate']={'events':[],'cases':{}}
    def caller(path,params,tag):
        code,res=r.request(stack,'POST',path,params,token)
        event={'tag':tag,'http':code}
        reason=res.get('code',res.get('error'))
        if isinstance(reason,str) and re.fullmatch('[A-Z_0-9]{1,65}',reason):event['reason']=reason
        report['events'].append(event)
        g.expect(code==200 and (res.get('ok') is True if path==POST else res.get('success') is True),'MANUAL_'+tag+'_'+str(code))
        return res
    def proof():
        code,res=r.request(stack,'POST','/functions/v1/h4-audit',{},worker=True)
        g.expect(code==200 and res['counts']['refused']==res['wire']['rejected']==0,'MANUAL_AUDIT')
        return res['wire'],res['arrivals']
    def quota():
        return int(r.sql(stack,f"""SELECT count(*) FROM postona_ai.x_daily_quota_v2
            WHERE user_id='{user}' AND released_at IS NULL
              AND origin='manual_now';""",admin=True))
    allowed=caller(route,dict(action='set_permission',social_account_id=threads_id,desired_enabled=True,expected_current_enabled=False),'CONSENT')
    check(allowed['account']['manual_publish_permitted'] is True,'MANUAL_THREADS_PERMISSION')
    for lost in (False,True):
        for provider in ('x','threads'):
            tag=provider.upper()+('_LOST' if lost else '_OK')
            body='H4 manual '+provider+(' 返信切断' if lost else ' saved')
            key=str(uuid.uuid4())
            is_x=provider=='x'
            path=POST if is_x else route
            args=single(account,body,key) if is_x else dict(action='publish',social_account_id=threads_id,idempotency_key=key,text=body)
            def post(attempt):
                result=caller(path,args,tag+'_'+attempt)
                if is_x:
                    g.expect(result.get('simulated') is True,'SIMULATED_ONLY')
                    return result['status'],str(uuid.UUID(result['reservationId']))
                return result['attempt']['status'],str(uuid.UUID(result['attempt']['id']))
            before=quota()
            wire,old=proof()
            state,identifier=post('FIRST')
            sent,items=proof()
            used=quota()
            again,repeat=post('REPLAY')
            later=proof()
            db=r.sql(stack,f"""SELECT status FROM postona_x_resv.reservations WHERE user_id='{user}'
                  AND id='{identifier}' AND body='{body}' AND ai_run_id IS NULL;""" if is_x else
                  f"""SELECT status FROM public.threads_manual_publish_attempts WHERE id='{identifier}'
                  AND requested_by='{user}' AND social_account_id='{threads_id}' AND idempotency_key='{key}'
                  AND post_text='{body}';""",admin=True)
            received=items[len(old):]
            match=len(received)==1 and received[0]['body']==body and received[0]['provider']==provider and received[0]['lost']==lost
            report['cases'][tag]=dict(provider=provider,status=state,stored=db,replay=again,arrived=len(received),
                matches=match,quota=[before,used,quota()],unchanged=later==(sent,items),same_id=repeat==identifier)
            target='uncertain' if lost else ('sent' if is_x else 'published')
            check(db==('published' if target=='sent' else target) and state==again==target,tag+'_RECORDED')
            check(match and repeat==identifier and later==(sent,items),tag+'_ONCE')
            check(used==quota()==before+int(is_x),tag+'_QUOTA')
    report['totals']=dict(proof()[0])
    report['final_quota']=quota()
    check(report['final_quota']==2,'X_MANUAL_BOTH_RETAINED')
