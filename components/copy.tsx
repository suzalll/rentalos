'use client';
import { useState } from 'react';
export function CopyBtn({ text, label = 'Copy summary' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn btn-ghost" onClick={async () => {
      try { await navigator.clipboard.writeText(text); } catch {
        const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
      }
      setDone(true); setTimeout(() => setDone(false), 2000);
    }}>{done ? 'Copied ✓' : label}</button>
  );
}
