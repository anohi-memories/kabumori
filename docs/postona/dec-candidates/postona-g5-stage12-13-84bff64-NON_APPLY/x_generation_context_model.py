"""Synthetic validator for the existing-run branch only. No DB or authority adapter."""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID


@dataclass(frozen=True)
class Scope:
    owner: UUID
    workspace: str
    account: str
    provider_user: str
    connection_generation: str
    lifecycle_version: int


@dataclass(frozen=True)
class Consent:
    consent_id: UUID
    approval_id: UUID
    settings_revision: int
    revocation_revision: int
    terms_sha256: str


@dataclass(frozen=True)
class Schedule:
    binding_id: UUID
    scope: Scope
    consent: Consent
    receipt_id: UUID
    slot_id: UUID
    scheduled_at: datetime
    closes_before: datetime
    stop_epoch: int
    issuer_xid: int
    committed_and_visible: bool


@dataclass(frozen=True)
class Observation:
    # The fixture assigns these; SQL has no corresponding caller-supplied arguments.
    transaction_id: int
    owner: UUID
    g5_prefix_held: bool
    scope: Scope
    live_consent: Consent
    enabled: bool
    stop_open: bool
    stop_epoch: int


@dataclass(frozen=True)
class Receipt:
    receipt_id: UUID
    generation_run_id: UUID
    scope: Scope
    consent: Consent
    scheduled_at: datetime
    issuer_xid: int
    committed_and_visible: bool


@dataclass(frozen=True)
class CommittedClaim:
    # Synthetic join of the existing provider link and independent G3 readback.
    provider: str
    binding_id: UUID
    receipt_id: UUID
    generation_run_id: UUID
    run_id: UUID
    slot_id: UUID
    scope: Scope
    consent: Consent
    scheduled_at: datetime
    closes_before: datetime
    budget_slot: int
    issued_xid: int
    committed_and_visible: bool


@dataclass(frozen=True)
class Fixture:
    schedule: Schedule
    observation: Observation
    receipt: Optional[Receipt]
    claim: Optional[CommittedClaim]


def project_existing_context(schedule_key: UUID, current_xid: int, fixture: Fixture) -> Optional[dict]:
    """Return the exact G3 envelope only for a matched, already-committed fixture."""
    schedule, observed, receipt, claim = (
        fixture.schedule, fixture.observation, fixture.receipt, fixture.claim,
    )
    if (schedule_key != schedule.binding_id or schedule.issuer_xid == current_xid
            or schedule.committed_and_visible is not True or current_xid != observed.transaction_id
            or observed.owner != schedule.scope.owner or observed.g5_prefix_held is not True
            or observed.enabled is not True or observed.stop_open is not True
            or observed.stop_epoch != schedule.stop_epoch
            or observed.scope != schedule.scope or observed.live_consent != schedule.consent):
        return None
    if (receipt is None or receipt.committed_and_visible is not True
            or receipt.issuer_xid == current_xid or receipt.receipt_id != schedule.receipt_id
            or receipt.scope != schedule.scope or receipt.consent != schedule.consent
            or receipt.scheduled_at != schedule.scheduled_at):
        return None
    if (claim is None or claim.provider != "x" or claim.committed_and_visible is not True
            or claim.issued_xid == current_xid or claim.binding_id != schedule.binding_id
            or claim.receipt_id != receipt.receipt_id
            or claim.generation_run_id != receipt.generation_run_id or claim.slot_id != schedule.slot_id
            or claim.scope != schedule.scope or claim.consent != schedule.consent
            or claim.scheduled_at != schedule.scheduled_at or claim.closes_before != schedule.closes_before
            or claim.run_id in (receipt.generation_run_id, schedule.slot_id)
            or type(claim.budget_slot) is not int or not -(2**31) <= claim.budget_slot < 2**31):
        return None
    if (schedule.scheduled_at.utcoffset() != timedelta(0) or schedule.closes_before.utcoffset() != timedelta(0)
            or schedule.scheduled_at >= schedule.closes_before):
        return None
    return {
        "outcome": "existing",
        "run": str(claim.run_id),
        "occurrence": str(claim.slot_id),
        "scheduledAt": claim.scheduled_at.astimezone(timezone.utc).isoformat(
            timespec="microseconds").replace("+00:00", "Z"),
        "consent": str(claim.consent.consent_id),
        "settingsVersion": str(claim.consent.settings_revision),
        "revocationVersion": str(claim.consent.revocation_revision),
        "budgetSlot": claim.budget_slot,
    }
