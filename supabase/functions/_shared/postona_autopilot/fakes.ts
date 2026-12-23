import type { Claim, TextGenerator, ThreadsSender, XSender } from "./contracts.ts";

export function mockGenerator(): TextGenerator {
  return {
    generate(claim: Claim, signal: AbortSignal) {
      signal.throwIfAborted();
      return Promise.resolve(claim.items.map(({ provider, theme, tone }) => ({
        provider,
        body: `Synthetic ${provider} greeting: ${theme} (${tone})`,
      })));
    },
  };
}
export function mockXSender(): XSender {
  return {
    send(_input, signal) {
      signal.throwIfAborted();
      return Promise.resolve({ state: "published", providerPostId: "10001", code: null });
    },
  };
}
export function mockThreadsSender(): ThreadsSender {
  return {
    create(_input, signal) {
      signal.throwIfAborted();
      return Promise.resolve("10002");
    },
    publish(_input, signal) {
      signal.throwIfAborted();
      return Promise.resolve({ state: "published", providerPostId: "10003", code: null });
    },
  };
}
