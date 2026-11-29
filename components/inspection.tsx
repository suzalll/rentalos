import { Field } from './ui';
export const CHECKLIST = ['Body / exterior', 'Tyres', 'Lights & indicators', 'Brakes', 'Horn', 'Mirrors', 'RC & papers in vehicle', 'Spare wheel / tools', 'Helmet (if provided)', 'Interior clean'];
export function InspectionFields({ kind, lastOdo }: { kind: 'PICKUP' | 'RETURN'; lastOdo: number }) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Odometer (km) *" hint={`Last recorded: ${lastOdo.toLocaleString('en-IN')} km`}><input name="odometer" type="number" min={lastOdo} defaultValue={lastOdo} required className="inp" inputMode="numeric" /></Field>
        <Field label="Fuel level *"><div className="flex items-center gap-3"><input name="fuel" type="range" min="0" max="100" step="25" defaultValue="100" className="w-full" list="fuel-ticks" /><datalist id="fuel-ticks"><option value="0" /><option value="25" /><option value="50" /><option value="75" /><option value="100" /></datalist><span className="text-xs text-slate-500">E · ¼ · ½ · ¾ · F</span></div></Field>
      </div>
      <fieldset><legend className="mb-1 text-sm font-medium">Condition checklist (tick = OK)</legend>
        <div className="grid gap-1 sm:grid-cols-2">{CHECKLIST.map((c) => <label key={c} className="flex min-h-[44px] items-center gap-2 rounded-lg bg-slate-50 px-3 text-sm"><input type="checkbox" name="chk" value={c} defaultChecked className="size-5" />{c}</label>)}</div></fieldset>
      <Field label={kind === 'PICKUP' ? 'Existing damage (scratches, dents)' : 'Damage found on return'}><textarea name="damage" rows={3} className="inp" placeholder="Leave empty if none" /></Field>
      <Field label="Photographs" hint="JPG, PNG or WebP, up to 8 MB each. Stored privately."><input name="photos" type="file" multiple accept="image/jpeg,image/png,image/webp" capture="environment" className="inp" /></Field>
      <div className="rounded-xl bg-slate-50 p-3"><label className="flex min-h-[44px] items-start gap-2 text-sm"><input type="checkbox" name="ack" required className="mt-0.5 size-5" /><span>The customer confirms the vehicle condition recorded above{kind === 'PICKUP' ? ' at handover' : ' at return'}.</span></label>
        <div className="mt-2"><Field label="Customer name (as acknowledgement) *"><input name="ack_name" required className="inp" /></Field></div></div>
    </div>
  );
}
