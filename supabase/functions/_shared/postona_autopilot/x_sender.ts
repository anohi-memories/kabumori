// Source candidate. The caller must explicitly supply a transport.
// Classification matches postona_reservations/x_publisher.ts, with the
// lane's abort signal and redirect refusal included.
import { X_CREATE_POST_URL } from "../postona_reservations/x_publisher.ts";
import { abortable, failed, until, unknownOutcome, type XSender } from "./contracts.ts";
import type { FetchLike } from "../social/threads_publish_contract.ts";

const TOKEN = /^[\x21-\x7e]{16,4096}$/u;
const POST_ID = /^[1-9][0-9]{0,29}$/u;
const REFUSALS = new Set([400, 401, 403, 429]);

export function createXSender(transport: FetchLike): XSender {
  return {
    async send({ body, accessToken }, signal) {
      if (signal.aborted) return failed("LANE_BUDGET_EXHAUSTED");
      if (!TOKEN.test(accessToken)) return failed("X_CREDENTIALS_UNAVAILABLE");
      try {
        return await until(20_000, async (timeout) => {
          const boundedSignal = AbortSignal.any([signal, timeout]);
          boundedSignal.throwIfAborted();
          const response = await abortable(boundedSignal, () => transport(X_CREATE_POST_URL, {
            method: "POST",
            headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
            body: JSON.stringify({ text: body }),
            redirect: "error",
            signal: boundedSignal,
          }));
          boundedSignal.throwIfAborted();
          if (response.redirected) return unknownOutcome();
          if (response.status === 201) {
            const id: unknown = (await abortable(boundedSignal, () => response.json()))?.data?.id;
            boundedSignal.throwIfAborted();
            return typeof id === "string" && POST_ID.test(id)
              ? { state: "published", providerPostId: id, code: null }
              : unknownOutcome();
          }
          // The status alone classifies a refusal; discard any provider body.
          void response.body?.cancel().catch(() => undefined);
          return REFUSALS.has(response.status) ? failed(`X_REJECTED_${response.status}`) : unknownOutcome();
        });
      } catch {
        return unknownOutcome();
      }
    },
  };
}
