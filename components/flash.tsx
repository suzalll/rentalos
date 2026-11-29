import { Toast } from './client';
export function Flash({ sp }: { sp: { ok?: string; err?: string } }) { return <Toast ok={sp.ok} err={sp.err} />; }
