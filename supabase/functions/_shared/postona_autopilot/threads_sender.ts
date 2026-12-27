// M5 source candidate. The two-stage sequence follows reviewed G4
// threads_send_port.ts at 59b5e2453bcc733ddfb218be40fb583bb7668694.
// The transport helpers are byte-identical in this checkout and that SHA.
// The caller owns publishCheck between create() and publish().
import {
  createThreadsTextContainer, type FetchLike, publishThreadsContainer,
  readThreadsContainerStatus, readThreadsPublishedPost, ThreadsPublishError,
} from "../social/threads_publish_contract.ts";
import { abortable, type ThreadsSender, until, unknownOutcome } from "./contracts.ts";

/** A fixed code only, since container preparation may not reach publication. */
export class ThreadsPreparationError extends Error {
  constructor(readonly code: "THREADS_PREPUBLISH_FAILED" | "THREADS_CONTAINER_ALREADY_PUBLISHED") {
    super(code);
  }
}

function boundedTransport(transport: FetchLike, signal: AbortSignal): FetchLike {
  return async (input, init) => {
    signal.throwIfAborted();
    const joined = init?.signal ? AbortSignal.any([init.signal, signal]) : signal;
    joined.throwIfAborted();
    // The existing G4 helper also supplies its own cancellation and redirect policy.
    const response = await abortable(joined, () => transport(input, { ...init, signal: joined, redirect: "error" }));
    joined.throwIfAborted();
    if (response.redirected || response.status < 200 || response.status > 599) {
      throw new Error("THREADS_UNAVAILABLE");
    }
    const text = await abortable(joined, () => response.text());
    joined.throwIfAborted();
    // The reviewed G4 parser consumes text; use its exact bytes and status.
    // Empty/no-body statuses cannot carry a successful ID.
    return new Response([204,205,304].includes(response.status) ? null : text, { status: response.status });
  };
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error("THREADS_PREPUBLISH_FAILED"));
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new Error("THREADS_PREPUBLISH_FAILED"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export function createThreadsSender(transport: FetchLike, options: {
  /** Injectable waiting only, for offline tests. The read count stays fixed. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
} = {}): ThreadsSender {
  const sleep = options.sleep ?? delay;
  return {
    async create({ body, accessToken, threadsUserId }, signal) {
      // Limit all prep, including response-body reads. A late result cannot
      // be used by sendLane to publish after its preparation deadline.
      try {
        return await until(16_000, async (timeout) => {
          const joined = AbortSignal.any([timeout, signal]);
          const fetchImpl = boundedTransport(transport, joined);
          const credential = { accessToken, threadsUserId };
          const { containerId } = await createThreadsTextContainer(fetchImpl, credential, body);
          for (let attempt = 0; attempt < 3; attempt++) {
            joined.throwIfAborted();
            if (attempt > 0) await abortable(joined, () => sleep(3_000, joined));
            const { status } = await readThreadsContainerStatus(fetchImpl, credential, containerId);
            joined.throwIfAborted();
            if (status === "finished") return containerId;
            if (status === "published") throw new ThreadsPreparationError("THREADS_CONTAINER_ALREADY_PUBLISHED");
            if (status === "error" || status === "expired") break;
          }
          throw new ThreadsPreparationError("THREADS_PREPUBLISH_FAILED");
        });
      } catch (error) {
        if (error instanceof ThreadsPreparationError && error.code === "THREADS_CONTAINER_ALREADY_PUBLISHED") {
          throw new ThreadsPreparationError("THREADS_CONTAINER_ALREADY_PUBLISHED");
        }
        throw new ThreadsPreparationError("THREADS_PREPUBLISH_FAILED");
      }
    },
    async publish({ containerId, accessToken, threadsUserId }, signal) {
      // A valid publish receipt is authoritative unless readback proves a
      // different identity. Preserve the receipt even if readback is interrupted.
      let confirmedId: string | undefined;
      try {
        // Leave a margin inside the send lane's minimum 20-second call budget.
        return await until(19_000, async (timeout) => {
          const joined = AbortSignal.any([timeout, signal]);
          const fetchImpl = boundedTransport(transport, joined);
          const credential = { accessToken, threadsUserId };
          const { mediaId } = await publishThreadsContainer(fetchImpl, credential, containerId);
          // v2 complete accepts at most 30 digits.
          if (!/^[1-9][0-9]{0,29}$/u.test(mediaId)) return unknownOutcome();
          confirmedId = mediaId;
          try {
            await readThreadsPublishedPost(fetchImpl, credential, mediaId);
          } catch (error) {
            if (error instanceof ThreadsPublishError && error.code === "THREADS_IDENTITY_MISMATCH") {
              confirmedId = undefined;
              return unknownOutcome();
            }
          }
          return { state: "published", providerPostId: mediaId, code: null };
        });
      } catch {
        return confirmedId
          ? { state: "published", providerPostId: confirmedId, code: null }
          : unknownOutcome();
      }
    },
  };
}
