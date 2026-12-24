// A deadline cancels one setup call, not its owner. The existing gates
// distinguish a retryable network failure from sign-out / account change.
export async function withSetupDeadline<T>(owner: AbortSignal, execute: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (owner.aborted) abort();
  else owner.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const result = await execute(controller.signal);
    if (controller.signal.aborted && !owner.aborted) throw new Error('SETUP_TIMEOUT');
    return result;
  } catch (error) {
    // Both domain interpreters treat an aborted signal as owner cancellation.
    // A local timeout needs the retryable branch of the calling screen.
    if (controller.signal.aborted && !owner.aborted) throw new Error('SETUP_TIMEOUT');
    throw error;
  } finally {
    clearTimeout(timer);
    owner.removeEventListener('abort', abort);
  }
}
