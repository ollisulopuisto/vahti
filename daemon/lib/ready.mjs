// Waits for the background copy to answer, by the clock, so a request that hangs can't outlast the wait.
// probe(signal) resolves true once it's ready. Ten seconds is usual; a first start or a Mac just waking may need more,
// unless failed() says the background copy has written down that it can't start (app/main.swift). That can happen while
// a request hangs, so the time left is looked at during requests too.
export async function waitUntilReady(probe, failed, { usual = 10_000, most = 30_000, each = 10_000, pause = 250 } = {}) {
  const began = performance.now()
  const over = () => performance.now() - began >= (failed() ? usual : most)
  while (!over()) {
    const asked = performance.now(), request = new AbortController()
    const watch = setInterval(() => { if (over() || performance.now() - asked >= each) request.abort() }, pause)
    try { if (await probe(request.signal)) return true } catch {} finally { clearInterval(watch) }
    await new Promise((r) => setTimeout(r, pause))
  }
  return false
}
