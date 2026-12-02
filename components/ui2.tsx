import Link from 'next/link';
import React from 'react';
import { Badge } from './ui';
export const IntBadge = ({ s }: { s: string }) => <Badge s={s} tone={s === 'CONNECTED' ? 'green' : s === 'FAILED' ? 'red' : s === 'CONFIGURED' || s === 'TESTING' ? 'amber' : 'gray'} />;
export const Notice = ({ children, tone = 'amber' }: { children: React.ReactNode; tone?: 'amber' | 'slate' }) => (
  <div className={`mb-4 rounded-xl px-3 py-2 text-xs font-medium ring-1 ${tone === 'amber' ? 'bg-amber-50 text-amber-900 ring-amber-200' : 'bg-slate-50 text-slate-600 ring-slate-200'}`}>{children}</div>
);
export const Tabs = ({ base, tabs, cur }: { base: string; tabs: [string, string][]; cur: string }) => (
  <div className="mb-4 flex w-fit max-w-full gap-1 overflow-x-auto rounded-xl bg-slate-200/60 p-1 text-sm font-medium">
    {tabs.map(([k, l]) => <Link key={k} href={`${base}?tab=${k}`} className={`whitespace-nowrap rounded-lg px-4 py-1.5 ${cur === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</Link>)}
  </div>
);
export const Section = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <section className="mb-6"><div className="mb-2"><h2 className="text-base font-semibold tracking-tight">{title}</h2>{hint && <p className="text-xs text-slate-500">{hint}</p>}</div>{children}</section>
);
/** One-button form that posts to a server action with hidden fields. */
export const ActBtn = ({ action, fields, label, ghost, danger, small = true }: { action: (fd: FormData) => Promise<void>; fields?: Record<string, string>; label: string; ghost?: boolean; danger?: boolean; small?: boolean }) => (
  <form action={action} className="inline">{Object.entries(fields || {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
    <button className={`btn ${small ? 'btn-sm' : ''} ${ghost ? 'btn-ghost' : ''} ${danger ? 'btn-danger' : ''}`}>{label}</button></form>
);
