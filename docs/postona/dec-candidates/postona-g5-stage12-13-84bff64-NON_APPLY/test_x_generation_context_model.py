import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from uuid import UUID

from verify_g3_restore_inputs import Refusal
from verify_x_generation_context_contract import BOUNDARY, check_closed_boundary
from x_generation_context_model import (
    CommittedClaim, Consent, Fixture, Observation, Receipt, Schedule, Scope, project_existing_context,
)


class ExistingContextTests(unittest.TestCase):
    def setUp(self):
        scope = Scope(UUID(int=1), "fixture-workspace", "fixture-account", "fixture-x-user", "generation-7", 2)
        consent = Consent(UUID(int=2), UUID(int=3), 4, 5, "a" * 64)
        at = datetime(2026, 12, 12, 8, 25, 0, 123456, tzinfo=timezone.utc)
        schedule = Schedule(UUID(int=5), scope, consent, UUID(int=6), UUID(int=7),
                            at, at + timedelta(minutes=10), 9, 9, True)
        observed = Observation(20, scope.owner, True, scope, consent, True, True, 9)
        receipt = Receipt(schedule.receipt_id, UUID(int=8), scope, consent, at, 10, True)
        claim = CommittedClaim("x", schedule.binding_id, receipt.receipt_id, receipt.generation_run_id,
                               UUID(int=9), schedule.slot_id, scope, consent, at,
                               schedule.closes_before, 2, 11, True)
        self.fixture = Fixture(schedule, observed, receipt, claim)

    def run_fixture(self, fixture):
        return project_existing_context(self.fixture.schedule.binding_id, 20, fixture)

    def test_valid_existing_output_uses_original_values_without_mutation(self):
        f = self.fixture
        before = repr(f)
        context = self.run_fixture(f)
        self.assertEqual(context, {
            "outcome": "existing",
            "run": str(f.claim.run_id),
            "occurrence": str(f.schedule.slot_id),
            "scheduledAt": "2026-12-12T08:25:00.123456Z",
            "consent": str(f.schedule.consent.consent_id),
            "settingsVersion": "4",
            "revocationVersion": "5",
            "budgetSlot": 2,
        })
        self.assertEqual(self.run_fixture(f), context)
        self.assertEqual(repr(f), before)

    def test_observation_must_match_current_g5_lock_and_live_consent(self):
        f = self.fixture
        for name, observation in {
            "OFF": replace(f.observation, enabled=False),
            "not locked": replace(f.observation, g5_prefix_held=False),
            "foreign owner": replace(f.observation, owner=UUID(int=99)),
            "different transaction": replace(f.observation, transaction_id=21),
            "connection changed": replace(f.observation, scope=replace(f.schedule.scope,
                                                                       connection_generation="generation-8")),
            "lifecycle changed": replace(f.observation, scope=replace(f.schedule.scope, lifecycle_version=3)),
            "consent revoked": replace(f.observation, live_consent=replace(f.schedule.consent,
                                                                          revocation_revision=6)),
            "stopped": replace(f.observation, stop_open=False),
            "different stop epoch": replace(f.observation, stop_epoch=10),
        }.items():
            with self.subTest(name=name):
                self.assertIsNone(self.run_fixture(replace(f, observation=observation)))

    def test_key_cannot_select_an_existing_run_or_another_binding(self):
        f = self.fixture
        for key in (f.claim.run_id, UUID(int=99)):
            with self.subTest(key=key):
                self.assertIsNone(project_existing_context(key, 20, f))

    def test_schedule_must_be_committed_and_visible_from_another_transaction(self):
        f = self.fixture
        for schedule in (replace(f.schedule, committed_and_visible=False), replace(f.schedule, issuer_xid=20)):
            with self.subTest(schedule=schedule):
                self.assertIsNone(self.run_fixture(replace(f, schedule=schedule)))

    def test_absent_or_uncommitted_receipt_cannot_be_replaced_or_consumed(self):
        f = self.fixture
        for receipt in (None, replace(f.receipt, committed_and_visible=False),
                        replace(f.receipt, issuer_xid=20), replace(f.receipt, receipt_id=UUID(int=98))):
            with self.subTest(receipt=receipt):
                self.assertIsNone(self.run_fixture(replace(f, receipt=receipt)))

    def test_already_committed_claim_cannot_move_slot_or_provider(self):
        f = self.fixture
        for claim in (
            None, replace(f.claim, provider="threads"), replace(f.claim, slot_id=UUID(int=98)),
            replace(f.claim, closes_before=f.schedule.closes_before + timedelta(minutes=1)),
            replace(f.claim, scheduled_at=f.schedule.scheduled_at + timedelta(microseconds=1)),
            replace(f.claim, budget_slot=True), replace(f.claim, committed_and_visible=False),
            replace(f.claim, issued_xid=20), replace(f.claim, generation_run_id=UUID(int=98)),
        ):
            with self.subTest(claim=claim):
                self.assertIsNone(self.run_fixture(replace(f, claim=claim)))


class ClosedBoundaryTests(unittest.TestCase):
    def test_execution_or_grant_cannot_replace_the_hold(self):
        sql = BOUNDARY.read_text()
        self.assertEqual(len(check_closed_boundary(sql)), 64)
        for mutation in (sql.replace("DO $hold$", "DO $open$", 1),
                         sql.replace("ROLLBACK;", "COMMIT;"),
                         sql.replace("ROLLBACK;", "GRANT EXECUTE ON FUNCTION fixture() TO PUBLIC; ROLLBACK;")):
            with self.subTest(mutation=mutation), self.assertRaises(Refusal):
                check_closed_boundary(mutation)


if __name__ == "__main__":
    unittest.main()
