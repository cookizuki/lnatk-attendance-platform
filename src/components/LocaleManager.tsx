import { useMemo, useState } from 'react';
import { CityName, LocaleItem, MemberItem } from '../types/lnatk';
import { GLASS_BTN, GLASS_BTN_PRIMARY, GLASS_INPUT, GLASS_SELECT, GlassPanel } from './glass/GlassPanel';

type Draft = { name: string; code: string; coordinator: string; contact: string };
interface Props {
  locales: LocaleItem[]; members: MemberItem[]; city: CityName;
  onCreate: (city: CityName, draft: Draft, pin: string) => Promise<LocaleItem | null>;
  onSave: (id: number, draft: Draft) => Promise<void>;
  onSetActive: (id: number, active: boolean) => Promise<void>;
  onMoveMembers: (ids: string[], localeId: number) => Promise<void>;
}
const blank: Draft = { name: '', code: '', coordinator: '', contact: '' };

export default function LocaleManager({ locales, members, city, onCreate, onSave, onSetActive, onMoveMembers }: Props) {
  const [draft, setDraft] = useState<Draft>(blank);
  const [pin, setPin] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState<number | ''>('');
  const cityLocales = locales.filter((l) => l.city === city);
  const activeMembers = useMemo(() => members.filter((m) => !m.leftAt), [members]);
  const current = editing === null ? null : locales.find((l) => l.id === editing) ?? null;
  const startEdit = (l: LocaleItem) => { setEditing(l.id); setDraft({ name: l.name, code: l.code, coordinator: l.coordinator, contact: l.contact }); };
  return <section className="max-w-3xl mx-auto space-y-5">
    <GlassPanel title="Create a locale" meta={city}>
      <form className="grid sm:grid-cols-2 gap-2.5" onSubmit={async (e) => { e.preventDefault(); const made = await onCreate(city, draft, pin); if (made) { setDraft(blank); setPin(''); setTarget(made.id); } }}>
        <input required className={GLASS_INPUT} placeholder="Locale name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}/>
        <input required className={GLASS_INPUT} placeholder="Access code" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })}/>
        <input className={GLASS_INPUT} placeholder="Coordinator name" value={draft.coordinator} onChange={(e) => setDraft({ ...draft, coordinator: e.target.value })}/>
        <input className={GLASS_INPUT} placeholder="Coordinator contact" value={draft.contact} onChange={(e) => setDraft({ ...draft, contact: e.target.value })}/>
        <input required minLength={6} pattern="[0-9]{6,}" className={GLASS_INPUT} placeholder="Coordinator PIN (6+ digits)" type="password" value={pin} onChange={(e) => setPin(e.target.value)}/>
        <button className={GLASS_BTN_PRIMARY} type="submit">Create locale</button>
      </form>
    </GlassPanel>
    <GlassPanel title={`Locales in ${city}`}>
      <div className="space-y-2">{cityLocales.map((l) => <div key={l.id} className="rounded-xl border border-divider p-3">
        {editing === l.id ? <form className="grid sm:grid-cols-2 gap-2" onSubmit={async (e) => { e.preventDefault(); await onSave(l.id, draft); setEditing(null); }}>
          <input required className={GLASS_INPUT} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}/><input required className={GLASS_INPUT} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })}/>
          <input className={GLASS_INPUT} placeholder="Coordinator" value={draft.coordinator} onChange={(e) => setDraft({ ...draft, coordinator: e.target.value })}/><input className={GLASS_INPUT} placeholder="Contact" value={draft.contact} onChange={(e) => setDraft({ ...draft, contact: e.target.value })}/>
          <button className={GLASS_BTN_PRIMARY}>Save</button><button type="button" className={GLASS_BTN} onClick={() => setEditing(null)}>Cancel</button>
        </form> : <div className="flex items-center justify-between gap-2"><div><div className="font-semibold text-sm text-app">{l.name} {!l.active && <span className="text-xs text-amber-600">(Inactive)</span>}</div><div className="text-xs text-app-muted">{l.code} · {l.coordinator || 'No coordinator'} · {activeMembers.filter((m) => m.localeId === l.id).length} members</div></div><div className="flex gap-2"><button className={GLASS_BTN} onClick={() => startEdit(l)}>Edit</button><button className={GLASS_BTN} onClick={() => onSetActive(l.id, !l.active)}>{l.active ? 'Deactivate' : 'Reactivate'}</button></div></div>}
      </div>)}</div>
    </GlassPanel>
    <GlassPanel title="Split a locale" meta={`${selected.length} selected`}>
      <p className="text-xs text-app-muted mb-3">Create the new locale above, then select the members who will move. Their attendance records stay attached to their member profiles and will appear under the new locale.</p>
      <div className="flex flex-wrap gap-2 mb-3"><select className={GLASS_SELECT} value={target} onChange={(e) => setTarget(e.target.value ? Number(e.target.value) : '')}><option value="">Move selected members to…</option>{cityLocales.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select><button disabled={!selected.length || !target} className={GLASS_BTN_PRIMARY} onClick={async () => { await onMoveMembers(selected, Number(target)); setSelected([]); }}>Move members</button></div>
      <div className="max-h-72 overflow-auto divide-y divide-divider">{activeMembers.filter((m) => cityLocales.some((l) => l.id === m.localeId && l.active)).map((m) => <label key={m.id} className="flex items-center gap-2 py-2 text-sm text-app"><input type="checkbox" checked={selected.includes(m.id)} onChange={() => setSelected((p) => p.includes(m.id) ? p.filter((id) => id !== m.id) : [...p, m.id])}/><span>{m.fullName}</span><span className="ml-auto text-xs text-app-muted">{locales.find((l) => l.id === m.localeId)?.name}</span></label>)}</div>
    </GlassPanel>
  </section>;
}
