import { AlertTriangle, Download, ExternalLink, Loader2 } from 'lucide-react';
import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatScoreValue, GROUP_ORDER, roundScore, TOTAL_ELEMENTS } from '../data/elements.ts';
import {
  CAPA_STATUS_META,
  downloadTextFile,
  escapeCsvCell,
  formatPeriodLabel,
  getReviewPeriod,
  isCapaOverdue,
  resolveElementsForPeriod,
} from '../lib/auditPeriod.ts';
import type {
  CapaItem,
  ElementGroup,
  SavedReviewRecord,
  Smk2Element,
  Smk2GroupMeta,
} from '../types/smk2.ts';
import { AuditPeriodSelector } from './AuditPeriodSelector.tsx';

interface AnalyticsDashboardViewProps {
  elements: Smk2Element[];
  groups: Smk2GroupMeta[];
  reviews: SavedReviewRecord[];
  capas: CapaItem[];
  availablePeriods: string[];
  selectedPeriod: string;
  onChangePeriod: (period: string) => void;
  onAddPeriod: (period: string) => void;
  hasMoreReviews: boolean;
  isLoadingMoreReviews: boolean;
  totalReviewsCount: number | null;
  onLoadMoreReviews: () => void;
  onOpenElement: (elementId: string) => void;
  onOpenCapaTracker: () => void;
}

const COMPLIANCE_COLORS = {
  compliant: '#16A34A',
  moderate: '#D97706',
  low: '#DC2626',
  unreviewed: '#CBD5E1',
};

function getGroupBarColor(pct: number, hasReviewed: boolean): string {
  if (!hasReviewed) return '#CBD5E1';
  if (pct >= 75) return '#16A34A';
  if (pct >= 60) return '#D97706';
  return '#DC2626';
}

export function AnalyticsDashboardView({
  elements,
  groups,
  reviews,
  capas,
  availablePeriods,
  selectedPeriod,
  onChangePeriod,
  onAddPeriod,
  hasMoreReviews,
  isLoadingMoreReviews,
  totalReviewsCount,
  onLoadMoreReviews,
  onOpenElement,
  onOpenCapaTracker,
}: AnalyticsDashboardViewProps) {
  const periodReviews = useMemo(() => {
    if (selectedPeriod === 'ALL') return reviews;
    return reviews.filter((r) => getReviewPeriod(r) === selectedPeriod);
  }, [reviews, selectedPeriod]);

  const periodCapas = useMemo(() => {
    if (selectedPeriod === 'ALL') return capas;
    return capas.filter((c) => c.auditPeriod === selectedPeriod);
  }, [capas, selectedPeriod]);

  const periodElements = useMemo(
    () => resolveElementsForPeriod(elements, reviews, selectedPeriod),
    [elements, reviews, selectedPeriod]
  );

  const groupLabelMap = useMemo(() => {
    const map = new Map<ElementGroup, string>();
    groups.forEach((g) => map.set(g.groupId, g.label));
    return map;
  }, [groups]);

  // Latest review per element within active period (for critical deficiencies count)
  const latestReviewMap = useMemo(() => {
    const map = new Map<string, SavedReviewRecord>();
    for (const r of periodReviews) {
      const prev = map.get(r.elementId);
      const rTime = r.createdAt instanceof Date ? r.createdAt.getTime() : new Date(r.createdAt).getTime();
      const pTime = prev
        ? prev.createdAt instanceof Date
          ? prev.createdAt.getTime()
          : new Date(prev.createdAt).getTime()
        : -Infinity;
      if (!prev || (Number.isFinite(rTime) && rTime > pTime)) {
        map.set(r.elementId, r);
      }
    }
    return map;
  }, [periodReviews]);

  const kpis = useMemo(() => {
    let reviewed = 0;
    let totalMaxReviewed = 0;
    let totalEstimated = 0;
    let compliant = 0;
    let moderate = 0;
    let low = 0;
    let criticalElements = 0;

    for (const el of periodElements) {
      if (typeof el.lastScore === 'number') {
        reviewed += 1;
        totalMaxReviewed += el.maxScore;
        totalEstimated += el.lastScore;
        const pct = el.lastPercentage ?? (el.maxScore > 0 ? (el.lastScore / el.maxScore) * 100 : 0);
        if (pct >= 75) compliant += 1;
        else if (pct >= 60) moderate += 1;
        else low += 1;

        const latest = latestReviewMap.get(el.elementId);
        if (latest && (latest.tierCapped || (latest.criticalDeficiencies?.length ?? 0) > 0)) {
          criticalElements += 1;
        }
      }
    }

    const overallPct =
      totalMaxReviewed > 0 ? Math.round((totalEstimated / totalMaxReviewed) * 1000) / 10 : 0;

    const capaTotal = periodCapas.length;
    const capaDone = periodCapas.filter((c) => c.status === 'verified' || c.status === 'closed').length;
    const capaOpen = periodCapas.filter((c) => c.status === 'open').length;
    const capaOverdue = periodCapas.filter((c) => isCapaOverdue(c)).length;
    const capaPct = capaTotal > 0 ? Math.round((capaDone / capaTotal) * 1000) / 10 : 0;

    return {
      reviewed,
      unreviewed: TOTAL_ELEMENTS - reviewed,
      totalMaxReviewed: roundScore(totalMaxReviewed),
      totalEstimated: roundScore(totalEstimated),
      overallPct,
      compliant,
      moderate,
      low,
      criticalElements,
      capaTotal,
      capaDone,
      capaOpen,
      capaOverdue,
      capaPct,
    };
  }, [periodElements, periodCapas, latestReviewMap]);

  const groupChartData = useMemo(() => {
    return GROUP_ORDER.map((gid) => {
      const items = periodElements.filter((e) => e.group === gid);
      const reviewedItems = items.filter((e) => typeof e.lastScore === 'number');
      const maxReviewed = reviewedItems.reduce((sum, e) => sum + e.maxScore, 0);
      const scoreSum = reviewedItems.reduce((sum, e) => sum + (e.lastScore ?? 0), 0);
      const pct = maxReviewed > 0 ? Math.round((scoreSum / maxReviewed) * 1000) / 10 : 0;
      return {
        group: gid,
        fullLabel: groupLabelMap.get(gid) ?? `Kelompok ${gid}`,
        pct,
        reviewed: reviewedItems.length,
        total: items.length,
        scoreSum: roundScore(scoreSum),
        maxReviewed: roundScore(maxReviewed),
      };
    });
  }, [periodElements, groupLabelMap]);

  const statusDonutData = useMemo(() => {
    return [
      { name: 'Sesuai (≥75%)', value: kpis.compliant, color: COMPLIANCE_COLORS.compliant },
      { name: 'Cukup (60–74%)', value: kpis.moderate, color: COMPLIANCE_COLORS.moderate },
      { name: 'Kurang (<60%)', value: kpis.low, color: COMPLIANCE_COLORS.low },
      { name: 'Belum Direview', value: kpis.unreviewed, color: COMPLIANCE_COLORS.unreviewed },
    ].filter((d) => d.value > 0);
  }, [kpis]);

  const trendData = useMemo(() => {
    const bucketMap = new Map<string, { label: string; sortKey: string; sum: number; count: number }>();
    for (const r of periodReviews) {
      const d = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const key = `${y}-${m}`;
      const label = new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(d);
      const existing = bucketMap.get(key) ?? { label, sortKey: key, sum: 0, count: 0 };
      existing.sum += Number(r.percentage ?? 0);
      existing.count += 1;
      bucketMap.set(key, existing);
    }
    return Array.from(bucketMap.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .map((b) => ({
        month: b.label,
        avgPct: b.count > 0 ? Math.round((b.sum / b.count) * 10) / 10 : 0,
        reviews: b.count,
      }));
  }, [periodReviews]);

  const capaByGroupData = useMemo(() => {
    return GROUP_ORDER.map((gid) => {
      const items = periodCapas.filter((c) => c.elementGroup === gid);
      return {
        group: gid,
        open: items.filter((c) => c.status === 'open').length,
        in_progress: items.filter((c) => c.status === 'in_progress').length,
        verified: items.filter((c) => c.status === 'verified').length,
        closed: items.filter((c) => c.status === 'closed').length,
      };
    });
  }, [periodCapas]);

  const lowestElements = useMemo(() => {
    return periodElements
      .filter((e) => typeof e.lastScore === 'number')
      .map((e) => ({
        ...e,
        pct: e.lastPercentage ?? (e.maxScore > 0 ? Math.round(((e.lastScore ?? 0) / e.maxScore) * 1000) / 10 : 0),
        openCapaCount: periodCapas.filter(
          (c) => c.elementId === e.elementId && c.status !== 'closed' && c.status !== 'verified'
        ).length,
      }))
      .sort((a, b) => a.pct - b.pct)
      .slice(0, 10);
  }, [periodElements, periodCapas]);

  const handleExportSummaryCsv = () => {
    const header = [
      'kelompok',
      'nama_kelompok',
      'elemen_direview',
      'total_elemen',
      'estimasi_skor',
      'skor_maks_terreview',
      'persentase_kepatuhan',
    ];
    const lines = [
      header.join(','),
      ...groupChartData.map((g) =>
        [
          escapeCsvCell(g.group),
          escapeCsvCell(g.fullLabel),
          escapeCsvCell(g.reviewed),
          escapeCsvCell(g.total),
          escapeCsvCell(g.scoreSum),
          escapeCsvCell(g.maxReviewed),
          escapeCsvCell(g.pct),
        ].join(',')
      ),
    ];
    const suffix = selectedPeriod === 'ALL' ? 'semua-periode' : selectedPeriod;
    downloadTextFile(
      `analitik-smk2-ipp-kalteng-1-${suffix}.csv`,
      lines.join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <div className="pb-5 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Dashboard Grafik Analitik
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Visualisasi kepatuhan 97 elemen SMK2, tren skor audit, temuan kritis, dan progres penyelesaian CAPA.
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
            onClick={handleExportSummaryCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor CSV
          </button>
        </div>
      </div>

      {/* Notice when older history pages exist */}
      {hasMoreReviews && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
            <span className="tabular-nums">
              Grafik saat ini dihitung dari{' '}
              <strong>{reviews.length}</strong>
              {totalReviewsCount !== null ? ` dari total ${totalReviewsCount}` : '+'} riwayat review terbaru yang telah dimuat.
            </span>
          </div>
          <button
            type="button"
            disabled={isLoadingMoreReviews}
            onClick={onLoadMoreReviews}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg font-semibold text-amber-900 cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {isLoadingMoreReviews && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Muat 100 Riwayat Berikutnya
          </button>
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Rata-rata Kepatuhan</div>
          <div className="text-3xl font-semibold font-mono tabular-nums text-red-700 mt-1">
            {kpis.reviewed > 0 ? `${kpis.overallPct}%` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.reviewed > 0
              ? `${formatScoreValue(kpis.totalEstimated)} / ${formatScoreValue(kpis.totalMaxReviewed)}`
              : formatPeriodLabel(selectedPeriod)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Cakupan Review</div>
          <div className="text-3xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {kpis.reviewed}
            <span className="text-base text-slate-400 font-normal">/{TOTAL_ELEMENTS}</span>
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {Math.round((kpis.reviewed / TOTAL_ELEMENTS) * 100)}% elemen sudah dinilai
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Elemen dengan Temuan Kritis</div>
          <div
            className={`text-3xl font-semibold font-mono tabular-nums mt-1 ${
              kpis.criticalElements > 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {kpis.criticalElements}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {kpis.criticalElements > 0 ? 'Predikat dibatasi temuan' : 'Tidak ada pembatas predikat'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Penyelesaian CAPA</div>
          <div className="text-3xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
            {kpis.capaTotal > 0 ? `${kpis.capaPct}%` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {kpis.capaDone}/{kpis.capaTotal} selesai
            {kpis.capaOverdue > 0 ? ` · ${kpis.capaOverdue} lewat tenggat` : ''}
          </div>
        </div>
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Capaian Skor per Kelompok (A–E)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Persentase skor elemen yang telah direview dibanding target kepatuhan 75%.
              </p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {formatPeriodLabel(selectedPeriod)}
            </span>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={groupChartData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="group"
                  tick={{ fill: '#334155', fontSize: 12, fontWeight: 600 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#F8FAFC' }}
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                  formatter={(value: unknown, _name, item) => {
                    const p = item?.payload as { reviewed: number; total: number; scoreSum: number; maxReviewed: number };
                    return [
                      p.reviewed > 0
                        ? `${Number(value)}% (${p.scoreSum}/${p.maxReviewed} · ${p.reviewed}/${p.total} elemen)`
                        : `Belum direview (0/${p.total} elemen)`,
                      'Capaian',
                    ];
                  }}
                  labelFormatter={(label, payload) => {
                    const full = payload?.[0]?.payload?.fullLabel;
                    return full ? `Kelompok ${label} — ${full}` : `Kelompok ${label}`;
                  }}
                />
                <ReferenceLine
                  y={75}
                  stroke="#0F172A"
                  strokeDasharray="4 4"
                  label={{ value: 'Target 75%', position: 'insideTopRight', fill: '#0F172A', fontSize: 10 }}
                />
                <Bar dataKey="pct" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {groupChartData.map((entry) => (
                    <Cell
                      key={entry.group}
                      fill={getGroupBarColor(entry.pct, entry.reviewed > 0)}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Distribusi Kepatuhan 97 Elemen
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pengelompokan status hasil review terakhir di {formatPeriodLabel(selectedPeriod).toLowerCase()}.
            </p>
          </div>

          <div className="h-56 w-full relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={statusDonutData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {statusDonutData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} stroke="none" />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                  formatter={(val: unknown, name) => [
                    `${Number(val)} elemen (${Math.round((Number(val) / TOTAL_ELEMENTS) * 100)}%)`,
                    String(name),
                  ]}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                {kpis.reviewed}
              </span>
              <span className="text-[11px] text-slate-500">dari {TOTAL_ELEMENTS}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-3 border-t border-slate-100 text-xs tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-slate-600">
                <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ background: COMPLIANCE_COLORS.compliant }} />
                Sesuai (≥75%)
              </span>
              <span className="font-mono font-semibold text-slate-900">{kpis.compliant}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-slate-600">
                <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ background: COMPLIANCE_COLORS.moderate }} />
                Cukup (60–74%)
              </span>
              <span className="font-mono font-semibold text-slate-900">{kpis.moderate}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-slate-600">
                <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ background: COMPLIANCE_COLORS.low }} />
                Kurang (&lt;60%)
              </span>
              <span className="font-mono font-semibold text-slate-900">{kpis.low}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-slate-600">
                <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ background: COMPLIANCE_COLORS.unreviewed }} />
                Belum Direview
              </span>
              <span className="font-mono font-semibold text-slate-900">{kpis.unreviewed}</span>
            </div>
          </div>
        </section>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Tren Rata-rata Skor Review
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pergerakan rata-rata persentase skor review per bulan ({periodReviews.length} sesi review).
            </p>
          </div>

          {trendData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500 text-center border border-dashed border-slate-200 rounded-lg">
              Belum ada data review pada periode ini untuk menampilkan grafik tren.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                  <defs>
                    <linearGradient id="scoreTrendFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#B91C1C" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#B91C1C" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ fill: '#475569', fontSize: 11 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 10,
                      border: '1px solid #E2E8F0',
                      fontSize: 12,
                    }}
                    formatter={(value: unknown, _name, item) => {
                      const count = item?.payload?.reviews ?? 0;
                      return [`${Number(value)}% (${count} review)`, 'Rata-rata skor'];
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="avgPct"
                    stroke="#B91C1C"
                    strokeWidth={2.5}
                    fill="url(#scoreTrendFill)"
                    dot={{ r: 4, fill: '#B91C1C', stroke: '#fff', strokeWidth: 2 }}
                    activeDot={{ r: 6 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Status CAPA per Kelompok (A–E)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Sebaran tindak lanjut temuan audit berdasarkan status penyelesaian.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCapaTracker}
              className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap cursor-pointer"
            >
              Buka CAPA Tracker
            </button>
          </div>

          {periodCapas.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 text-center border border-dashed border-slate-200 rounded-lg px-4">
              <span>Belum ada item CAPA tercatat pada periode ini.</span>
              <button
                type="button"
                onClick={onOpenCapaTracker}
                className="font-semibold text-red-700 hover:underline cursor-pointer"
              >
                Buat atau kirim temuan ke CAPA Tracker
              </button>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={capaByGroupData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="group"
                    tick={{ fill: '#334155', fontSize: 12, fontWeight: 600 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 10,
                      border: '1px solid #E2E8F0',
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar
                    dataKey="open"
                    name={CAPA_STATUS_META.open.label}
                    stackId="capa"
                    fill={CAPA_STATUS_META.open.chartColor}
                    maxBarSize={48}
                  />
                  <Bar
                    dataKey="in_progress"
                    name={CAPA_STATUS_META.in_progress.label}
                    stackId="capa"
                    fill={CAPA_STATUS_META.in_progress.chartColor}
                    maxBarSize={48}
                  />
                  <Bar
                    dataKey="verified"
                    name={CAPA_STATUS_META.verified.label}
                    stackId="capa"
                    fill={CAPA_STATUS_META.verified.chartColor}
                    maxBarSize={48}
                  />
                  <Bar
                    dataKey="closed"
                    name={CAPA_STATUS_META.closed.label}
                    stackId="capa"
                    fill={CAPA_STATUS_META.closed.chartColor}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={48}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      {/* Lowest Scoring Elements Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              10 Elemen Prioritas Perbaikan (Skor Terendah)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Fokuskan tindak lanjut audit pada elemen dengan persentase capaian terendah.
            </p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {formatPeriodLabel(selectedPeriod)}
          </span>
        </div>

        {lowestElements.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Belum ada elemen yang direview pada periode ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/60 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 px-6 w-24">Kode</th>
                  <th className="py-2.5 px-4">Judul Elemen</th>
                  <th className="py-2.5 px-4 w-28 text-right">Skor</th>
                  <th className="py-2.5 px-4 w-24 text-right">Capaian</th>
                  <th className="py-2.5 px-4 w-32 text-right">CAPA Aktif</th>
                  <th className="py-2.5 px-6 w-28 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {lowestElements.map((el) => (
                  <tr key={el.elementId} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-6 font-mono font-semibold text-slate-900 tabular-nums">
                      {el.code}
                    </td>
                    <td className="py-3 px-4 text-slate-900 font-medium max-w-md truncate">
                      {el.title}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatScoreValue(el.lastScore ?? 0)} / {formatScoreValue(el.maxScore)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                        el.pct >= 75
                          ? 'text-emerald-700'
                          : el.pct >= 60
                          ? 'text-amber-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {el.pct}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {el.openCapaCount > 0 ? `${el.openCapaCount} item` : '—'}
                    </td>
                    <td className="py-3 px-6 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenElement(el.elementId)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 hover:text-red-800 cursor-pointer"
                      >
                        Buka
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
