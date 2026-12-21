"""Deterministic model of one already-authorized owner and committed G5 state."""
from contextlib import contextmanager
from dataclasses import dataclass
import json
from pathlib import Path
import unittest

from g5_writer_prefix_evidence import LOCK_ORDER


@dataclass(frozen=True)
class Consent:
    consent_id: str
    settings_revision: int
    revocation_version: int


@dataclass(frozen=True)
class Reservation:
    receipt_id: str
    consent: Consent
    stop_epoch: int


class OwnerScenario:
    """One owner row serializes these steps. A waiting operation reads on entry."""

    def __init__(self, prefix):
        self.prefix = prefix
        self.held = ()
        self.transaction = None
        self.enabled = True
        self.settings_revision = 1
        self.revocation_version = 0
        self.consent = Consent("first", 1, 0)
        self.receipts = {"shared-existing": self.consent}
        self.threads_links = (("threads-existing", "shared-existing"),)
        self.ordinary_reservations = ("manual-existing",)
        self.issued = []
        self.started = []
        self.stop_open = True
        self.stop_epoch = 0

    def enter(self, operation):
        if self.transaction is not None:
            return False
        self.transaction = operation
        self.held = self.prefix
        return True

    @contextmanager
    def committing(self, operation):
        if self.transaction != operation or self.held != LOCK_ORDER:
            raise AssertionError(f"{operation} needs the owner lock prefix")
        try:
            yield
        finally:
            self.transaction = None
            self.held = ()

    def disable(self):
        with self.committing("off"):
            self.enabled = False
            self.consent = None
            self.settings_revision += 1
            self.revocation_version += 1

    def confirm(self, observed, new_consent_id):
        with self.committing("confirm"):
            if not self.enabled or self.consent != observed:
                return False
            self.consent = Consent(new_consent_id, self.settings_revision, self.revocation_version)
            return True

    def reserve(self, observed):
        with self.committing("reserve"):
            if not self.enabled or not self.stop_open or self.consent != observed:
                return None
            receipt_id = "shared-existing"
            if self.receipts.get(receipt_id) != observed:
                return None
            request = Reservation(receipt_id, observed, self.stop_epoch)
            if request not in self.issued:
                self.issued.append(request)
            return request

    def observe_committed_stop(self):
        self.stop_open = False
        self.stop_epoch += 1

    def start(self, reservation):
        with self.committing("start"):
            if (not self.stop_open or not self.enabled or reservation not in self.issued
                    or reservation.stop_epoch != self.stop_epoch or reservation.consent != self.consent
                    or reservation in self.started):
                return False
            self.started.append(reservation)
            return True

    def external_state(self):
        return self.receipts.copy(), self.threads_links, self.ordinary_reservations


class TestG5WriterOrder(unittest.TestCase):
    def setUp(self):
        evidence = json.loads(Path(__file__).with_name("G5-WRITER-PREFIX.NON_APPLY.json").read_bytes())
        prefix = tuple(evidence["g5_prefix"])
        self.assertEqual(prefix, LOCK_ORDER)
        self.assertFalse(evidence["authorizes_execution"])
        self.scenario = OwnerScenario(prefix)
        self.original = self.scenario.external_state()

    def tearDown(self):
        self.assertEqual(self.scenario.external_state(), self.original)

    def test_revocation_commits_before_waiting_reservation(self):
        model = self.scenario
        observed = model.consent
        self.assertTrue(model.enter("off"))
        self.assertFalse(model.enter("reserve"))
        model.disable()
        self.assertEqual((model.consent, model.revocation_version), (None, 1))
        self.assertTrue(model.enter("reserve"))
        self.assertIsNone(model.reserve(observed))
        self.assertEqual((model.issued, model.started), ([], []))

    def test_confirmation_waiting_behind_off_does_not_restore_consent(self):
        model = self.scenario
        observed = model.consent
        self.assertTrue(model.enter("off"))
        self.assertFalse(model.enter("confirm"))
        model.disable()
        self.assertTrue(model.enter("confirm"))
        self.assertFalse(model.confirm(observed, "second"))
        self.assertEqual((model.enabled, model.consent), (False, None))

    def test_confirmation_updates_pointer_before_waiting_reservation(self):
        model = self.scenario
        observed = model.consent
        self.assertTrue(model.enter("confirm"))
        self.assertFalse(model.enter("reserve"))
        self.assertTrue(model.confirm(observed, "second"))
        self.assertEqual(model.consent.consent_id, "second")
        self.assertTrue(model.enter("reserve"))
        self.assertIsNone(model.reserve(observed))
        self.assertEqual(model.issued, [])

    def test_reservation_first_then_off_preserves_reservation_and_blocks_start(self):
        model = self.scenario
        observed = model.consent
        self.assertTrue(model.enter("reserve"))
        self.assertFalse(model.enter("off"))
        reservation = model.reserve(observed)
        self.assertIsNotNone(reservation)
        self.assertTrue(model.enter("off"))
        model.disable()
        self.assertTrue(model.stop_open)
        self.assertTrue(model.enter("start"))
        self.assertFalse(model.start(reservation))
        self.assertEqual((model.issued, model.started), ([reservation], []))

    def test_reservation_first_then_common_stop_blocks_new_start(self):
        model = self.scenario
        observed = model.consent
        self.assertTrue(model.enter("reserve"))
        reservation = model.reserve(observed)
        self.assertIsNotNone(reservation)
        self.assertTrue(model.enter("reserve"))
        self.assertEqual(model.reserve(observed), reservation)
        model.observe_committed_stop()
        self.assertTrue(model.enabled)
        self.assertEqual(model.consent, observed)
        self.assertTrue(model.enter("start"))
        self.assertFalse(model.start(reservation))
        self.assertEqual((model.issued, model.started), ([reservation], []))

    def test_live_bound_reservation_can_start_once_in_model(self):
        model = self.scenario
        self.assertTrue(model.enter("reserve"))
        reservation = model.reserve(model.consent)
        self.assertIsNotNone(reservation)
        self.assertTrue(model.enter("start"))
        self.assertTrue(model.start(reservation))
        self.assertTrue(model.enter("start"))
        self.assertFalse(model.start(reservation))
        self.assertEqual(model.started, [reservation])


if __name__ == "__main__":
    unittest.main()
