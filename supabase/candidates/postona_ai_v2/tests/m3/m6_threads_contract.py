"""Independent executable oracles for 42 §§2–3 and 47 §1.

15 and the Threads refresh entry were absent in the pinned test product.
The driving adapter is intentionally unbound: run each vector against the
future real SQL/handler, capture actual observations, and invoke --verify.
No H2's renewal SQL or tests were used. --self-test checks only the oracle.
"""
import argparse
import json
from pathlib import Path

# The renewal conditions are evaluated from a fixed logical clock. Capture
# the database's fixture time and use its exact units at the boundary.
DAY = 86400
HOUR = 3600
MINUTE = 60


def eligible(*, active=True, verified=True, expires_in=DAY, recorded_age=DAY,
             attempt_age=None, live_refresh=False, claimed=False, started=False,
             immediate_age=None, enabled=True, stopped=False):
    # enabled/stopped are deliberately irrelevant to credential renewal.
    return (active and verified and expires_in is not None and
            0 < expires_in <= 14*DAY and recorded_age >= DAY and
            (attempt_age is None or attempt_age >= 20*HOUR) and
            not live_refresh and not claimed and not started and
            (immediate_age is None or immediate_age > 10*MINUTE))


def reconnect_soon(provider, connected, expires_in, rejected_190=False,
                   same_oauth_state=True):
    return (provider == 'threads' and connected and
            (expires_in is None or expires_in <= 7*DAY or
             (rejected_190 and same_oauth_state)))


def case(name, setup, actions, **expected):
    return {'name': name, 'setup': setup, 'actions': actions, 'expected': expected}


# Named actions are described in M6-THREADS-DRIVER.md. Expected observations
# must come from real SQL state or a counted injected transport, not these
# pure eligibility helpers. All rates, dates, UUIDs and credentials are synthetic.
CASES = []
for name, inputs in [
    ('eligible', {}), ('inactive', {'active': False}), ('unverified', {'verified': False}),
    ('fourteen_days', {'expires_in': 14*DAY}), ('beyond_fourteen', {'expires_in': 14*DAY+1}),
    ('just_valid', {'expires_in': 1}), ('expiry_exact', {'expires_in': 0}),
    ('expiry_unknown', {'expires_in': None}), ('expired', {'expires_in': -1}),
    ('recorded_exact', {'recorded_age': DAY}), ('recorded_too_recent', {'recorded_age': DAY-1}),
    ('attempt_exact', {'attempt_age': 20*HOUR}), ('attempt_too_recent', {'attempt_age': 20*HOUR-1}),
    ('active_claim', {'live_refresh': True}), ('manual_claimed', {'claimed': True}),
    ('expired_claimed_not_swept', {'claimed': True,'lease_expired': True}), ('ai_started', {'started': True}),
    ('immediate_exact', {'immediate_age': 10*MINUTE}), ('immediate_11m', {'immediate_age': 11*MINUTE}),
    ('off', {'enabled': False}), ('stopped', {'stopped': True}),
]:
    allowed = eligible(**{k:v for k,v in inputs.items() if k!='lease_expired'})
    CASES.append(case('eligibility_'+name, inputs, ['attempt_begin'],
                      accepted=int(allowed), provider_calls=0,
                      new_live_ops=int(allowed), credential_unchanged=True))
for name, inputs in [
    ('x', ['x',True,None,True,True]), ('unknown', ['threads',True,None,False,True]),
    ('seven_days', ['threads',True,7*DAY,False,True]),
    ('beyond_seven', ['threads',True,7*DAY+1,False,True]),
    ('190_current', ['threads',True,14*DAY,True,True]),
    ('190_old_epoch', ['threads',True,14*DAY,True,False]),
    ('disconnected', ['threads',False,None,True,True]),
]:
    CASES.append(case('reconnect_soon_'+name, {'read_fixture': inputs}, ['overview'],
                      reconnectSoon=reconnect_soon(*inputs), reason_or_date_disclosed=False))
CASES += [
    case('double_begin', {}, ['race_begin_both_orders'],
         winners=1, live_ops=1, provider_calls=1, separate_physical_connections=True,
         simultaneous_transactions_observed=True),
    case('generation_and_reader_during_refresh', {'live_refresh':True},
         ['generation_claim','generation_save','credential_read_08','overview'],
         generation_claimed=True, generation_saved=True, credential_read_unchanged=True,
         connected=True, g4_verdict_unchanged=True),
    case('ai_during_refresh', {'live_refresh':True,'planned':'ai'}, ['ai_start','finish_refresh','ai_send','repeat_ai_send'],
         first_code='CREDENTIAL_BUSY', first_daily_starts=0, first_reservation_status='planned',
         total_send_calls=1, final_status='published'),
    case('manual_claim_during_refresh', {'live_refresh':True,'planned':'manual'}, ['claim_due','finish_refresh','claim_due','send_manual','repeat_claim_due'],
         first_claims=0, first_reservation_status='planned', total_send_calls=1, final_status='published'),
    case('manual_preflight_during_refresh', {'live_refresh':True,'legacy_preflight_fixture':'claimed'},
         ['preflight'], verdict='RELEASED', reservation_status='planned', provider_calls=0,
         old_refresh_guard_preserved=True),
    case('immediate_during_refresh', {'live_refresh':True}, ['immediate_permission'],
         code='BUSY', new_post_records=0, send_calls=0),
    case('old_immediate_continuation', {'immediate_age':11*MINUTE}, ['attempt_begin','immediate_permission'],
         accepted=1, continuation_code='BUSY', new_post_records=0, send_calls=0),
    case('deferral_does_not_throttle', {'claimed':True}, ['attempt_begin','finish_send','attempt_begin'],
         first_accepted=0, deferred_attempt_time_unchanged=True, second_accepted=1),
    case('manual_expired_claim_after_sweep', {'claimed':True,'lease_expired':True},
         ['attempt_begin','sweep_expired_send','attempt_begin'], first_accepted=0, second_accepted=1),
    case('success_same_epoch', {'planned':'both'}, ['attempt_begin','renew_success','send_old_reservations','repeat_send'],
         provider_calls=1, token_changed=True, expiry_changed=True, atomic_token_expiry=True,
         oauth_state_unchanged=True, old_reservations_valid=True, old_reservation_send_calls=[1,1]),
    case('commit_response_loss', {}, ['attempt_begin','renew_success_drop_commit_response','readback'],
         provider_calls=1, token_changed=True, expiry_changed=True, observed_saved_state=True),
    case('claim_timeout_late_result', {}, ['attempt_begin','advance_clock_61s','sweep_refresh','late_success'],
         rejected_late=True, credential_unchanged=True, live_ops=0, provider_calls=1),
    case('reconnect_wins', {}, ['attempt_begin','transport_pause','reconnect','late_success'],
         overwrote_new_credential=False, oauth_epoch_changed=True, discarded_result=True),
    case('owner_change_wins', {}, ['attempt_begin','transport_pause','owner_change','late_success'],
         overwrote_new_credential=False, discarded_result=True),
    case('service_end_wins', {}, ['attempt_begin','transport_pause','begin_service_end','late_success'],
         credential_unchanged=True, discarded_result=True),
    case('service_end_wait_and_erase', {}, ['attempt_begin','begin_service_end','erase','finish_or_sweep_refresh','erase'],
         first_code='CREDENTIAL_REFRESH_IN_PROGRESS', second_code='ok', remaining_refresh_rows=0),
    case('role_and_acl', {}, ['catalog_acl','denied_rpc_and_table_probes'],
         dedicated_role_nologin=True, table_select_grants=0, table_write_grants=0,
         unrelated_function_grants=0, other_roles_refresh_execute_grants=0, public_gate_execute=False),
    case('migration_and_rollback', {}, ['catalog_before_15','apply_15','catalog_after_15','down_15','catalog_after_down'],
         g4_body_md5_unchanged=True, replaced_functions_within_design=True,
         replaced_function_owner_args_acl_settings_unchanged=True, unique_active_index=True, down_diff_bytes=0),
    case('pinned_body_drift_guard', {}, ['capture_baseline','mutate_one_pinned_predecessor','attempt_apply_15'],
         did_apply=False, partial_created_objects=0),
    case('entry_no_live_dependencies', {}, ['disabled_entry','missing_key','wrong_key','missing_dependencies'],
         results=[503,401,401,503], connections=0, provider_calls=0, response_keys_only_counts=True),
    case('lease_duration', {}, ['attempt_begin','observe_claim_expiry'],
         lease_seconds=60),
    case('ops_table_minimal', {}, ['catalog_columns','scan_renewal_ops'],
         credential_or_reference_columns=0, provider_response_columns=0),
    case('gate_scope', {}, ['call_gate_verified','call_gate_unverified','call_gate_live_refresh','lock_account_then_call_gate'],
         normal_verdict='ready', unverified_gate_verdict='ready', refresh_verdict='busy', locked_verdict='busy'),
    case('entry_batch_bound', {'eligible_accounts':6}, ['explicit_synthetic_entry'],
         processed_max=5, provider_calls_max=5, response_keys_only_counts=True),
    case('transport_contract', {}, ['capture_synthetic_renewal_request'],
         host='graph.threads.net', redirect_followed=False, provider_calls=1, no_open_db_tx_during_transport=True),
    case('redaction', {'synthetic_markers':['access','reference','raw_response']},
         ['success_and_failure','scan_persisted_ops_http_errors_logs'],
         marker_occurrences=0),
    case('x_regression', {}, ['run_existing_x_tests_unchanged'],
         failed=0, changed_x_test_files=0),
]
for outcome in ('190','400','403','429','500','503','transport_loss','malformed'):
    CASES.append(case('renewal_'+outcome, {}, ['attempt_begin','provider_'+outcome,'repeat_same_claim'],
                      provider_calls=1, credential_unchanged=True, live_ops=0,
                      outcome='invalid' if outcome=='190' else 'rejected' if outcome in ('400','403') else 'unknown',
                      reconnectSoon=outcome=='190'))
# 47 §1.3 requires two real sessions and both lock directions. Probe that
# the waiting/skip/denial happened during overlap, then release the winner.
# Preflight starts from an already claimed manual reservation. Even if
# renewal holds the account lock first, its subsequent fresh read sees the
# existing claim and refuses renewal. The send can proceed after release.
for sender in ('manual_claim_due','manual_preflight','ai_start','instant_permission'):
    for first in ('refresh','send'):
        CASES.append(case('race_'+sender+'_'+first, {'first_lock':first,'sender':sender},
                          ['hold_first_account_lock','attempt_second_in_separate_connection',
                           'witness_overlap','release_first','observe_both_outcomes'],
                          separate_physical_connections=True, overlap_observed=True,
                          send_refresh_overlap_count=0, both_winners=False,
                          refresh_accepted=first=='refresh' and sender!='manual_preflight',
                          losing_path_no_new_send_or_refresh_record=True))


def verify(actual):
    """Exact cases/fields. A missing trace cannot be counted as a pass."""
    expected = {c['name']: c['expected'] for c in CASES}
    failures = []
    if set(actual) != set(expected):
        failures.append({'missing':sorted(set(expected)-set(actual)),
                         'unexpected':sorted(set(actual)-set(expected))})
    for name, wanted in expected.items():
        if name not in actual:
            continue
        observation = actual[name]
        if not isinstance(observation, dict):
            failures.append({'case':name,'error':'not an object'})
            continue
        for key, value in wanted.items():
            got = observation.get(key)
            # Exact type matters: a count must not equal a boolean.
            if key.endswith('_max'):
                ok = type(got) is int and 0 <= got <= value
            else:
                ok = type(got) is type(value) and got == value
            if not ok:
                failures.append({'case':name,'field':key,'expected':value,'actual':got})
    return failures


def self_test():
    # Test independent boundary functions plus rejection of every missing field.
    assert eligible(expires_in=14*DAY, recorded_age=DAY, attempt_age=20*HOUR)
    assert not eligible(expires_in=0)
    assert not eligible(immediate_age=10*MINUTE)
    assert eligible(immediate_age=11*MINUTE, stopped=True, enabled=False)
    assert reconnect_soon('threads', True, 7*DAY)
    assert not reconnect_soon('threads', True, 7*DAY+1, True, False)
    assert len({c['name'] for c in CASES}) == len(CASES)
    expected = {c['name']:dict(c['expected']) for c in CASES}
    assert not verify(expected)
    rejected = 0
    for name, fields in expected.copy().items():
        for key in list(fields):
            value = fields.pop(key)
            assert verify(expected), (name,key)
            fields[key] = value
            rejected += 1
    example = CASES[0]['name']
    expected[example]['accepted'] = True
    assert verify(expected), 'boolean cannot masquerade as count'
    return {'state':'ORACLE_SELF_TEST_PASS','prepared_cases':len(CASES),
            'missing_fields_detected':rejected,'implementation_runs':0}


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument('--self-test', action='store_true')
    group.add_argument('--manifest', action='store_true')
    group.add_argument('--verify', type=Path)
    args = p.parse_args()
    if args.manifest:
        print(json.dumps(CASES, indent=2))
    elif args.self_test:
        print(json.dumps(self_test(), indent=2))
    else:
        failures = verify(json.loads(args.verify.read_text()))
        print(json.dumps({'state':'FAIL' if failures else 'PASS','failures':failures},indent=2))
        raise SystemExit(bool(failures))
