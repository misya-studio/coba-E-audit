import { Calendar, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { AUDIT_PERIOD_REGEX, formatPeriodLabel } from '../lib/auditPeriod.ts';

interface AuditPeriodSelectorProps {
  value: string;
  periods: string[];
  onChange: (period: string) => void;
  onAddPeriod?: (period: string) => void;
  includeAll?: boolean;
  label?: string;
  compact?: boolean;
}

export function AuditPeriodSelector({
  value,
  periods,
  onChange,
  onAddPeriod,
  includeAll = true,
  label = 'Periode',
  compact = false,
}: AuditPeriodSelectorProps) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = () => {
    const cleaned = draft.trim();
    if (!AUDIT_PERIOD_REGEX.test(cleaned)) {
      setError('Gunakan format tahun seperti 2026 atau 2026-S1.');
      return;
    }
    setError(null);
    onAddPeriod?.(cleaned);
    onChange(cleaned);
    setDraft('');
    setAdding(false);
  };

  if (adding) {
    return (
      <div className="inline-flex flex-col gap-1">
        <div className="inline-flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2 py-1">
          <input
            type="text"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSubmit();
              if (e.key === 'Escape') {
                setAdding(false);
                setError(null);
              }
            }}
            placeholder="cth: 2028 atau 2026-S2"
            maxLength={16}
            autoFocus
            className="w-36 text-xs text-slate-900 focus:outline-none font-mono"
            aria-label="Tambah periode audit baru"
          />
          <button
            type="button"
            onClick={handleSubmit}
            className="px-2 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded cursor-pointer whitespace-nowrap"
          >
            Simpan
          </button>
          <button
            type="button"
            onClick={() => {
              setAdding(false);
              setError(null);
            }}
            className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Batal tambah periode"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        {error && <span className="text-[11px] text-rose-700">{error}</span>}
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <div
        className={`inline-flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg ${
          compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
        }`}
      >
        <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        <span className="text-xs text-slate-500 hidden sm:inline whitespace-nowrap">
          {label}:
        </span>
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`Pilih ${label.toLowerCase()} audit`}
          className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer tabular-nums pr-1"
        >
          {includeAll && <option value="ALL">Semua Periode</option>}
          {periods.map((p) => (
            <option key={p} value={p}>
              {formatPeriodLabel(p)}
            </option>
          ))}
        </select>
      </div>
      {onAddPeriod && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          title="Tambah tahun atau periode audit baru"
          aria-label="Tambah periode audit baru"
          className={`inline-flex items-center justify-center border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer transition-colors shrink-0 ${
            compact ? 'w-8 h-8' : 'w-[34px] h-[34px]'
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
