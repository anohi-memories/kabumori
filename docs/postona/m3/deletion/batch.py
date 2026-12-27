"""Bounded cluster batch. Each child owns and destroys exactly its own cluster."""
import concurrent.futures
import os
from pathlib import Path
import subprocess
import sys

source=Path(__file__).resolve().parent
scratch=Path('/private/tmp/h4-m3a-work')
scratch.mkdir(parents=True,exist_ok=True)
cases=['begin_begin',*(f'begin_{x}' for x in ('start','claim','instant','save')),
       'commit_reconnect','commit_disconnect','commit_publish','commit_stop',
       *(f'{writer}_{gate}' for writer in ('reconnect','disconnect') for gate in ('start','claim','instant','save')),
       'legacy_begin','legacy_commit','sweep_commit','reconnect_commit','reconnect_invalid_grant',
       'reconnect_uncertain','reconnect_not_rotated','reconnect_sweep','disconnect_release','same_invalid_grant',
       'same_identity_changed','expiry','op_reuse','release_error','stop_missing','stop_candidates','epoch_only']
suites=['deletion','deletion-refusals','deletion-evidence','deletion-concurrency','g4r','g4r-cleanup-control','ir12-contract']+['ir12-'+x for x in ('threads-behavior','threads-cancel','threads-live-rows','x-behavior','x-cancel','x-live-rows','x-read')]+['g4r-case-'+x for x in cases]
ir12_cases=[f'C{i}' for i in range(1,14)]+['reconnect','legacy_ai_slot','manual_claim_exclusion','service_gate',
  'quota_slots','credential_once','partial_provider_save','manual_row_guard','late_completion','expired_planned','save_isolation',
  'credential_commit_lost','ledger_reservation_unique','down_refuses_live','lock_order','manual_manual_race','manual_full',
  'manual_retry_day','manual_release_and_failure','manual_ai_row_refusal','manual_stop_threads','failed_save_exclusion',
  'instant_full_race','manual_retry_full_day']
suites+=['ir12-case-'+x for x in ir12_cases]

if len(sys.argv)>1:
    suites=sys.argv[1:]

def run(suite):
    p=subprocess.run([sys.executable,source/'run-tests.py',suite],capture_output=True,text=True,
                     env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
    (scratch/('batch-'+suite+'.log')).write_text(p.stdout+p.stderr)
    print(suite,p.returncode, p.stdout.splitlines()[-1] if p.stdout else p.stderr[-200:],flush=True)
    return p.returncode

with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    codes=list(pool.map(run,suites))
sys.exit(1 if any(codes) else 0)
