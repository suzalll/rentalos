'use client';
import { useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';

export function Toast({ ok, err }: { ok?: string; err?: string }) {
  const [show, setShow] = useState(true);
  useEffect(() => { const t = setTimeout(() => setShow(false), 6000); return () => clearTimeout(t); }, [ok, err]);
  if (!show || (!ok && !err)) return null;
  return (
    <div role="status" aria-live="polite" className={`no-print fixed left-1/2 top-3 z-50 w-[92%] max-w-md -translate-x-1/2 rounded-xl px-4 py-3 text-sm font-medium shadow-lg ${err ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white'}`}>
      <div className="flex items-start justify-between gap-3"><span>{err || ok}</span><button aria-label="Dismiss" onClick={() => setShow(false)} className="opacity-80">✕</button></div>
    </div>
  );
}
export function Submit({ children, danger, ghost, confirm, small }: { children: React.ReactNode; danger?: boolean; ghost?: boolean; confirm?: string; small?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}
      onClick={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}
      className={`btn ${danger ? 'btn-danger' : ''} ${ghost ? 'btn-ghost' : ''} ${small ? 'btn-sm' : ''} disabled:opacity-60`}>
      {pending ? <><span className="spin" aria-hidden="true" />Working…</> : children}
    </button>
  );
}
export function PrintButton() { return <button className="btn btn-ghost no-print" onClick={() => window.print()}>Print</button>; }
