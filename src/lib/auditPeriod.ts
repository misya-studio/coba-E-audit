import type {
  CapaDraftInput,
  CapaItem,
  CapaStatus,
  ImprovementPriority,
  SavedReviewRecord,
  Smk2Element,
} from '../types/smk2.ts';

export const DEFAULT_AUDIT_PERIODS = ['2025', '2026', '2027'] as const;

/** Existing/legacy records without an explicit auditPeriod belong to 2026. */
export const LEGACY_AUDIT_PERIOD = '2026';

export const AUDIT_PERIOD_REGEX = /^[0-9]{4}(-[A-Za-z0-9]{1,8})?$/;

export const DUE_DATE_REGEX = /^$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export function getCurrentAuditYear(): string {
  const year = new Date().getFullYear();
  return String(Math.max(2024, Math.min(2035, year)));
}

export function normalizeAuditPeriod(value: string | undefined | null): string {
  const trimmed = String(value ?? '').trim();
  if (trimmed && AUDIT_PERIOD_REGEX.test(trimmed)) {
    return trimmed;
  }
  return LEGACY_AUDIT_PERIOD;
}

export function getReviewPeriod(review: SavedReviewRecord): string {
  return normalizeAuditPeriod(review.auditPeriod);
}

export function formatPeriodLabel(period: string): string {
  if (period === 'ALL') return 'Semua Periode';
  return `Audit ${period}`;
}

export function collectAvailablePeriods(
  reviews: SavedReviewRecord[],
  capas: CapaItem[],
  customPeriods: string[] = []
): string[] {
  const set = new Set<string>(DEFAULT_AUDIT_PERIODS);
  set.add(LEGACY_AUDIT_PERIOD);
  set.add(getCurrentAuditYear());
  for (const p of customPeriods) {
    if (AUDIT_PERIOD_REGEX.test(p)) set.add(p);
  }
  for (const r of reviews) {
    set.add(getReviewPeriod(r));
  }
  for (const c of capas) {
    if (c.auditPeriod && AUDIT_PERIOD_REGEX.test(c.auditPeriod)) {
      set.add(c.auditPeriod);
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function isCapaOverdue(item: CapaItem): boolean {
  if (!item.dueDate || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(item.dueDate)) return false;
  if (item.status === 'verified' || item.status === 'closed') return false;
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const d = String(today.getDate()).padStart(2, '0');
  return item.dueDate < `${y}-${m}-${d}`;
}

export const CAPA_STATUS_META: Record<
  CapaStatus,
  { label: string; textClass: string; bgClass: string; borderClass: string; chartColor: string }
> = {
  open: {
    label: 'Open',
    textClass: 'text-rose-700',
    bgClass: 'bg-rose-50',
    borderClass: 'border-rose-200',
    chartColor: '#DC2626',
  },
  in_progress: {
    label: 'Dikerjakan',
    textClass: 'text-amber-700',
    bgClass: 'bg-amber-50',
    borderClass: 'border-amber-200',
    chartColor: '#D97706',
  },
  verified: {
    label: 'Terverifikasi',
    textClass: 'text-sky-700',
    bgClass: 'bg-sky-50',
    borderClass: 'border-sky-200',
    chartColor: '#0284C7',
  },
  closed: {
    label: 'Selesai',
    textClass: 'text-emerald-700',
    bgClass: 'bg-emerald-50',
    borderClass: 'border-emerald-200',
    chartColor: '#16A34A',
  },
};

export const CAPA_STATUS_ORDER: CapaStatus[] = ['open', 'in_progress', 'verified', 'closed'];

function getReviewTimestamp(r: SavedReviewRecord): number {
  const t = r.createdAt instanceof Date ? r.createdAt.getTime() : new Date(r.createdAt).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * Returns the latest review per element within the selected period.
 * When period === 'ALL', returns the latest review per (elementId, auditPeriod) pair.
 */
export function getLatestReviewsByElementForPeriod(
  reviews: SavedReviewRecord[],
  period: string
): SavedReviewRecord[] {
  const latestMap = new Map<string, SavedReviewRecord>();

  for (const r of reviews) {
    const rPeriod = getReviewPeriod(r);
    if (period !== 'ALL' && rPeriod !== period) continue;
    const key = period === 'ALL' ? `${rPeriod}::${r.elementId}` : r.elementId;
    const prev = latestMap.get(key);
    if (!prev || getReviewTimestamp(r) > getReviewTimestamp(prev)) {
      latestMap.set(key, r);
    }
  }

  return Array.from(latestMap.values());
}

/**
 * Returns a view of the 97 elements whose lastScore/lastPercentage/lastStatus
 * reflects the selected auditPeriod (or all periods when period === 'ALL').
 * Legacy scores without loaded review docs strictly belong to LEGACY_AUDIT_PERIOD ('2026').
 */
export function resolveElementsForPeriod(
  elements: Smk2Element[],
  reviews: SavedReviewRecord[],
  period: string
): Smk2Element[] {
  const latestByElement = new Map<string, SavedReviewRecord>();
  const elementsWithAnyLoadedReview = new Set<string>();

  for (const r of reviews) {
    elementsWithAnyLoadedReview.add(r.elementId);
    if (period !== 'ALL' && getReviewPeriod(r) !== period) continue;
    const prev = latestByElement.get(r.elementId);
    if (!prev || getReviewTimestamp(r) > getReviewTimestamp(prev)) {
      latestByElement.set(r.elementId, r);
    }
  }

  return elements.map((el) => {
    const matched = latestByElement.get(el.elementId);
    if (matched) {
      return {
        ...el,
        lastScore: matched.estimatedScore,
        lastPercentage: matched.percentage,
        lastStatus: matched.complianceLabel,
        lastReviewedAt: matched.createdAt,
      };
    }

    if (period === 'ALL') {
      return el;
    }

    // Legacy fallback scores stored directly on element docs belong to 2026
    // unless loaded reviews prove this element only has reviews in another period.
    if (period === LEGACY_AUDIT_PERIOD && !elementsWithAnyLoadedReview.has(el.elementId)) {
      return el;
    }

    return {
      ...el,
      lastScore: undefined,
      lastPercentage: undefined,
      lastStatus: undefined,
      lastReviewedAt: null,
    };
  });
}

export function buildCapaDedupKey(elementId: string, issue: string, auditPeriod: string): string {
  return `${auditPeriod}::${elementId}::${issue.trim().toLowerCase().slice(0, 120)}`;
}

function clampText(value: string | undefined | null, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

function normalizePriority(value: string | undefined | null): ImprovementPriority {
  if (value === 'Tinggi' || value === 'Sedang' || value === 'Rendah') return value;
  return 'Sedang';
}

/**
 * Extracts CAPA drafts from both criticalDeficiencies and improvements of a review record,
 * clamped strictly to Firestore security rule limits.
 */
export function extractFindingsFromReview(review: SavedReviewRecord): CapaDraftInput[] {
  const auditPeriod = getReviewPeriod(review);
  const elementTitle = clampText(review.elementTitle || `Elemen ${review.elementCode}`, 180) || `Elemen ${review.elementCode}`;
  const sourceReviewId = clampText(review.id, 128);
  const seen = new Set<string>();
  const drafts: CapaDraftInput[] = [];

  for (const def of review.criticalDeficiencies ?? []) {
    const rawIssue = (def.title || def.detail || '').trim();
    if (!rawIssue) continue;
    const issue = clampText(`[Kritis] ${rawIssue}`, 500);
    const dedupKey = buildCapaDedupKey(review.elementId, issue, auditPeriod);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const actionLines = [
      def.detail?.trim(),
      def.tierImpact?.trim() ? `Dampak predikat: ${def.tierImpact.trim()}` : '',
    ].filter(Boolean);

    drafts.push({
      elementId: review.elementId,
      elementCode: review.elementCode,
      elementGroup: review.elementGroup,
      elementTitle,
      auditPeriod,
      sourceReviewId,
      priority: 'Tinggi',
      status: 'open',
      issue,
      actionPlan: clampText(actionLines.join('\n') || 'Lakukan perbaikan segera untuk menutup temuan kritis.', 1200),
      artifactNeeded: '',
      pic: '',
      acceptanceCriteria: clampText('Temuan kritis ditutup dan tidak lagi membatasi predikat.', 400),
      dueDate: '',
      evidenceNote: '',
    });
  }

  for (const imp of review.improvements ?? []) {
    const issue = clampText(imp.issue, 500);
    if (!issue) continue;
    const dedupKey = buildCapaDedupKey(review.elementId, issue, auditPeriod);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    drafts.push({
      elementId: review.elementId,
      elementCode: review.elementCode,
      elementGroup: review.elementGroup,
      elementTitle,
      auditPeriod,
      sourceReviewId,
      priority: normalizePriority(imp.priority),
      status: 'open',
      issue,
      actionPlan: clampText(imp.suggestion, 1200),
      artifactNeeded: clampText(imp.artifactNeeded, 300),
      pic: clampText(imp.ownerRole, 160),
      acceptanceCriteria: clampText(imp.acceptanceCriteria, 400),
      dueDate: '',
      evidenceNote: '',
    });
  }

  return drafts;
}

export function escapeCsvCell(value: string | number | undefined | null): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
