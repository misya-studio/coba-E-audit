import { ArrowLeft, Download, Eye, Loader2, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatScoreValue, GROUP_ORDER } from '../data/elements.ts';
import {
  downloadTextFile,
  escapeCsvCell,
  formatPeriodLabel,
  getReviewPeriod,
} from '../lib/auditPeriod.ts';
import type {
  ElementGroup,
  ImprovementItem,
  SavedReviewRecord,
  Smk2GroupMeta,
} from '../types/smk2.ts';
import { AuditPeriodSelector } from './AuditPeriodSelector.tsx';
import { ReviewResultView } from './ReviewResultView.tsx';

interface HistoryViewProps {
  reviews: SavedReviewRecord[];
  groups: Smk2GroupMeta[];
  availablePeriods: string[];
  selectedPeriod: string;
  onChangePeriod: (period: string) => void;
  onAddPeriod: (period: string) => void;
  isLoading: boolean;
  isAuthenticated: boolean;
  hasMoreReviews: boolean;
  isLoadingMoreReviews: boolean;
  totalReviewsCount: number | null;
  onLoadMoreReviews: () => void;
  getExistingCapaIssuesForElement: (elementId: string, auditPeriod: string) => Set<string>;
  onAddCapaFromReview: (review: SavedReviewRecord, imp: ImprovementItem) => Promise<void>;
  onAddAllCapasFromReview: (review: SavedReviewRecord, imps: ImprovementItem[]) => Promise<number>;
  onDeleteReview: (reviewId: string) => Promise<void>;
  onSignInPrompt: () => void;
}

function formatDateId(date: Date | string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function HistoryView({
  reviews,
  groups,
  availablePeriods,
  selectedPeriod,
  onChangePeriod,
  onAddPeriod,
  isLoading,
  isAuthenticated,
  hasMoreReviews,
  isLoadingMoreReviews,
  totalReviewsCount,
  onLoadMoreReviews,
  getExistingCapaIssuesForElement,
  onAddCapaFromReview,
  onAddAllCapasFromReview,
  onDeleteReview,
  onSignInPrompt,
}: HistoryViewProps) {
  const [groupFilter, setGroupFilter] = useState<'ALL' | ElementGroup>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const groupLabelMap = useMemo(() => {
    const map = new Map<ElementGroup, string>();
    groups.forEach((g) => map.set(g.groupId, g.label));
    return map;
  }, [groups]);

  const filteredReviews = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reviews.filter((r) => {
      if (selectedPeriod !== 'ALL' && getReviewPeriod(r) !== selectedPeriod) return false;
      if (groupFilter !== 'ALL' && r.elementGroup !== groupFilter) return false;
      if (q) {
        return (
          r.elementCode.toLowerCase().includes(q) ||
          r.elementTitle.toLowerCase().includes(q) ||
          r.executiveSummary.toLowerCase().includes(q) ||
          r.attachmentName.toLowerCase().includes(q) ||
          (r.reviewedByEmail ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [reviews, selectedPeriod, groupFilter, searchQuery]);

  const selectedReview = reviews.find((r) => r.id === selectedReviewId) ?? null;

  const handleExportCsv = () => {
    const header = [
      'waktu',
      'periode',
      'kode_elemen',
      'kelompok',
      'judul_elemen',
      'skor_estimasi',
      'skor_maks',
      'persentase',
      'kesesuaian',
      'lampiran',
      'pereview',
    ];
    const lines = [
      header.join(','),
      ...filteredReviews.map((r) =>
        [
          escapeCsvCell(formatDateId(r.createdAt)),
          escapeCsvCell(getReviewPeriod(r)),
          escapeCsvCell(r.elementCode),
          escapeCsvCell(r.elementGroup),
          escapeCsvCell(r.elementTitle),
          escapeCsvCell(r.estimatedScore),
          escapeCsvCell(r.maxScore),
          escapeCsvCell(r.percentage),
          escapeCsvCell(r.complianceLabel),
          escapeCsvCell(r.attachmentName),
          escapeCsvCell(r.reviewedByEmail ?? ''),
        ].join(',')
      ),
    ];
    const suffix = selectedPeriod === 'ALL' ? 'semua-periode' : selectedPeriod;
    downloadTextFile(
      `riwayat-review-smk2-${suffix}.csv`,
      lines.join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  if (selectedReview) {
    const reviewPeriod = getReviewPeriod(selectedReview);
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-5">
        <button
          type="button"
          onClick={() => setSelectedReviewId(null)}
          className="no-print inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Kembali ke daftar riwayat
        </button>

        <ReviewResultView
          elementCode={selectedReview.elementCode}
          elementTitle={selectedReview.elementTitle}
          groupLabel={groupLabelMap.get(selectedReview.elementGroup) ?? `Kelompok ${selectedReview.elementGroup}`}
          maxScore={selectedReview.maxScore}
          result={selectedReview}
          reviewedAtLabel={formatDateId(selectedReview.createdAt)}
          attachmentName={selectedReview.attachmentName}
          auditPeriod={reviewPeriod}
          existingCapaIssues={getExistingCapaIssuesForElement(selectedReview.elementId, reviewPeriod)}
          onAddCapa={(imp) => onAddCapaFromReview(selectedReview, imp)}
          onAddAllCapas={(imps) => onAddAllCapasFromReview(selectedReview, imps)}
        />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
      <div className="pb-5 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Riwayat Hasil Review
          </h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Menampilkan {filteredReviews.length} baris dari {reviews.length} riwayat yang dimuat
            {totalReviewsCount !== null ? ` (total ${totalReviewsCount} di server)` : ''}
            {selectedPeriod !== 'ALL' ? ` · ${formatPeriodLabel(selectedPeriod)}` : ''}.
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
            disabled={filteredReviews.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor CSV
          </button>
          {!isAuthenticated && (
            <button
              type="button"
              onClick={onSignInPrompt}
              className="text-xs font-semibold text-red-700 hover:text-red-800 cursor-pointer"
            >
              Masuk Google
            </button>
          )}
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['ALL', ...GROUP_ORDER] as Array<'ALL' | ElementGroup>).map((tab) => {
              const label =
                tab === 'ALL'
                  ? 'Semua komponen (A–E)'
                  : `${tab}. ${groupLabelMap.get(tab) ?? ''}`;
              return (
                <button
                  key={tab}
                  type="button"
                  title={label}
                  onClick={() => setGroupFilter(tab)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    groupFilter === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {tab === 'ALL' ? 'Semua' : tab}
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kode, judul, file, email..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
            />
          </div>
        </div>

        {isLoading ? (
          <div className="p-8 text-center text-xs text-slate-500">Memuat riwayat review...</div>
        ) : filteredReviews.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-800">
              Belum ada riwayat review
            </div>
            <p className="text-xs text-slate-500">
              {hasMoreReviews
                ? 'Tidak ditemukan pada halaman riwayat yang sudah dimuat. Coba muat 100 riwayat berikutnya di bawah.'
                : 'Jalankan analisis pada salah satu dari 97 elemen di Ruang Review untuk menyimpan hasilnya di sini.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/60 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 px-6 w-40">Waktu &amp; Periode</th>
                  <th className="py-2.5 px-4 w-20">Elemen</th>
                  <th className="py-2.5 px-4">Judul &amp; Sumber</th>
                  <th className="py-2.5 px-4 w-28 text-right">Estimasi</th>
                  <th className="py-2.5 px-4 w-36">Kesesuaian</th>
                  <th className="py-2.5 px-6 w-36 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredReviews.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-6 text-slate-500 tabular-nums whitespace-nowrap">
                      <div>{formatDateId(item.createdAt)}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {formatPeriodLabel(getReviewPeriod(item))}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 tabular-nums">
                      {item.elementCode}
                    </td>
                    <td className="py-3 px-4 max-w-sm">
                      <div className="font-medium text-slate-900 truncate">
                        {item.elementTitle}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {item.attachmentName
                          ? item.attachmentName
                          : item.reportSourceType === 'text'
                          ? 'Input teks laporan'
                          : 'Dokumen terlampir'}
                        {item.reviewedByEmail ? ` · ${item.reviewedByEmail.split('@')[0]}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {formatScoreValue(item.estimatedScore)}/{formatScoreValue(item.maxScore)}
                      </div>
                      {typeof item.scaleWeight === 'number' && typeof item.scaleMax === 'number' && (
                        <div className="text-[11px] text-slate-500">
                          Bobot {formatScoreValue(item.scaleWeight)}/{formatScoreValue(item.scaleMax)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {item.complianceLabel}
                      <span className="text-slate-400 ml-1.5 font-mono tabular-nums">
                        ({item.percentage}%)
                      </span>
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      {confirmDeleteId === item.id ? (
                        <span className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteReview(item.id);
                              setConfirmDeleteId(null);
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
                        <span className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setSelectedReviewId(item.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 hover:text-red-700 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Lihat
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="text-slate-400 hover:text-rose-700 cursor-pointer"
                            aria-label={`Hapus riwayat ${item.elementCode}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination footer beyond 100 records */}
        {(hasMoreReviews || reviews.length >= 100) && (
          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-slate-600 tabular-nums">
              {reviews.length} riwayat telah dimuat
              {totalReviewsCount !== null ? ` dari total ${totalReviewsCount} riwayat di cloud` : ''}.
              {!hasMoreReviews && ' Seluruh riwayat sudah ditampilkan.'}
            </span>
            {hasMoreReviews && (
              <button
                type="button"
                disabled={isLoadingMoreReviews}
                onClick={onLoadMoreReviews}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {isLoadingMoreReviews && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {isLoadingMoreReviews ? 'Memuat...' : 'Muat 100 Riwayat Berikutnya'}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
