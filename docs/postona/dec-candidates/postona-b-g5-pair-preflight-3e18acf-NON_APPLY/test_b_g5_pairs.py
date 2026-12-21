import argparse
from copy import deepcopy
from pathlib import Path
import sys
import unittest

from inspect_b_g5_pairs import (
    FORWARD_07, FORWARD_12, PAIR_ORDER, REVERSE_93, REVERSE_98B,
    check_manifest_pairs, check_pair_sql, plan_inputs, restore_projections,
)
from verify_g3_restore_inputs import Refusal


class PairControls(unittest.TestCase):
    def test_bound_owner_and_order(self):
        check_manifest_pairs(self.order, self.rows)
        rows = deepcopy(self.rows)
        rows[REVERSE_98B]["owner_lane"] = "g3"
        with self.assertRaisesRegex(Refusal, "wrong B owner lane"):
            check_manifest_pairs(self.order, rows)

    def test_reverse_swapped_or_predecessor_missing(self):
        order = self.order.copy()
        first, second = order.index(REVERSE_98B), order.index(REVERSE_93)
        order[first], order[second] = order[second], order[first]
        with self.assertRaisesRegex(Refusal, "undo in the wrong order"):
            check_manifest_pairs(order, self.rows)
        rows = deepcopy(self.rows)
        del rows[REVERSE_93]["required_independent_predecessor"]
        with self.assertRaisesRegex(Refusal, "independent predecessor drift"):
            check_manifest_pairs(self.order, rows)

    def test_inverse_pin_drift_is_refused(self):
        table = check_pair_sql(self.projections)
        recorded = table[REVERSE_98B]["resulting_prosrc_sha256"].encode()
        changed = dict(self.projections)
        changed[REVERSE_98B] = changed[REVERSE_98B].replace(recorded, b"0" * 64, 1)
        with self.assertRaisesRegex(Refusal, "inverse body pins differ"):
            check_pair_sql(changed)

    def test_changed_rollback_body_with_same_declared_pins_is_refused(self):
        changed = dict(self.projections)
        changed[REVERSE_98B] = changed[REVERSE_98B].replace(b"AS $prefix$\n", b"AS $prefix$\n-- changed\n", 1)
        with self.assertRaisesRegex(Refusal, "does not restore the projected 07 body"):
            check_pair_sql(changed)

    def test_changed_postflight_owner_guard_is_refused(self):
        changed = dict(self.projections)
        changed[FORWARD_12] = changed[FORWARD_12].replace(b"new_proc.proowner,new_proc.proacl", b"new_proc.proowner", 1)
        with self.assertRaisesRegex(Refusal, "owner/ACL and attributes preservation"):
            check_pair_sql(changed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--overlay", type=Path, required=True)
    parser.add_argument("--archive-dir", type=Path, required=True)
    args, unittest_args = parser.parse_known_args()
    plan, rows, _ = plan_inputs(args.overlay)
    PairControls.order = plan["profiles"]["B"]["review_order"]
    PairControls.rows = {key: rows[key] for key in PAIR_ORDER}
    PairControls.projections = {key: data for key, (data, _) in
                                restore_projections(args.archive_dir, PairControls.rows).items()}
    unittest.main(argv=[sys.argv[0], *unittest_args])
