import Link from 'next/link';
import React from 'react';
import { statusTone } from '@/lib/format';

const tones: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200', blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200', red: 'bg-red-50 text-red-700 ring-red-200', gray: 'bg-slate-100 text-slate-600 ring-slate-200',
};
export const Badge = ({ s, tone }: { s: string; tone?: string }) => (
  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${tones[tone || statusTone[s] || 'gray']}`}>{s.replace('_', ' ')}</span>
);
export const Card = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => (
  <div className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 ${className}`}>{children}</div>
);
export const Stat = ({ label, value, sub, tone, href }: { label: string; value: React.ReactNode; sub?: string; tone?: 'red' | 'amber' | 'green'; href?: string }) => {
  const inner = (
    <Card className="h-full">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone === 'red' ? 'text-red-600' : tone === 'amber' ? 'text-amber-600' : tone === 'green' ? 'text-emerald-600' : ''}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </Card>
  );
  return href ? <Link href={href} className="tap block h-full">{inner}</Link> : inner;
};
export const PageHeader = ({ title, sub, actions }: { title: string; sub?: string; actions?: React.ReactNode }) => (
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
    <div><h1 className="text-2xl font-bold tracking-tight">{title}</h1>{sub && <p className="text-sm text-slate-500">{sub}</p>}</div>
    <div className="flex flex-wrap gap-2">{actions}</div>
  </div>
);
export const Field = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
  <label className="block"><span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}</label>
);
export const Empty = ({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) => (
  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center"><div className="font-semibold">{title}</div>{hint && <div className="mt-1 text-sm text-slate-500">{hint}</div>}{action && <div className="mt-3">{action}</div>}</div>
);
export const LinkBtn = ({ href, children, ghost }: { href: string; children: React.ReactNode; ghost?: boolean }) => (
  <Link href={href} className={`btn ${ghost ? 'btn-ghost' : ''}`}>{children}</Link>
);
export const Table = ({ head, children }: { head: string[]; children: React.ReactNode }) => (
  <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
    <table className="w-full min-w-[640px] text-left text-sm">
      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{head.map((h) => <th key={h} className="px-3 py-2.5 font-semibold">{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-slate-100">{children}</tbody>
    </table>
  </div>
);
export const Td = ({ children, className = '' }: { children?: React.ReactNode; className?: string }) => <td className={`px-3 py-2.5 align-top ${className}`}>{children}</td>;
