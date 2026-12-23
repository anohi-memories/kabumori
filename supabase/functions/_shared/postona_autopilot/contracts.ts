// M3b runtime candidate. Only synthetic adapters are wired.
export type Provider = "x" | "threads";
export type Claim = {
  claimId: string;
  slotAt: string;
  items: { provider: Provider; theme: string; tone: string }[];
};
export type Body = { provider: Provider; body: string };
export type Due = { runId: string; provider: Provider };
export type Answer = { code: string };
export type Start = Answer & { reservationId?: string; body?: string };
export type Credential = Answer & { accessToken?: string; generation?: string };
export type Outcome = {
  state: "published" | "failed" | "uncertain";
  providerPostId: string | null;
  code: string | null;
};
export interface DbSession {
  generationSweep(): Promise<void>;
  claim(limit: number): Promise<Claim[]>;
  save(claimId: string, bodies: readonly Body[]): Promise<Answer>;
  fail(claimId: string, code: string): Promise<Answer>;
  sendSweep(): Promise<void>;
  due(limit: number): Promise<Due[]>;
  start(runId: string, attempt: string): Promise<Start>;
  credential(provider: Provider, reservationId: string, attempt: string): Promise<Credential>;
  threadsIdentity(reservationId: string, attempt: string): Promise<Answer & { threadsUserId?: string }>;
  publishCheck(reservationId: string, attempt: string): Promise<Answer>;
  complete(reservationId: string, attempt: string, result: Outcome): Promise<Answer>;
}
export interface TextGenerator {
  generate(claim: Claim, signal: AbortSignal): Promise<Body[]>;
}
export interface XSender {
  send(input: { body: string; accessToken: string }, signal: AbortSignal): Promise<Outcome>;
}
export interface ThreadsSender {
  // The mock container creation and publication are separate operations.
  create(input: { body: string; accessToken: string; threadsUserId: string }, signal: AbortSignal): Promise<string>;
  publish(input: { containerId: string; accessToken: string; threadsUserId: string }, signal: AbortSignal): Promise<Outcome>;
}
export const isProvider = (v: unknown): v is Provider => v === "x" || v === "threads";
export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(v);
export function codeOf(value: unknown, fallback: string): string {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{1,63}$/u.test(value) ? value : fallback;
}
export function failed(code: string): Outcome {
  return { state: "failed", providerPostId: null, code: codeOf(code, "SEND_REFUSED") };
}
export const unknownOutcome = (): Outcome => ({ state: "uncertain", providerPostId: null, code: "SEND_RESULT_UNKNOWN" });
export function normalizeOutcome(value: Outcome): Outcome {
  if (value?.state === "published" && typeof value.providerPostId === "string" && /^[1-9][0-9]{0,29}$/u.test(value.providerPostId)) {
    return { state: "published", providerPostId: value.providerPostId, code: null };
  }
  if (value?.state === "failed" && value.providerPostId === null) return failed(codeOf(value.code, "SEND_REFUSED"));
  return unknownOutcome();
}

export type LaneResult = { processed: number; errors: number };
export const LANE_MS = 45_000;
export function budget(now: () => number) {
  const deadline = now() + LANE_MS;
  return {
    remaining: () => Math.max(0, deadline - now()),
    signal: () => AbortSignal.timeout(Math.max(1, Math.ceil(deadline - now()))),
  };
}
