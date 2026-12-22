"""Test-side §7 recovery driver, independent of the product SQL.

Only the status of the original transaction can authorize one save retry.
The application implementation must eventually be tested against this contract.
"""
from dataclasses import dataclass


@dataclass
class SaveRecovery:
    original_xid: str
    original_sql: str
    retried: bool = False

    def decide(self, status, visible, retry):
        if status == 'committed':
            return 'recover' if visible else 'committed_missing'
        if status == 'aborted' and not self.retried:
            self.retried = True
            retry(self.original_sql, self.original_xid)
            return 'retried'
        if status == 'in progress':
            return 'wait'
        return 'manual'
