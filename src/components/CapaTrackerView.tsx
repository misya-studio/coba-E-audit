import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardEdit,
  Download,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { GROUP_ORDER } from '../data/elements.ts';
import {
  CAPA_STATUS_META,
  CAPA_STATUS_ORDER,
  downloadTextFile,
  escapeCsvCell,
  formatPeriodLabel,
  getCurrentAuditYear,
  isCapaOverdue,
} from '../lib/auditPeriod.ts';
import type {
  CapaDraftInput,
  CapaItem,
  CapaStatus,
  ElementGroup,
  ImprovementPriority,
  Smk2Element,
  Smk2GroupMeta,
} from '../types/smk2.ts';
import { AuditPeriodSelector } from './AuditPeriodSelector.tsx';

interface CapaTrackerViewProps {
  capas: CapaItem[];
  elements: Smk2Element[];
  groups: Smk2GroupMeta[];
  availablePeriods: string[];
  selectedPeriod: string;
  activeWritePeriod: string;
  onChangePeriod: (period: string) => void;
  onAddPeriod: (period: string) => void;
  isLoading: boolean;
  onCreateCapa: (input: CapaDraftInput) => Promise<void>;
  onUpdateCapa: (
    capaId: string,
    updates: Partial<
      Pick<
        CapaItem,
        | 'auditPeriod'
        | 'priority'
        | 'status'
        | 'issue'
        | 'actionPlan'
        | 'artifactNeeded'
        | 'pic'
        | 'acceptanceCriteria'
        | 'dueDate'
        | 'evidenceNote'
      >
    >
  ) => Promise<void>;
  onDeleteCapa: (capaId: string) => Promise<void>;
  onOpenElement: (elementId: string) => void;
  unsyncedFindingsCount: number;
  isSyncingFindings: boolean;
  onSyncFromReviews: () => Promise<{ added: number; skipped: number }>;
  hasMoreReviews?: boolean;
  isLoadingMoreReviews?: boolean;
  onLoadMoreReviews?: () => void;
}

type StatusFilter = 'ALL' | CapaStatus | 'OVERDUE';

function formatShortDate(date?: Date | string | null): string {
  if (!date) return '—';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

function getPriorityTextClass(priority: ImprovementPriority): string {
  if (priority === 'Tinggi') return 'text-rose-700 font-semibold';
  if (priority === 'Sedang') return 'text-amber-700 font-semibold';
  return 'text-slate-600 font-medium';
}

interface CapaFormState {
  elementId: string;
  auditPeriod: string;
  priority: ImprovementPriority;
  status: CapaStatus;
  issue: string;
  actionPlan: string;
  artifactNeeded: string;
  pic: string;
  acceptanceCriteria: string;
  dueDate: string;
  evidenceNote: string;
}

export function CapaTrackerView({
  capas,
  elements,
  groups,
  availablePeriods,
  selectedPeriod,
  activeWritePeriod,
  onChangePeriod,
  onAddPeriod,
  isLoading,
  onCreateCapa,
  onUpdateCapa,
  onDeleteCapa,
  onOpenElement,
  unsyncedFindingsCount,
  isSyncingFindings,
  onSyncFromReviews,
  hasMoreReviews,
  isLoadingMoreReviews,
  onLoadMoreReviews,
}: CapaTrackerViewProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [groupFilter, setGroupFilter] = useState<'ALL' | ElementGroup>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | ImprovementPriority>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingItem, setEditingItem] = useState<CapaItem | null>(null);
  const [isSubmittingModal, setIsSubmittingModal] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [form, setForm] = useState<CapaFormState>({
    elementId: elements[0]?.elementId ?? 'A-1-a',
    auditPeriod: activeWritePeriod || getCurrentAuditYear(),
    priority: 'Tinggi',
    status: 'open',
    issue: '',
    actionPlan: '',
    artifactNeeded: '',
    pic: '',
    acceptanceCriteria: '',
    dueDate: '',
    evidenceNote: '',
  });

  const groupLabelMap = useMemo(() => {
    const map = new Map<ElementGroup, string>();
    groups.forEach((g) => map.set(g.groupId, g.label));
    return map;
  }, [groups]);

  const periodCapas = useMemo(() => {
    if (selectedPeriod === 'ALL') return capas;
    return capas.filter((c) => c.auditPeriod === selectedPeriod);
  }, [capas, selectedPeriod]);

  const stats = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let verified = 0;
    let closed = 0;
    let overdue = 0;
    for (const c of periodCapas) {
      if (c.status === 'open') open += 1;
      else if (c.status === 'in_progress') inProgress += 1;
      else if (c.status === 'verified') verified += 1;
      else if (c.status === 'closed') closed += 1;
      if (isCapaOverdue(c)) overdue += 1;
    }
    const total = periodCapas.length;
    const completed = verified + closed;
    const completionPct = total > 0 ? Math.round((completed / total) * 1000) / 10 : 0;
    return { total, open, inProgress, verified, closed, completed, overdue, completionPct };
  }, [periodCapas]);

  const filteredCapas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodCapas.filter((c) => {
      if (statusFilter === 'OVERDUE') {
        if (!isCapaOverdue(c)) return false;
      } else if (statusFilter !== 'ALL' && c.status !== statusFilter) {
        return false;
      }
      if (groupFilter !== 'ALL' && c.elementGroup !== groupFilter) return false;
      if (priorityFilter !== 'ALL' && c.priority !== priorityFilter) return false;
      if (q) {
        return (
          c.elementCode.toLowerCase().includes(q) ||
          c.elementTitle.toLowerCase().includes(q) ||
          c.issue.toLowerCase().includes(q) ||
          c.actionPlan.toLowerCase().includes(q) ||
          c.pic.toLowerCase().includes(q) ||
          c.artifactNeeded.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [periodCapas, statusFilter, groupFilter, priorityFilter, searchQuery]);

  const showToast = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((curr) => (curr?.text === text ? null : curr));
    }, 3500);
  };

  const openCreateModal = () => {
    setModalError(null);
    setEditingItem(null);
    setForm({
      elementId: elements[0]?.elementId ?? 'A-1-a',
      auditPeriod: selectedPeriod === 'ALL' ? activeWritePeriod : selectedPeriod,
      priority: 'Tinggi',
      status: 'open',
      issue: '',
      actionPlan: '',
      artifactNeeded: '',
      pic: '',
      acceptanceCriteria: '',
      dueDate: '',
      evidenceNote: '',
    });
    setModalMode('create');
  };

  const openEditModal = (item: CapaItem) => {
    setModalError(null);
    setEditingItem(item);
    setForm({
      elementId: item.elementId,
      auditPeriod: item.auditPeriod,
      priority: item.priority,
      status: item.status,
      issue: item.issue,
      actionPlan: item.actionPlan,
      artifactNeeded: item.artifactNeeded,
      pic: item.pic,
      acceptanceCriteria: item.acceptanceCriteria,
      dueDate: item.dueDate,
      evidenceNote: item.evidenceNote,
    });
    setModalMode('edit');
  };

  const handleSubmitModal = async () => {
    if (!form.issue.trim()) {
      setModalError('Deskripsi temuan / masalah tidak boleh kosong.');
      return;
    }
    setModalError(null);
    setIsSubmittingModal(true);
    try {
      if (modalMode === 'create') {
        const el = elements.find((e) => e.elementId === form.elementId) ?? elements[0];
        if (!el) throw new Error('Elemen tidak ditemukan.');
        await onCreateCapa({
          elementId: el.elementId,
          elementCode: el.code,
          elementGroup: el.group,
          elementTitle: el.title,
          auditPeriod: form.auditPeriod,
          priority: form.priority,
          status: form.status,
          issue: form.issue.trim(),
          actionPlan: form.actionPlan.trim(),
          artifactNeeded: form.artifactNeeded.trim(),
          pic: form.pic.trim(),
          acceptanceCriteria: form.acceptanceCriteria.trim(),
          dueDate: form.dueDate,
          evidenceNote: form.evidenceNote.trim(),
        });
        showToast('ok', `CAPA baru untuk elemen ${el.code} berhasil ditambahkan.`);
      } else if (modalMode === 'edit' && editingItem) {
        await onUpdateCapa(editingItem.id, {
          auditPeriod: form.auditPeriod,
          priority: form.priority,
          status: form.status,
          issue: form.issue.trim(),
          actionPlan: form.actionPlan.trim(),
          artifactNeeded: form.artifactNeeded.trim(),
          pic: form.pic.trim(),
          acceptanceCriteria: form.acceptanceCriteria.trim(),
          dueDate: form.dueDate,
          evidenceNote: form.evidenceNote.trim(),
        });
        showToast('ok', `CAPA elemen ${editingItem.elementCode} berhasil diperbarui.`);
      }
      setModalMode(null);
      setEditingItem(null);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Gagal menyimpan data CAPA.');
    } finally {
      setIsSubmittingModal(false);
    }
  };

  const handleQuickStatusChange = async (item: CapaItem, nextStatus: CapaStatus) => {
    if (item.status === nextStatus) return;
    setSavingRowId(item.id);
    try {
      await onUpdateCapa(item.id, { status: nextStatus });
      showToast(
        'ok',
        `Status CAPA ${item.elementCode} diubah ke ${CAPA_STATUS_META[nextStatus].label}.`
      );
    } catch (err: unknown) {
      showToast('err', err instanceof Error ? err.message : 'Gagal mengubah status CAPA.');
    } finally {
      setSavingRowId(null);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'periode',
      'kode_elemen',
      'kelompok',
      'judul_elemen',
      'prioritas',
      'status',
      'temuan',
      'rencana_tindak_lanjut',
      'artefak_wajib',
      'pic',
      'kriteria_keberterimaan',
      'tenggat',
      'catatan_bukti_verifikasi',
      'diperbarui_oleh',
      'diperbarui_pada',
    ];
    const lines = [
      header.join(','),
      ...filteredCapas.map((c) =>
        [
          escapeCsvCell(c.auditPeriod),
          escapeCsvCell(c.elementCode),
          escapeCsvCell(c.elementGroup),
          escapeCsvCell(c.elementTitle),
          escapeCsvCell(c.priority),
          escapeCsvCell(CAPA_STATUS_META[c.status].label),
          escapeCsvCell(c.issue),
          escapeCsvCell(c.actionPlan),
          escapeCsvCell(c.artifactNeeded),
          escapeCsvCell(c.pic),
          escapeCsvCell(c.acceptanceCriteria),
          escapeCsvCell(c.dueDate),
          escapeCsvCell(c.evidenceNote),
          escapeCsvCell(c.updatedByEmail),
          escapeCsvCell(formatShortDate(c.updatedAt)),
        ].join(',')
      ),
    ];
    const suffix = selectedPeriod === 'ALL' ? 'semua-periode' : selectedPeriod;
    downloadTextFile(
      `capa-smk2-ipp-kalteng-1-${suffix}.csv`,
      lines.join('\n'),
      'text/csv;charset=utf-8'
    );
    showToast('ok', `Berhasil mengekspor ${filteredCapas.length} item CAPA ke CSV.`);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <div className="pb-5 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Pelacak Tindak Lanjut (CAPA)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Kelola tindakan perbaikan dan pencegahan dari temuan audit SMK2 — pantau PIC, target penyelesaian, dan bukti verifikasi lintas periode.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AuditPeriodSelector
            value={selectedPeriod}
            periods={availablePeriods}
            onChange={onChangePeriod}
            onAddPeriod={onAddPeriod}
            includeAll
            label="Periode"
          />
          <button
            type="button"
            onClick={async () => {
              try {
                const { added, skipped } = await onSyncFromReviews();
                if (added > 0) {
                  showToast(
                    'ok',
                    `Berhasil menyinkronkan ${added} temuan baru dari riwayat analisa${
                      skipped > 0 ? ` (${skipped} sudah tercatat)` : ''
                    }.`
                  );
                } else {
                  showToast('ok', 'Seluruh temuan dari riwayat analisa yang dimuat sudah tersinkron di CAPA.');
                }
              } catch (err: unknown) {
                showToast('err', err instanceof Error ? err.message : 'Gagal menyinkronkan temuan dari riwayat.');
              }
            }}
            disabled={isSyncingFindings || isLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isSyncingFindings ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {isSyncingFindings
              ? 'Menyinkronkan...'
              : unsyncedFindingsCount > 0
              ? `Sinkronkan Temuan (${unsyncedFindingsCount})`
              : 'Sinkronkan Riwayat'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredCapas.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor CSV
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah CAPA
          </button>
        </div>
      </div>

      {unsyncedFindingsCount > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold tabular-nums">
                Ditemukan {unsyncedFindingsCount} temuan baru
              </span>{' '}
              (termasuk temuan kritis &amp; saran perbaikan) dari riwayat analisa dokumen terbaru{' '}
              <strong>{formatPeriodLabel(selectedPeriod)}</strong> yang belum masuk ke CAPA Tracker.
              {hasMoreReviews && onLoadMoreReviews && (
                <button
                  type="button"
                  disabled={isLoadingMoreReviews}
                  onClick={onLoadMoreReviews}
                  className="ml-1.5 underline font-semibold text-amber-900 hover:text-amber-700 cursor-pointer disabled:opacity-50"
                >
                  {isLoadingMoreReviews ? 'Memuat riwayat...' : 'Muat 100 riwayat lagi'}
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={isSyncingFindings}
            onClick={async () => {
              try {
                const { added, skipped } = await onSyncFromReviews();
                if (added > 0) {
                  showToast(
                    'ok',
                    `Berhasil menyinkronkan ${added} temuan baru dari riwayat analisa${
                      skipped > 0 ? ` (${skipped} sudah tercatat)` : ''
                    }.`
                  );
                } else {
                  showToast('ok', 'Seluruh temuan dari riwayat analisa sudah tersinkron di CAPA.');
                }
              } catch (err: unknown) {
                showToast('err', err instanceof Error ? err.message : 'Gagal menyinkronkan temuan dari riwayat.');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isSyncingFindings ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Sinkronkan Temuan ke CAPA
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`flex items-center gap-2 text-xs px-4 py-3 rounded-lg border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Total CAPA</div>
          <div className="text-3xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {stats.total}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {formatPeriodLabel(selectedPeriod)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Open</div>
          <div className="text-3xl font-semibold font-mono tabular-nums text-rose-700 mt-1">
            {stats.open}
          </div>
          <div className="text-xs text-slate-500 mt-1">Belum ditindaklanjuti</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Dikerjakan</div>
          <div className="text-3xl font-semibold font-mono tabular-nums text-amber-600 mt-1">
            {stats.inProgress}
          </div>
          <div className="text-xs text-slate-500 mt-1">Dalam proses perbaikan</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Selesai / Terverifikasi</div>
          <div className="text-3xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
            {stats.completed}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {stats.completionPct}% tuntas
          </div>
        </div>
        <div className="p-5 col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500">Lewat Tenggat</div>
          <div
            className={`text-3xl font-semibold font-mono tabular-nums mt-1 ${
              stats.overdue > 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {stats.overdue}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stats.overdue > 0 ? 'Perlu eskalasi segera' : 'Seluruh jadwal terkendali'}
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-700">
          <span className="font-semibold text-slate-900">Progres Penyelesaian CAPA:</span>{' '}
          <span className="font-mono tabular-nums font-semibold text-slate-900">
            {stats.completed}/{stats.total}
          </span>{' '}
          item telah terverifikasi atau selesai ({stats.completionPct}%).
        </div>
        <div className="w-full sm:w-80 h-2 bg-slate-100 rounded-full overflow-hidden flex">
          {stats.total > 0 && (
            <>
              <div
                className="h-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${(stats.closed / stats.total) * 100}%` }}
                title={`Selesai: ${stats.closed}`}
              />
              <div
                className="h-full bg-sky-500 transition-all duration-300"
                style={{ width: `${(stats.verified / stats.total) * 100}%` }}
                title={`Terverifikasi: ${stats.verified}`}
              />
              <div
                className="h-full bg-amber-500 transition-all duration-300"
                style={{ width: `${(stats.inProgress / stats.total) * 100}%` }}
                title={`Dikerjakan: ${stats.inProgress}`}
              />
              <div
                className="h-full bg-rose-600 transition-all duration-300"
                style={{ width: `${(stats.open / stats.total) * 100}%` }}
                title={`Open: ${stats.open}`}
              />
            </>
          )}
        </div>
      </div>

      {/* Filters & Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'ALL', label: `Semua (${stats.total})` },
                  { id: 'open', label: `Open (${stats.open})` },
                  { id: 'in_progress', label: `Dikerjakan (${stats.inProgress})` },
                  { id: 'verified', label: `Terverifikasi (${stats.verified})` },
                  { id: 'closed', label: `Selesai (${stats.closed})` },
                  { id: 'OVERDUE', label: `Lewat Tenggat (${stats.overdue})` },
                ] as Array<{ id: StatusFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    statusFilter === tab.id
                      ? tab.id === 'OVERDUE'
                        ? 'bg-rose-700 text-white shadow-xs'
                        : 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari kode, temuan, atau PIC..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', ...GROUP_ORDER] as Array<'ALL' | ElementGroup>).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  title={tab === 'ALL' ? 'Semua kelompok' : groupLabelMap.get(tab) ?? tab}
                  onClick={() => setGroupFilter(tab)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    groupFilter === tab
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {tab === 'ALL' ? 'Semua A–E' : tab}
                </button>
              ))}
            </div>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as 'ALL' | ImprovementPriority)}
              aria-label="Filter prioritas CAPA"
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-red-600 cursor-pointer"
            >
              <option value="ALL">Semua Prioritas</option>
              <option value="Tinggi">Prioritas Tinggi</option>
              <option value="Sedang">Prioritas Sedang</option>
              <option value="Rendah">Prioritas Rendah</option>
            </select>
          </div>
        </div>

        {isLoading ? (
          <div className="p-10 text-center text-xs text-slate-500">Memuat daftar CAPA...</div>
        ) : filteredCapas.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-900">
              {periodCapas.length === 0
                ? `Belum ada item CAPA untuk ${formatPeriodLabel(selectedPeriod)}`
                : 'Tidak ada item CAPA yang cocok dengan filter'}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Tambahkan temuan manual lewat tombol Tambah CAPA, atau kirim langsung saran perbaikan dari hasil review elemen di Ruang Review / Riwayat.
            </p>
            {periodCapas.length === 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah CAPA Pertama
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 px-5 w-28">Elemen</th>
                  <th className="py-2.5 px-4">Temuan &amp; Rencana Perbaikan</th>
                  <th className="py-2.5 px-4 w-24">Prioritas</th>
                  <th className="py-2.5 px-4 w-44">PIC &amp; Tenggat</th>
                  <th className="py-2.5 px-4 w-36">Status</th>
                  <th className="py-2.5 px-5 w-32 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs align-top">
                {filteredCapas.map((item) => {
                  const overdue = isCapaOverdue(item);
                  const meta = CAPA_STATUS_META[item.status];
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          {item.elementCode}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          {item.auditPeriod}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 max-w-md space-y-1">
                        <div className="font-semibold text-slate-900 leading-snug">
                          {item.issue}
                        </div>
                        {item.actionPlan && (
                          <p className="text-[12px] text-slate-600 line-clamp-2 leading-relaxed">
                            {item.actionPlan}
                          </p>
                        )}
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {item.artifactNeeded && (
                            <span className="truncate max-w-[260px]" title={item.artifactNeeded}>
                              Artefak: {item.artifactNeeded}
                            </span>
                          )}
                          {item.updatedByEmail && (
                            <>
                              {item.artifactNeeded && <span aria-hidden="true">·</span>}
                              <span>Update: {item.updatedByEmail.split('@')[0]}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className={getPriorityTextClass(item.priority)}>
                          {item.priority}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="text-slate-900 font-medium truncate max-w-[160px]" title={item.pic || 'Belum ditetapkan'}>
                          {item.pic || 'Belum ditetapkan'}
                        </div>
                        <div
                          className={`text-[11px] tabular-nums mt-0.5 flex items-center gap-1 ${
                            overdue ? 'text-rose-700 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          {overdue && <AlertTriangle className="w-3 h-3 shrink-0" />}
                          <span>
                            {item.dueDate ? formatShortDate(item.dueDate) : 'Tanpa tenggat'}
                            {overdue ? ' (Lewat)' : ''}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <select
                          value={item.status}
                          disabled={savingRowId === item.id}
                          onChange={(e) =>
                            void handleQuickStatusChange(item, e.target.value as CapaStatus)
                          }
                          aria-label={`Ubah status CAPA ${item.elementCode}`}
                          className={`text-xs font-semibold border rounded-md px-2 py-1 focus:outline-none cursor-pointer disabled:opacity-50 ${meta.textClass} ${meta.bgClass} ${meta.borderClass}`}
                        >
                          {CAPA_STATUS_ORDER.map((s) => (
                            <option key={s} value={s} className="text-slate-900 bg-white">
                              {CAPA_STATUS_META[s].label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {confirmDeleteId === item.id ? (
                          <span className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                await onDeleteCapa(item.id);
                                setConfirmDeleteId(null);
                                showToast('ok', `CAPA ${item.elementCode} dihapus.`);
                              }}
                              className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer"
                            >
                              Hapus
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Batal
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="Edit detail & bukti verifikasi"
                              aria-label={`Edit CAPA ${item.elementCode}`}
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <ClipboardEdit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenElement(item.elementId)}
                              title={`Buka elemen ${item.elementCode}`}
                              aria-label={`Buka elemen ${item.elementCode}`}
                              className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              title="Hapus CAPA"
                              aria-label={`Hapus CAPA ${item.elementCode}`}
                              className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Create / Edit Modal */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={modalMode === 'create' ? 'Tambah CAPA baru' : 'Edit detail CAPA'}
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="sticky top-0 bg-white px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {modalMode === 'create'
                    ? 'Tambah Item CAPA Baru'
                    : `Detail & Tindak Lanjut · Elemen ${editingItem?.elementCode ?? ''}`}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Lengkapi rencana perbaikan, penanggung jawab (PIC), target tanggal, dan bukti penyelesaian.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Tutup modal CAPA"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                <div className="sm:col-span-6">
                  <label className="block font-semibold text-slate-700 mb-1">Elemen SMK2</label>
                  {modalMode === 'create' ? (
                    <select
                      value={form.elementId}
                      onChange={(e) => setForm((f) => ({ ...f, elementId: e.target.value }))}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600"
                    >
                      {elements.map((el) => (
                        <option key={el.elementId} value={el.elementId}>
                          {el.code} — {el.title}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-medium">
                      {editingItem?.elementCode} — {editingItem?.elementTitle}
                    </div>
                  )}
                </div>

                <div className="sm:col-span-3">
                  <label className="block font-semibold text-slate-700 mb-1">Periode Audit</label>
                  <select
                    value={form.auditPeriod}
                    onChange={(e) => setForm((f) => ({ ...f, auditPeriod: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600 tabular-nums"
                  >
                    {availablePeriods.map((p) => (
                      <option key={p} value={p}>
                        {formatPeriodLabel(p)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block font-semibold text-slate-700 mb-1">Prioritas</label>
                  <select
                    value={form.priority}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, priority: e.target.value as ImprovementPriority }))
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600"
                  >
                    <option value="Tinggi">Tinggi</option>
                    <option value="Sedang">Sedang</option>
                    <option value="Rendah">Rendah</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value as CapaStatus }))
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600"
                  >
                    {CAPA_STATUS_ORDER.map((s) => (
                      <option key={s} value={s}>
                        {CAPA_STATUS_META[s].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Penanggung Jawab (PIC)
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    value={form.pic}
                    onChange={(e) => setForm((f) => ({ ...f, pic: e.target.value }))}
                    placeholder="cth: Tim K3L / Supervisor Operasi"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Target Selesai</label>
                  <input
                    type="date"
                    value={form.dueDate}
                    onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600 tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Temuan / Masalah <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={form.issue}
                  onChange={(e) => setForm((f) => ({ ...f, issue: e.target.value }))}
                  placeholder="Ringkasan ketidaksesuaian atau kekurangan bukti yang ditemukan..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 leading-relaxed focus:outline-none focus:border-red-600 resize-y"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Rencana Tindakan Perbaikan / Pencegahan
                </label>
                <textarea
                  rows={3}
                  maxLength={1200}
                  value={form.actionPlan}
                  onChange={(e) => setForm((f) => ({ ...f, actionPlan: e.target.value }))}
                  placeholder="Langkah konkret yang akan dilakukan untuk menutup temuan..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 leading-relaxed focus:outline-none focus:border-red-600 resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Artefak Wajib</label>
                  <input
                    type="text"
                    maxLength={300}
                    value={form.artifactNeeded}
                    onChange={(e) => setForm((f) => ({ ...f, artifactNeeded: e.target.value }))}
                    placeholder="cth: SK PJBU bertanda tangan basah"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Kriteria Keberterimaan
                  </label>
                  <input
                    type="text"
                    maxLength={400}
                    value={form.acceptanceCriteria}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, acceptanceCriteria: e.target.value }))
                    }
                    placeholder="cth: Dokumen sah & dipublikasikan internal"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-red-600"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Catatan Bukti Penyelesaian / Verifikasi (tautan Drive, no. dokumen, hasil cek)
                </label>
                <textarea
                  rows={2}
                  maxLength={1200}
                  value={form.evidenceNote}
                  onChange={(e) => setForm((f) => ({ ...f, evidenceNote: e.target.value }))}
                  placeholder="cth: Sudah diperbaiki pada revisi v2 (SK No. 014/K3L/2026), tautan Google Drive..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 leading-relaxed focus:outline-none focus:border-red-600 resize-y"
                />
              </div>

              {modalError && (
                <div className="flex items-center gap-2 text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}
            </div>

            <div className="sticky bottom-0 bg-slate-50 px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmittingModal}
                onClick={() => void handleSubmitModal()}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {isSubmittingModal
                  ? 'Menyimpan...'
                  : modalMode === 'create'
                  ? 'Simpan CAPA'
                  : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
