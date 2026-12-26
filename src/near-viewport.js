// Tiptap creates node views for the whole document. Start expensive media
// work only as their placeholders approach the viewport. A single observer
// serves all nodes and releases them when loaded or destroyed.
const pending = new WeakMap();
let observer;

export function nearViewport(element, run) {
  observer ??= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      const load = pending.get(target);
      observer.unobserve(target);
      pending.delete(target);
      load?.();
    }
  }, { rootMargin: '800px 0px' });
  pending.set(element, run);
  observer.observe(element);
  return () => {
    pending.delete(element);
    observer.unobserve(element);
  };
}
