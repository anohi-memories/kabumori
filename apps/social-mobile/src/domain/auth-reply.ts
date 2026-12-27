// A timed-out SDK lookup cannot be allowed to resume an account operation.
// Only the SDK auth-state listener can publish a later login.
export async function authReply<T>(answer: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('AUTH_TIMEOUT')), 20000);
  });
  try {
    return await Promise.race([answer, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
