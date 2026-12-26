import React, { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';

// A native modal keeps tab navigation, focus restoration and Escape inside the dialog.
export function Modal({ title, className, onClose, busy, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const modal = ref.current;
    modal.showModal();
    const target = modal.querySelector('[data-initial], input, textarea');
    target?.focus();
    if (target?.select) target.select();
    return () => modal.close();
  }, []);

  return (
    <dialog ref={ref} aria-label={title} className={'modal ' + className}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => {
        if (event.target !== ref.current || busy) return;
        const { left, right, top, bottom } = ref.current.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
      }}>
      {children}
    </dialog>
  );
}

export function ModalHeading({ icon: Icon, title, onClose, busy }) {
  return (
    <header className="modal-heading">
      <span className="modal-icon"><Icon size={20} /></span>
      <h2>{title}</h2>
      <button type="button" className="top-icon" aria-label="关闭对话框" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
  );
}
