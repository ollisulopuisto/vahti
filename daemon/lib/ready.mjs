// Waits for the background copy to answer, by the clock, so a request that hangs can't outlast the wait.
// probe(signal) resolves true once it's ready. Ten seconds is usual; a first start or a Mac just waking may need more,
// unless failed() says the background copy has written down that it can't start (app/main.swift).
export async function waitUntilReady(probe, failed, { usual = 10_000, most = 30_000, each = 10_000, pause = 250 } = {}) {
  const began = performance.now()
  for (;;) {
    const left = (failed() ? usual : most) - (performance.now() - began)
    if (left <= 0) return false
    try { if (await probe(AbortSignal.timeout(Math.ceil(Math.min(left, each))))) return true } catch {}
    await new Promise((r) => setTimeout(r, pause))
  }
}
