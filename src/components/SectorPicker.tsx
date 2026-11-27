/**
 * Every sector of the country, found by a few letters or a code, filtered by
 * section, picked one by one or by group (doc 198 §13). Groups the person
 * saves live in the book's settings.
 */
import { useMemo, useState } from 'react';
import type { CountryPack } from '../countries/types';
import { countBySection, searchSectors } from '../model/sectorSearch';
import type { SavedSectorGroup } from '../model/types';
import { useI18n } from '../i18n';
import { SectorSuggest } from './SectorSuggest';

/** Rows shown at once: past this, the list asks to narrow instead of growing. */
const SHOWN = 60;

interface Props {
  pack: CountryPack;
  selected: string[];
  onChange(codes: string[]): void;
  saved: SavedSectorGroup[];
  /** Absent without a book: saving needs the book's settings file. */
  onSave?: (label: string, codes: string[]) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export function SectorPicker({ pack, selected, onChange, saved, onSave, onDelete }: Props) {
  const { t, tc } = useI18n();
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<string | undefined>();
  const [groupName, setGroupName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const matches = useMemo(() => searchSectors(pack.sectors, query, section), [pack, query, section]);
  const counts = useMemo(() => countBySection(searchSectors(pack.sectors, query)), [pack, query]);
  const chosen = new Set(selected);

  const toggle = (code: string) => onChange(chosen.has(code) ? selected.filter((c) => c !== code) : [...selected, code]);
  const toggleGroup = (codes: string[]) => {
    const all = codes.every((c) => chosen.has(c));
    onChange(all ? selected.filter((c) => !codes.includes(c)) : [...new Set([...selected, ...codes])]);
  };
  const groupOn = (codes: string[]) => codes.length > 0 && codes.every((c) => chosen.has(c));

  async function save() {
    if (!onSave || !groupName.trim() || !selected.length) return;
    try {
      setError(null);
      await onSave(groupName.trim(), selected);
      setGroupName('');
    } catch (err) {
      console.error('[prospection-crm] group not saved:', err);
      setError(t('settings.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  async function remove(id: string) {
    if (!onDelete) return;
    try {
      setError(null);
      await onDelete(id);
    } catch (err) {
      console.error('[prospection-crm] group not removed:', err);
      setError(t('settings.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <div className="sector-picker">
      <div className="tiles">
        {pack.sectorGroups.map((g) => (
          <button key={g.id} type="button" className={`chip-tile ${groupOn(g.codes) ? 'chosen' : ''}`} onClick={() => toggleGroup(g.codes)}
            title={g.codes.map((c) => `${c} ${pack.sectorLabel(c) ?? ''}`).join('\n')}>
            {t(g.labelKey)}
          </button>
        ))}
        {saved.map((g) => (
          <span key={g.id} className="saved-group">
            <button type="button" className={`chip-tile ${groupOn(g.codes) ? 'chosen' : ''}`} onClick={() => toggleGroup(g.codes)}
              title={g.codes.map((c) => `${c} ${pack.sectorLabel(c) ?? ''}`).join('\n')}>
              {g.label}
            </button>
            {onDelete && (
              <button type="button" className="icon-btn" onClick={() => void remove(g.id)} aria-label={t('sectors.deleteGroup', { name: g.label })} title={t('sectors.deleteGroup', { name: g.label })}>
                <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" /></svg>
              </button>
            )}
          </span>
        ))}
      </div>

      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('sectors.searchPlaceholder', { scheme: pack.sectorScheme })}
        aria-label={t('sectors.searchPlaceholder', { scheme: pack.sectorScheme })} />

      <div className="tiles sections" role="tablist" aria-label={t('sectors.sections')}>
        <button type="button" role="tab" aria-selected={!section} className={`chip ${!section ? 'chosen' : ''}`} onClick={() => setSection(undefined)}>
          {t('sectors.all')} <span className="count">{[...counts.values()].reduce((a, b) => a + b, 0)}</span>
        </button>
        {pack.sectorSections.filter((s) => counts.get(s.id)).map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={section === s.id} className={`chip ${section === s.id ? 'chosen' : ''}`}
            onClick={() => setSection(section === s.id ? undefined : s.id)} title={t(s.labelKey)}>
            {s.id} · {t(s.labelKey)} <span className="count">{counts.get(s.id)}</span>
          </button>
        ))}
      </div>

      {matches.length === 0 ? (
        <p className="state">{t('sectors.none')}</p>
      ) : (
        <ul className="sector-list" aria-label={t('sectors.list')}>
          {matches.slice(0, SHOWN).map((s) => (
            <li key={s.code}>
              <label className={chosen.has(s.code) ? 'chosen' : ''}>
                <input type="checkbox" checked={chosen.has(s.code)} onChange={() => toggle(s.code)} />
                <span className="mono">{s.code}</span> {s.label}
              </label>
            </li>
          ))}
        </ul>
      )}
      {matches.length > SHOWN && <p className="lab">{tc('sectors.more', matches.length - SHOWN)}</p>}

      <SectorSuggest pack={pack} selected={selected} onAdd={(codes) => onChange([...new Set([...selected, ...codes])])} />

      <div className="code-entry selected">
        <span className="lab">{tc('sectors.selected', selected.length)}</span>
        {selected.map((c) => (
          <button key={c} type="button" className="chip" onClick={() => toggle(c)} title={pack.sectorLabel(c)} aria-label={t('search.removeCode', { code: c })}>
            {c} ✕
          </button>
        ))}
        {selected.length > 0 && <button type="button" onClick={() => onChange([])}>{t('sectors.clear')}</button>}
      </div>

      {onSave && selected.length > 0 && (
        <div className="code-entry">
          <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder={t('sectors.groupName')} aria-label={t('sectors.groupName')}
            onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
          <button type="button" disabled={!groupName.trim()} onClick={() => void save()}>{t('sectors.saveGroup')}</button>
        </div>
      )}
      {error && <p className="state error" role="alert">{error}</p>}
    </div>
  );
}
