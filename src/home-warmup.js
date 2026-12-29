// A hidden Electron window can already be painting before ready-to-show.
// Give it a new idle slot on becoming visible, and run at most once.
export function warmOnVisibleHome(warm, host = window) {
  const doc = host.document;
  let frame, idle, done = false;
  function cancel() {
    if (frame != null) host.cancelAnimationFrame(frame);
    if (idle != null) host.cancelIdleCallback(idle);
    frame = idle = null;
  }
  function dispose() {
    done = true;
    cancel();
    doc.removeEventListener('visibilitychange', schedule);
  }
  function schedule() {
    cancel();
    if (done || doc.hidden) return;
    frame = host.requestAnimationFrame(() => {
      frame = null;
      if (done || doc.hidden) return;
      idle = host.requestIdleCallback(() => {
        idle = null;
        if (done || doc.hidden) return;
        dispose();
        warm();
      }, { timeout: 700 });
    });
  }
  doc.addEventListener('visibilitychange', schedule);
  schedule();
  return dispose;
}

// Cache cleanup is independent of paint. A minimized window may stop
// producing animation frames just as the user closes a workspace.
export function releaseWhenIdle(release, host = window) {
  let done = false;
  function dispose() {
    done = true;
    host.clearTimeout(fallback);
    cancelIdle();
  }
  function run() {
    if (done) return;
    dispose();
    release();
  }
  const cancelIdle = warmOnVisibleHome(run, host);
  const fallback = host.setTimeout(run, 1200);
  return dispose;
}

// Repeatedly purging Chromium's image cache forces a fresh decode on each
// reopen. Only request that purge after a quiet interval following a switch.
// The editor's own image cache is still cleared immediately on close.
export function releaseAfterImages(release, host = window) {
  let cancelIdle;
  const timer = host.setTimeout(() => {
    cancelIdle = releaseWhenIdle(release, host);
  }, 8000);
  return () => {
    host.clearTimeout(timer);
    cancelIdle?.();
  };
}
