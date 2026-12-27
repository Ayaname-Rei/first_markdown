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
