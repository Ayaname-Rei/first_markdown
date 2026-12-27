import { useEffect, useEffectEvent, useState } from 'react';

export function useWorkspaceWatch(desktop, vault, tree, enabled, onBatch) {
  const root = vault?.rootPath;
  const file = vault?.singleFile ? tree.children[0]?.relativePath : null;
  const [status, setStatus] = useState('starting');
  const receive = useEffectEvent(onBatch);
  useEffect(() => {
    if (!root || !desktop?.onWorkspaceChange) return;
    let gone = false;
    let running = false;
    let pending;
    // Bound the backlog when a sync client emits changes faster than a
    // directory refresh can finish. Never apply an event to a later workspace.
    const off = desktop.onWorkspaceChange(async batch => {
      if (batch.root !== root || batch.single !== file || gone) return;
      if (batch.degraded) { setStatus('partial'); return; }
      pending = pending ? { unknown: true, structure: true, paths: [] } : batch;
      if (running) return;
      running = true;
      while (!gone && pending) {
        const current = pending;
        pending = null;
        try { await receive(current, () => !gone); }
        catch { if (!gone) setStatus('partial'); }
      }
      running = false;
    });
    return () => { gone = true; off(); desktop.leaveWorkspace(); };
  }, [desktop, root, file]);

  useEffect(() => {
    if (!root || !desktop?.watchWorkspace) return;
    let gone = false;
    const dirs = vault.catalog ? [...vault.catalog.loaded()].filter(Boolean) : [];
    desktop.watchWorkspace(enabled ? root : null, file, dirs).then(result => {
      if (!gone) setStatus(!enabled ? 'off' : result?.degraded ? 'partial' : 'live');
    }).catch(() => { if (!gone) setStatus('partial'); });
    return () => { gone = true; };
  }, [root, file, desktop, vault, tree, enabled]);
  return enabled ? status : 'off';
}
