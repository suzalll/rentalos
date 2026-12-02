'use client';
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <div role="alert" className="rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-red-200"><div className="font-semibold text-red-700">This page could not load.</div><p className="mt-1 text-sm text-slate-600">Nothing was changed. Try again, and if it keeps happening tell the platform team.</p><button onClick={reset} className="btn mt-3">Try again</button></div>;
}
