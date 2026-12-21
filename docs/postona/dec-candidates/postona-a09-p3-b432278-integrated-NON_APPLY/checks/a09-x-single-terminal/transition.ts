// NON_APPLY. Pure policy over an authoritative snapshot and normalized
// observations. Verification and atomic persistence belong to the owner.
export type StartedPair = Readonly<{
  attemptId: string;
  permitId: string;
  reservationId: string;
  startXid: string;
}>;

export type Terminal =
  | Readonly<{
    state: "published";
    captureId: string;
    captureXid: string;
    providerPostId: string;
  }>
  | Readonly<{ state: "started_not_dispatched_terminal" }>
  | Readonly<{ state: "dispatch_unknown" }>;

export type TerminalSnapshot = Readonly<{
  pair: StartedPair;
  terminal: Terminal | null;
}>;

type CaptureObservation = Readonly<{
  kind: "capture";
  pair: StartedPair;
  capture:
    | Readonly<{
      // Supplied by the existing capture verifier in a later integration.
      verification: "confirmed" | "unconfirmed";
      captureId: string;
      captureXid: string;
      httpStatus: number;
      providerPostId: string | null;
    }>
    | null;
}>;

const ownAck = "same_lease_commit_ack_and_worker_invocation_boundary_v1";
const independent = "independent_commit_read_without_invocation_proof_v1";

type InvocationObservation = Readonly<{
  kind: "invocation";
  pair: StartedPair;
  source: typeof ownAck | typeof independent;
  transport: "not_invoked" | "invoked" | "unproved";
  nonInvocationProven: boolean;
}>;

// Internal normalized values. These types confer no trust on caller JSON.
export type TerminalObservation = CaptureObservation | InvocationObservation;

export type TerminalDecision =
  | Readonly<{
    action: "propose_terminal";
    pair: StartedPair;
    terminal: Terminal;
    resendAllowed: false;
  }>
  | Readonly<{
    action: "keep";
    reason: "already_terminal" | "scope_mismatch" | "evidence_unproved";
    terminal: Terminal | null;
    resendAllowed: false;
  }>;

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const providerId = /^[1-9][0-9]{0,29}$/u;

function isNormalXid(xid: unknown): xid is string {
  return typeof xid === "string" && /^[1-9][0-9]{0,19}$/u.test(xid) &&
    BigInt(xid) >= 3n &&
    BigInt(xid) <= 18446744073709551615n;
}

function terminalFromObservation(
  observation: TerminalObservation,
): Terminal | null {
  if (observation.kind === "capture") {
    const c = observation.capture;
    if (
      c?.verification !== "confirmed" || c.httpStatus !== 201 ||
      typeof c.captureId !== "string" || !uuid.test(c.captureId) ||
      !isNormalXid(c.captureXid) ||
      c.captureXid === observation.pair.startXid ||
      typeof c.providerPostId !== "string" || !providerId.test(c.providerPostId)
    ) return null;
    return Object.freeze({
      state: "published",
      captureId: c.captureId,
      captureXid: c.captureXid,
      providerPostId: c.providerPostId,
    });
  }
  if (
    observation.source === ownAck && observation.transport === "not_invoked" &&
    observation.nonInvocationProven === true
  ) {
    return Object.freeze({ state: "started_not_dispatched_terminal" });
  }
  if (
    observation.nonInvocationProven === false &&
    ((observation.source === ownAck && observation.transport === "invoked") ||
      (observation.source === independent &&
        observation.transport === "unproved"))
  ) {
    return Object.freeze({ state: "dispatch_unknown" });
  }
  return null;
}

// A proposal is valid only relative to the supplied snapshot. Both writers
// would have to read and seal the same slot atomically in the future owner port.
export function decideTerminal(
  current: TerminalSnapshot,
  observation: TerminalObservation | null,
): TerminalDecision {
  const { pair, terminal } = current;
  if (terminal !== null) {
    return {
      action: "keep",
      reason: "already_terminal",
      terminal,
      resendAllowed: false,
    };
  }
  if (observation === null) {
    return {
      action: "keep",
      reason: "evidence_unproved",
      terminal,
      resendAllowed: false,
    };
  }
  const subject = observation.pair;
  if (
    subject.attemptId !== pair.attemptId ||
    subject.permitId !== pair.permitId ||
    subject.reservationId !== pair.reservationId ||
    subject.startXid !== pair.startXid
  ) {
    return {
      action: "keep",
      reason: "scope_mismatch",
      terminal,
      resendAllowed: false,
    };
  }
  const proposed = terminalFromObservation(observation);
  return proposed === null
    ? {
      action: "keep",
      reason: "evidence_unproved",
      terminal,
      resendAllowed: false,
    }
    : {
      action: "propose_terminal",
      pair: Object.freeze({ ...pair }),
      terminal: proposed,
      resendAllowed: false,
    };
}
