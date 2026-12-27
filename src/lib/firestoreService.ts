import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type DocumentData,
  type Unsubscribe,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  createDefaultElements,
  DEFAULT_GROUPS,
  FIELD_LIMITS,
  GROUP_ORDER,
  isValidElementIdFormat,
} from '../data/elements.ts';
import type {
  AllowedEmailRecord,
  CapaDraftInput,
  CapaItem,
  CapaStatus,
  CriticalDeficiencyItem,
  ElementGroup,
  ImprovementPriority,
  QualityAspectResult,
  QualityRating,
  ReportSourceType,
  ReviewAnalysisResult,
  SavedReviewRecord,
  ScoringRubricRow,
  Smk2Element,
  Smk2GroupMeta,
  UserRole,
} from '../types/smk2.ts';
import { AUDIT_PERIOD_REGEX, DUE_DATE_REGEX, normalizeAuditPeriod } from './auditPeriod.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';

export const REVIEWS_PAGE_SIZE = 100;
export type ReviewCursorDoc = QueryDocumentSnapshot<DocumentData>;

export const BOOTSTRAP_ADMIN_EMAILS = [
  'smk2.slk@gmail.com',
  'muhamadiqbalsyachjaya@gmail.com',
] as const;

// Primary shared workspace UID (smk2.slk@gmail.com) so every authorized user
// reads and updates the exact same 97 elements, groups, and audit history.
export const SHARED_WORKSPACE_UID = '5roybbKW0mO10EGanBjKTsdhw992';

const EMAIL_DOC_REGEX = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmailAddress(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length >= 5 && normalized.length <= 200 && EMAIL_DOC_REGEX.test(normalized);
}

export function isBootstrapAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = normalizeEmail(email);
  return (BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

function clampMaxScore(val: number): number {
  if (!Number.isFinite(val)) return 1;
  return Math.max(FIELD_LIMITS.maxScoreMin, Math.min(FIELD_LIMITS.maxScoreMax, Number(val)));
}

function sanitizeRubric(rows: unknown): ScoringRubricRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .slice(0, FIELD_LIMITS.rubricRowsMax)
    .map((item) => {
      const r = (item ?? {}) as { weight?: unknown; description?: unknown };
      return {
        weight: clampString(String(r.weight ?? ''), FIELD_LIMITS.rubricWeightMax),
        description: clampString(String(r.description ?? ''), FIELD_LIMITS.rubricDescMax),
      };
    })
    .filter((r) => r.weight.length > 0);
}

export async function syncUserProfile(
  uid: string,
  displayName: string,
  email: string
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const safeDisplayName = clampString(
    displayName || email.split('@')[0] || 'Pengguna',
    FIELD_LIMITS.displayNameMax
  );
  const safeEmail = clampString(email, FIELD_LIMITS.emailMax);

  let exists = false;
  try {
    const existingSnap = await getDoc(ref);
    exists = existingSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  try {
    if (exists) {
      await updateDoc(ref, {
        displayName: safeDisplayName,
        email: safeEmail,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid,
        displayName: safeDisplayName,
        email: safeEmail,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

function mapElementsSnapshot(snapshot: QuerySnapshot<DocumentData>): Smk2Element[] {
  const baseElements = createDefaultElements();
  const elementMap = new Map<string, Smk2Element>(
    baseElements.map((el) => [el.elementId, el])
  );
  snapshot.forEach((docSnap) => {
    const data = docSnap.data();
    const elementId = String(data.elementId ?? docSnap.id);
    const base = elementMap.get(elementId);
    if (!base) return;
    const savedRubric = Array.isArray(data.scoringRubric)
      ? sanitizeRubric(data.scoringRubric)
      : base.scoringRubric;
    elementMap.set(elementId, {
      ...base,
      code: typeof data.code === 'string' && data.code.trim() ? data.code : base.code,
      title: typeof data.title === 'string' && data.title.trim() ? data.title : base.title,
      criteria: typeof data.criteria === 'string' ? data.criteria : base.criteria,
      scoringRubric: savedRubric,
      maxScore: typeof data.maxScore === 'number' ? data.maxScore : base.maxScore,
      lastScore: typeof data.lastScore === 'number' ? data.lastScore : undefined,
      lastPercentage: typeof data.lastPercentage === 'number' ? data.lastPercentage : undefined,
      lastStatus: typeof data.lastStatus === 'string' ? data.lastStatus : undefined,
      lastReviewedAt: toDate(data.lastReviewedAt),
      updatedAt: toDate(data.updatedAt),
      isConfigured:
        (typeof data.criteria === 'string' && data.criteria.trim().length > 0) ||
        base.isConfigured,
    });
  });
  return Array.from(elementMap.values()).sort((a, b) => a.orderIndex - b.orderIndex);
}

function mapGroupsSnapshot(snapshot: QuerySnapshot<DocumentData>): Smk2GroupMeta[] {
  const groupMap = new Map<ElementGroup, Smk2GroupMeta>(
    DEFAULT_GROUPS.map((g) => [g.groupId, { ...g }])
  );
  snapshot.forEach((docSnap) => {
    const data = docSnap.data();
    const gid = data.groupId as ElementGroup;
    if (!GROUP_ORDER.includes(gid)) return;
    const base = groupMap.get(gid);
    if (!base) return;
    groupMap.set(gid, {
      ...base,
      label: typeof data.label === 'string' && data.label.trim() ? data.label : base.label,
    });
  });
  return GROUP_ORDER.map((gid) => groupMap.get(gid)!);
}

export async function fetchUserElementsAndGroups(uid: string): Promise<{
  elements: Smk2Element[];
  groups: Smk2GroupMeta[];
}> {
  let orderedElements = createDefaultElements();
  let orderedGroups = DEFAULT_GROUPS.map((g) => ({ ...g }));

  const elementsPath = `users/${uid}/elements`;
  try {
    const elQuery = query(
      collection(db, elementsPath),
      where('ownerId', '==', uid),
      limit(120)
    );
    const snapshot = await getDocs(elQuery);
    orderedElements = mapElementsSnapshot(snapshot);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, elementsPath);
  }

  const groupsPath = `users/${uid}/groups`;
  try {
    const groupQuery = query(
      collection(db, groupsPath),
      where('ownerId', '==', uid),
      limit(10)
    );
    const groupSnap = await getDocs(groupQuery);
    orderedGroups = mapGroupsSnapshot(groupSnap);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, groupsPath);
  }

  return { elements: orderedElements, groups: orderedGroups };
}

export function subscribeWorkspaceElements(
  uid: string,
  onData: (elements: Smk2Element[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const elementsPath = `users/${uid}/elements`;
  const elQuery = query(
    collection(db, elementsPath),
    where('ownerId', '==', uid),
    limit(120)
  );
  return onSnapshot(
    elQuery,
    (snapshot) => {
      onData(mapElementsSnapshot(snapshot));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, elementsPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeWorkspaceGroups(
  uid: string,
  onData: (groups: Smk2GroupMeta[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const groupsPath = `users/${uid}/groups`;
  const groupQuery = query(
    collection(db, groupsPath),
    where('ownerId', '==', uid),
    limit(10)
  );
  return onSnapshot(
    groupQuery,
    (snapshot) => {
      onData(mapGroupsSnapshot(snapshot));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, groupsPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveElementConfig(
  uid: string,
  element: Smk2Element,
  updates: {
    title: string;
    criteria: string;
    maxScore: number;
    scoringRubric: ScoringRubricRow[];
  }
): Promise<Smk2Element> {
  if (!isValidElementIdFormat(element.elementId)) {
    throw new Error('Format ID elemen tidak valid.');
  }
  const path = `users/${uid}/elements/${element.elementId}`;
  const ref = doc(db, 'users', uid, 'elements', element.elementId);

  const safeTitle = clampString(updates.title, FIELD_LIMITS.titleMax) || `Elemen ${element.code}`;
  const safeCriteria = updates.criteria.slice(0, FIELD_LIMITS.criteriaMax);
  const safeMaxScore = clampMaxScore(updates.maxScore);
  const safeRubric = sanitizeRubric(updates.scoringRubric);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        title: safeTitle,
        criteria: safeCriteria,
        scoringRubric: safeRubric,
        maxScore: safeMaxScore,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        elementId: element.elementId,
        code: element.code,
        group: element.group,
        orderIndex: element.orderIndex,
        title: safeTitle,
        criteria: safeCriteria,
        scoringRubric: safeRubric,
        maxScore: safeMaxScore,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return {
    ...element,
    title: safeTitle,
    criteria: safeCriteria,
    scoringRubric: safeRubric,
    maxScore: safeMaxScore,
    isConfigured: safeCriteria.trim().length > 0,
    updatedAt: new Date(),
  };
}

export async function saveGroupLabel(
  uid: string,
  groupId: ElementGroup,
  label: string
): Promise<string> {
  const safeLabel = clampString(label, FIELD_LIMITS.groupLabelMax) || `Kelompok ${groupId}`;
  const path = `users/${uid}/groups/${groupId}`;
  const ref = doc(db, 'users', uid, 'groups', groupId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        label: safeLabel,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        groupId,
        label: safeLabel,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return safeLabel;
}

export async function saveBatchElementConfigs(
  uid: string,
  elements: Smk2Element[]
): Promise<void> {
  const path = `users/${uid}/elements`;
  try {
    const existingSnap = await getDocs(
      query(collection(db, path), where('ownerId', '==', uid), limit(120))
    );
    const existingIds = new Set<string>();
    existingSnap.forEach((d) => existingIds.add(d.id));

    const batch = writeBatch(db);
    for (const el of elements) {
      if (!isValidElementIdFormat(el.elementId)) continue;
      const ref = doc(db, 'users', uid, 'elements', el.elementId);
      const safeTitle = clampString(el.title, FIELD_LIMITS.titleMax) || `Elemen ${el.code}`;
      const safeCriteria = (el.criteria ?? '').slice(0, FIELD_LIMITS.criteriaMax);
      const safeMaxScore = clampMaxScore(el.maxScore);
      const safeRubric = sanitizeRubric(el.scoringRubric);
      if (existingIds.has(el.elementId)) {
        batch.update(ref, {
          title: safeTitle,
          criteria: safeCriteria,
          scoringRubric: safeRubric,
          maxScore: safeMaxScore,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ownerId: uid,
          elementId: el.elementId,
          code: el.code,
          group: el.group,
          orderIndex: el.orderIndex,
          title: safeTitle,
          criteria: safeCriteria,
          scoringRubric: safeRubric,
          maxScore: safeMaxScore,
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveReviewResult(
  uid: string,
  element: Smk2Element,
  analysis: ReviewAnalysisResult,
  meta: {
    title: string;
    criteria: string;
    scoringRubric: ScoringRubricRow[];
    maxScore: number;
    reportSourceType: ReportSourceType;
    attachmentName: string;
    reportExcerpt: string;
    auditPeriod?: string;
    reviewedByEmail?: string;
  }
): Promise<{ review: SavedReviewRecord; updatedElement: Smk2Element }> {
  const safeTitle = clampString(meta.title, FIELD_LIMITS.titleMax) || `Elemen ${element.code}`;
  const safeCriteria = meta.criteria.slice(0, FIELD_LIMITS.criteriaMax);
  const safeRubric = sanitizeRubric(meta.scoringRubric);
  const safeMaxScore = clampMaxScore(meta.maxScore);
  const safeScore = Math.max(
    0,
    Math.min(safeMaxScore, Math.round((Number(analysis.estimatedScore) || 0) * 1000) / 1000)
  );
  const safeScaleMax =
    typeof analysis.scaleMax === 'number' && Number.isFinite(analysis.scaleMax) && analysis.scaleMax >= 0.01
      ? Math.min(1000, Math.round(analysis.scaleMax * 1000) / 1000)
      : undefined;
  const safeScaleWeight =
    typeof analysis.scaleWeight === 'number' && Number.isFinite(analysis.scaleWeight) && analysis.scaleWeight >= 0
      ? Math.min(1000, Math.round(analysis.scaleWeight * 1000) / 1000)
      : undefined;
  const safePercentage = Math.max(0, Math.min(100, Math.round((safeScore / safeMaxScore) * 1000) / 10));
  const safeCompliance = clampString(analysis.complianceLabel, 60) || 'Cukup Sesuai';

  const sanitizedBreakdown = analysis.criteriaBreakdown
    .slice(0, FIELD_LIMITS.criteriaBreakdownMax)
    .map((b) => ({
      criterion: String(b.criterion ?? '').slice(0, 400),
      status:
        b.status === 'terpenuhi' ||
        b.status === 'sebagian' ||
        b.status === 'belum' ||
        b.status === 'missing_evidence'
          ? b.status
          : 'sebagian',
      evidence: String(b.evidence ?? '').slice(0, 600),
      note: String(b.note ?? '').slice(0, 600),
    }));

  const sanitizeAspect = (aspect: { rating: string; note: string }): QualityAspectResult => {
    const rating: QualityRating =
      aspect.rating === 'Baik' || aspect.rating === 'Cukup' || aspect.rating === 'Perlu Ditingkatkan'
        ? aspect.rating
        : 'Cukup';
    return {
      rating,
      note: String(aspect.note ?? '').slice(0, FIELD_LIMITS.aspectNoteMax),
    };
  };

  const sanitizedQualityAspects = {
    formatting: sanitizeAspect(analysis.qualityAspects.formatting),
    readability: sanitizeAspect(analysis.qualityAspects.readability),
    completeness: sanitizeAspect(analysis.qualityAspects.completeness),
    evidenceStrength: sanitizeAspect(analysis.qualityAspects.evidenceStrength),
  };

  const sanitizedDeficiencies: CriticalDeficiencyItem[] = Array.isArray(
    analysis.criticalDeficiencies
  )
    ? analysis.criticalDeficiencies.slice(0, 15).map((d) => ({
        severity:
          d.severity === 'STATUTORY_RED_FLAG' ? 'STATUTORY_RED_FLAG' : 'CRITICAL_DEFICIENCY',
        title: String(d.title ?? '').slice(0, 200),
        detail: String(d.detail ?? '').slice(0, 600),
        tierImpact: String(d.tierImpact ?? '').slice(0, 300),
      }))
    : [];

  const safeTierCapped = Boolean(analysis.tierCapped);

  const sanitizedStrengths = analysis.strengths
    .slice(0, FIELD_LIMITS.strengthsMax)
    .map((s) => String(s ?? '').slice(0, 500));

  const sanitizedImprovements = analysis.improvements
    .slice(0, FIELD_LIMITS.improvementsMax)
    .map((imp) => ({
      priority:
        imp.priority === 'Tinggi' || imp.priority === 'Sedang' || imp.priority === 'Rendah'
          ? imp.priority
          : 'Sedang',
      issue: String(imp.issue ?? '').slice(0, 500),
      suggestion: String(imp.suggestion ?? '').slice(0, 800),
      artifactNeeded: String(imp.artifactNeeded ?? '').slice(0, 300),
      ownerRole: String(imp.ownerRole ?? '').slice(0, 160),
      acceptanceCriteria: String(imp.acceptanceCriteria ?? '').slice(0, 400),
    }));

  const safeAuditPeriod = normalizeAuditPeriod(meta.auditPeriod);
  const safeReviewedByEmail = meta.reviewedByEmail
    ? clampString(normalizeEmail(meta.reviewedByEmail), FIELD_LIMITS.emailMax)
    : undefined;

  const reviewPayload: Record<string, unknown> = {
    ownerId: uid,
    elementId: element.elementId,
    elementCode: element.code,
    elementGroup: element.group,
    elementTitle: safeTitle,
    criteriaSnapshot: safeCriteria,
    maxScore: safeMaxScore,
    estimatedScore: safeScore,
    ...(safeScaleWeight !== undefined ? { scaleWeight: safeScaleWeight } : {}),
    ...(safeScaleMax !== undefined ? { scaleMax: safeScaleMax } : {}),
    percentage: safePercentage,
    complianceLabel: safeCompliance,
    tierCapped: safeTierCapped,
    criticalDeficiencies: sanitizedDeficiencies,
    executiveSummary:
      clampString(analysis.executiveSummary, FIELD_LIMITS.executiveSummaryMax) ||
      'Analisis selesai.',
    criteriaBreakdown: sanitizedBreakdown,
    qualityAspects: sanitizedQualityAspects,
    strengths: sanitizedStrengths,
    improvements: sanitizedImprovements,
    recommendedRevision: String(analysis.recommendedRevision ?? '').slice(
      0,
      FIELD_LIMITS.recommendedRevisionMax
    ),
    reportSourceType: meta.reportSourceType,
    attachmentName: String(meta.attachmentName ?? '').slice(0, FIELD_LIMITS.attachmentNameMax),
    reportExcerpt: String(meta.reportExcerpt ?? '').slice(0, FIELD_LIMITS.reportExcerptMax),
    auditPeriod: safeAuditPeriod,
    ...(safeReviewedByEmail ? { reviewedByEmail: safeReviewedByEmail } : {}),
    createdAt: serverTimestamp(),
  };

  const reviewsPath = `users/${uid}/reviews`;
  let reviewId = '';
  try {
    const docRef = await addDoc(collection(db, reviewsPath), reviewPayload);
    reviewId = docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, reviewsPath);
  }

  const elementPath = `users/${uid}/elements/${element.elementId}`;
  const elementRef = doc(db, 'users', uid, 'elements', element.elementId);
  try {
    const snap = await getDoc(elementRef);
    if (snap.exists()) {
      await updateDoc(elementRef, {
        title: safeTitle,
        criteria: safeCriteria,
        scoringRubric: safeRubric,
        maxScore: safeMaxScore,
        lastScore: safeScore,
        lastPercentage: safePercentage,
        lastStatus: safeCompliance,
        lastReviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(elementRef, {
        ownerId: uid,
        elementId: element.elementId,
        code: element.code,
        group: element.group,
        orderIndex: element.orderIndex,
        title: safeTitle,
        criteria: safeCriteria,
        scoringRubric: safeRubric,
        maxScore: safeMaxScore,
        lastScore: safeScore,
        lastPercentage: safePercentage,
        lastStatus: safeCompliance,
        lastReviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, elementPath);
  }

  const now = new Date();
  return {
    review: {
      id: reviewId,
      ownerId: uid,
      elementId: element.elementId,
      elementCode: element.code,
      elementGroup: element.group,
      elementTitle: safeTitle,
      criteriaSnapshot: safeCriteria,
      maxScore: safeMaxScore,
      estimatedScore: safeScore,
      ...(safeScaleWeight !== undefined ? { scaleWeight: safeScaleWeight } : {}),
      ...(safeScaleMax !== undefined ? { scaleMax: safeScaleMax } : {}),
      percentage: safePercentage,
      complianceLabel: safeCompliance,
      tierCapped: safeTierCapped,
      criticalDeficiencies: sanitizedDeficiencies,
      executiveSummary: String(reviewPayload.executiveSummary),
      criteriaBreakdown: sanitizedBreakdown,
      qualityAspects: sanitizedQualityAspects,
      strengths: sanitizedStrengths,
      improvements: sanitizedImprovements,
      recommendedRevision: String(reviewPayload.recommendedRevision),
      reportSourceType: meta.reportSourceType,
      attachmentName: String(reviewPayload.attachmentName),
      reportExcerpt: String(reviewPayload.reportExcerpt),
      auditPeriod: safeAuditPeriod,
      ...(safeReviewedByEmail ? { reviewedByEmail: safeReviewedByEmail } : {}),
      createdAt: now,
    },
    updatedElement: {
      ...element,
      title: safeTitle,
      criteria: safeCriteria,
      scoringRubric: safeRubric,
      maxScore: safeMaxScore,
      lastScore: safeScore,
      lastPercentage: safePercentage,
      lastStatus: safeCompliance,
      lastReviewedAt: now,
      updatedAt: now,
      isConfigured: safeCriteria.trim().length > 0,
    },
  };
}

function mapReviewsSnapshot(
  snap: QuerySnapshot<DocumentData>,
  uid: string
): SavedReviewRecord[] {
  return snap.docs.map((docSnap) => {
    const data = docSnap.data();
    return {
      id: docSnap.id,
      ownerId: String(data.ownerId ?? uid),
      elementId: String(data.elementId ?? ''),
      elementCode: String(data.elementCode ?? ''),
      elementGroup: (data.elementGroup as ElementGroup) ?? 'A',
      elementTitle: String(data.elementTitle ?? ''),
      criteriaSnapshot: String(data.criteriaSnapshot ?? ''),
      maxScore: Number(data.maxScore ?? 1),
      estimatedScore: Number(data.estimatedScore ?? 0),
      scaleWeight: typeof data.scaleWeight === 'number' ? data.scaleWeight : undefined,
      scaleMax: typeof data.scaleMax === 'number' ? data.scaleMax : undefined,
      percentage: Number(data.percentage ?? 0),
      complianceLabel: String(data.complianceLabel ?? ''),
      tierCapped: typeof data.tierCapped === 'boolean' ? data.tierCapped : undefined,
      criticalDeficiencies: Array.isArray(data.criticalDeficiencies)
        ? (data.criticalDeficiencies as CriticalDeficiencyItem[])
        : undefined,
      executiveSummary: String(data.executiveSummary ?? ''),
      criteriaBreakdown: Array.isArray(data.criteriaBreakdown) ? data.criteriaBreakdown : [],
      qualityAspects: data.qualityAspects,
      strengths: Array.isArray(data.strengths) ? data.strengths : [],
      improvements: Array.isArray(data.improvements) ? data.improvements : [],
      recommendedRevision: String(data.recommendedRevision ?? ''),
      reportSourceType: (data.reportSourceType as ReportSourceType) ?? 'text',
      attachmentName: String(data.attachmentName ?? ''),
      reportExcerpt: String(data.reportExcerpt ?? ''),
      auditPeriod:
        typeof data.auditPeriod === 'string' && AUDIT_PERIOD_REGEX.test(data.auditPeriod)
          ? data.auditPeriod
          : undefined,
      reviewedByEmail:
        typeof data.reviewedByEmail === 'string' && data.reviewedByEmail.trim()
          ? data.reviewedByEmail
          : undefined,
      createdAt: toDate(data.createdAt) ?? new Date(),
    };
  });
}

export async function fetchReviewsCount(uid: string): Promise<number | null> {
  const path = `users/${uid}/reviews`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid));
    const agg = await getCountFromServer(q);
    return agg.data().count;
  } catch {
    return null;
  }
}

export async function fetchReviewsPage(
  uid: string,
  options: { pageSize?: number; cursor?: ReviewCursorDoc | null } = {}
): Promise<{
  reviews: SavedReviewRecord[];
  lastDoc: ReviewCursorDoc | null;
  hasMore: boolean;
}> {
  const pageSize = Math.max(1, Math.min(200, options.pageSize ?? REVIEWS_PAGE_SIZE));
  const path = `users/${uid}/reviews`;
  try {
    const constraints = [
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      ...(options.cursor ? [startAfter(options.cursor)] : []),
      limit(pageSize),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const reviews = mapReviewsSnapshot(snap, uid);
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      reviews,
      lastDoc,
      hasMore: snap.docs.length >= pageSize,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchUserReviews(uid: string): Promise<SavedReviewRecord[]> {
  const page = await fetchReviewsPage(uid, { pageSize: REVIEWS_PAGE_SIZE });
  return page.reviews;
}

export function subscribeWorkspaceReviews(
  uid: string,
  onData: (
    reviews: SavedReviewRecord[],
    meta: { lastDoc: ReviewCursorDoc | null; hasMore: boolean }
  ) => void,
  onError: (err: Error) => void,
  pageSize: number = REVIEWS_PAGE_SIZE
): Unsubscribe {
  const boundedSize = Math.max(1, Math.min(200, pageSize));
  const path = `users/${uid}/reviews`;
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(boundedSize)
  );
  return onSnapshot(
    q,
    (snap) => {
      const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      onData(mapReviewsSnapshot(snap, uid), {
        lastDoc,
        hasMore: snap.docs.length >= boundedSize,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function deleteReviewRecord(uid: string, reviewId: string): Promise<void> {
  const path = `users/${uid}/reviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'reviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function sanitizeCapaPriority(val: unknown): ImprovementPriority {
  if (val === 'Tinggi' || val === 'Sedang' || val === 'Rendah') return val;
  return 'Sedang';
}

function sanitizeCapaStatus(val: unknown): CapaStatus {
  if (val === 'open' || val === 'in_progress' || val === 'verified' || val === 'closed') {
    return val;
  }
  return 'open';
}

function sanitizeDueDate(val: unknown): string {
  const str = String(val ?? '').trim().slice(0, 20);
  return DUE_DATE_REGEX.test(str) ? str : '';
}

function mapCapasSnapshot(snap: QuerySnapshot<DocumentData>, uid: string): CapaItem[] {
  const items: CapaItem[] = snap.docs.map((docSnap) => {
    const data = docSnap.data();
    const createdAt = toDate(data.createdAt) ?? new Date();
    const updatedAt = toDate(data.updatedAt) ?? createdAt;
    return {
      id: docSnap.id,
      ownerId: String(data.ownerId ?? uid),
      elementId: String(data.elementId ?? ''),
      elementCode: String(data.elementCode ?? ''),
      elementGroup: (GROUP_ORDER.includes(data.elementGroup as ElementGroup)
        ? data.elementGroup
        : 'A') as ElementGroup,
      elementTitle: String(data.elementTitle ?? ''),
      auditPeriod: normalizeAuditPeriod(
        typeof data.auditPeriod === 'string' ? data.auditPeriod : undefined
      ),
      sourceReviewId: String(data.sourceReviewId ?? ''),
      priority: sanitizeCapaPriority(data.priority),
      status: sanitizeCapaStatus(data.status),
      issue: String(data.issue ?? ''),
      actionPlan: String(data.actionPlan ?? ''),
      artifactNeeded: String(data.artifactNeeded ?? ''),
      pic: String(data.pic ?? ''),
      acceptanceCriteria: String(data.acceptanceCriteria ?? ''),
      dueDate: sanitizeDueDate(data.dueDate),
      evidenceNote: String(data.evidenceNote ?? ''),
      updatedByEmail: String(data.updatedByEmail ?? ''),
      createdAt,
      updatedAt,
      closedAt: toDate(data.closedAt),
    };
  });

  // Sort in memory so no extra composite index is required
  return items.sort((a, b) => {
    const aTime = a.createdAt instanceof Date ? a.createdAt.getTime() : new Date(a.createdAt).getTime();
    const bTime = b.createdAt instanceof Date ? b.createdAt.getTime() : new Date(b.createdAt).getTime();
    return bTime - aTime;
  });
}

export async function fetchWorkspaceCapas(uid: string): Promise<CapaItem[]> {
  const path = `users/${uid}/capas`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    return mapCapasSnapshot(snap, uid);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeWorkspaceCapas(
  uid: string,
  onData: (capas: CapaItem[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `users/${uid}/capas`;
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      onData(mapCapasSnapshot(snap, uid));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createCapaItem(
  uid: string,
  input: CapaDraftInput,
  actorEmail: string
): Promise<CapaItem> {
  if (!isValidElementIdFormat(input.elementId)) {
    throw new Error('Format ID elemen untuk CAPA tidak valid.');
  }
  const safeIssue = clampString(input.issue, 500);
  if (!safeIssue) {
    throw new Error('Deskripsi temuan / masalah CAPA tidak boleh kosong.');
  }

  const safeStatus = sanitizeCapaStatus(input.status ?? 'open');
  const safePeriod = normalizeAuditPeriod(input.auditPeriod);
  const safeActor = clampString(normalizeEmail(actorEmail), 200);
  const safeTitle = clampString(input.elementTitle, 180) || `Elemen ${input.elementCode}`;
  const safeActionPlan = input.actionPlan.trim().slice(0, 1200);
  const safeArtifact = (input.artifactNeeded ?? '').trim().slice(0, 300);
  const safePic = (input.pic ?? '').trim().slice(0, 160);
  const safeAcceptance = (input.acceptanceCriteria ?? '').trim().slice(0, 400);
  const safeDueDate = sanitizeDueDate(input.dueDate);
  const safeEvidence = (input.evidenceNote ?? '').trim().slice(0, 1200);
  const safeSourceReviewId = (input.sourceReviewId ?? '').trim().slice(0, 128);
  const safePriority = sanitizeCapaPriority(input.priority);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    elementId: input.elementId,
    elementCode: input.elementCode,
    elementGroup: input.elementGroup,
    elementTitle: safeTitle,
    auditPeriod: safePeriod,
    sourceReviewId: safeSourceReviewId,
    priority: safePriority,
    status: safeStatus,
    issue: safeIssue,
    actionPlan: safeActionPlan,
    artifactNeeded: safeArtifact,
    pic: safePic,
    acceptanceCriteria: safeAcceptance,
    dueDate: safeDueDate,
    evidenceNote: safeEvidence,
    updatedByEmail: safeActor,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(safeStatus === 'verified' || safeStatus === 'closed'
      ? { closedAt: serverTimestamp() }
      : {}),
  };

  const path = `users/${uid}/capas`;
  let capaId = '';
  try {
    const docRef = await addDoc(collection(db, path), payload);
    capaId = docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const now = new Date();
  return {
    id: capaId,
    ownerId: uid,
    elementId: input.elementId,
    elementCode: input.elementCode,
    elementGroup: input.elementGroup,
    elementTitle: safeTitle,
    auditPeriod: safePeriod,
    sourceReviewId: safeSourceReviewId,
    priority: safePriority,
    status: safeStatus,
    issue: safeIssue,
    actionPlan: safeActionPlan,
    artifactNeeded: safeArtifact,
    pic: safePic,
    acceptanceCriteria: safeAcceptance,
    dueDate: safeDueDate,
    evidenceNote: safeEvidence,
    updatedByEmail: safeActor,
    createdAt: now,
    updatedAt: now,
    closedAt: safeStatus === 'verified' || safeStatus === 'closed' ? now : null,
  };
}

export async function updateCapaItem(
  uid: string,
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
  >,
  actorEmail: string
): Promise<void> {
  const path = `users/${uid}/capas/${capaId}`;
  const ref = doc(db, 'users', uid, 'capas', capaId);
  const safeActor = clampString(normalizeEmail(actorEmail), 200);

  const patch: Record<string, unknown> = {
    updatedByEmail: safeActor,
    updatedAt: serverTimestamp(),
  };

  if (updates.auditPeriod !== undefined) {
    patch.auditPeriod = normalizeAuditPeriod(updates.auditPeriod);
  }
  if (updates.priority !== undefined) {
    patch.priority = sanitizeCapaPriority(updates.priority);
  }
  if (updates.status !== undefined) {
    const nextStatus = sanitizeCapaStatus(updates.status);
    patch.status = nextStatus;
    if (nextStatus === 'verified' || nextStatus === 'closed') {
      patch.closedAt = serverTimestamp();
    }
  }
  if (updates.issue !== undefined) {
    const safeIssue = clampString(updates.issue, 500);
    if (!safeIssue) throw new Error('Deskripsi temuan CAPA tidak boleh kosong.');
    patch.issue = safeIssue;
  }
  if (updates.actionPlan !== undefined) {
    patch.actionPlan = updates.actionPlan.trim().slice(0, 1200);
  }
  if (updates.artifactNeeded !== undefined) {
    patch.artifactNeeded = updates.artifactNeeded.trim().slice(0, 300);
  }
  if (updates.pic !== undefined) {
    patch.pic = updates.pic.trim().slice(0, 160);
  }
  if (updates.acceptanceCriteria !== undefined) {
    patch.acceptanceCriteria = updates.acceptanceCriteria.trim().slice(0, 400);
  }
  if (updates.dueDate !== undefined) {
    patch.dueDate = sanitizeDueDate(updates.dueDate);
  }
  if (updates.evidenceNote !== undefined) {
    patch.evidenceNote = updates.evidenceNote.trim().slice(0, 1200);
  }

  try {
    await updateDoc(ref, patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCapaItem(uid: string, capaId: string): Promise<void> {
  const path = `users/${uid}/capas/${capaId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'capas', capaId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function checkEmailAccess(email: string): Promise<{
  allowed: boolean;
  role: UserRole;
  isAdmin: boolean;
}> {
  const normalized = normalizeEmail(email);
  if (isBootstrapAdminEmail(normalized)) {
    return { allowed: true, role: 'admin', isAdmin: true };
  }
  if (!isValidEmailAddress(normalized)) {
    return { allowed: false, role: 'user', isAdmin: false };
  }

  const path = `allowedEmails/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'allowedEmails', normalized));
    if (!snap.exists()) {
      return { allowed: false, role: 'user', isAdmin: false };
    }
    const data = snap.data();
    const enabled = data.enabled === true;
    const role: UserRole = data.role === 'admin' ? 'admin' : 'user';
    return {
      allowed: enabled,
      role,
      isAdmin: enabled && role === 'admin',
    };
  } catch {
    return { allowed: false, role: 'user', isAdmin: false };
  }
}

export async function fetchAllowedEmails(): Promise<AllowedEmailRecord[]> {
  const path = 'allowedEmails';
  try {
    const q = query(
      collection(db, path),
      limit(200)
    );
    const snap = await getDocs(q);
    const records: AllowedEmailRecord[] = snap.docs.map((docSnap) => {
      const data = docSnap.data();
      const email = normalizeEmail(String(data.email ?? docSnap.id));
      return {
        email,
        label: String(data.label ?? ''),
        role: data.role === 'admin' ? 'admin' : 'user',
        enabled: data.enabled === true,
        addedBy: String(data.addedBy ?? ''),
        createdAt: toDate(data.createdAt) ?? new Date(),
        updatedAt: toDate(data.updatedAt) ?? new Date(),
        isBootstrapAdmin: isBootstrapAdminEmail(email),
      };
    });
    return records.sort((a, b) => a.email.localeCompare(b.email));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAllowedEmail(
  email: string,
  payload: { label: string; role: UserRole; enabled: boolean },
  actorEmail: string
): Promise<void> {
  const normalized = normalizeEmail(email);
  if (!isValidEmailAddress(normalized)) {
    throw new Error('Format alamat email Google tidak valid.');
  }
  const safeActor = normalizeEmail(actorEmail);
  const safeLabel = clampString(payload.label, 120);
  const isProtected = isBootstrapAdminEmail(normalized);
  const safeRole: UserRole = isProtected ? 'admin' : payload.role;
  const safeEnabled = isProtected ? true : Boolean(payload.enabled);

  const path = `allowedEmails/${normalized}`;
  const ref = doc(db, 'allowedEmails', normalized);

  let exists = false;
  try {
    const existingSnap = await getDoc(ref);
    exists = existingSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  try {
    if (exists) {
      await updateDoc(ref, {
        label: safeLabel,
        role: safeRole,
        enabled: safeEnabled,
        addedBy: safeActor,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        email: normalized,
        label: safeLabel,
        role: safeRole,
        enabled: safeEnabled,
        addedBy: safeActor,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteAllowedEmail(email: string): Promise<void> {
  const normalized = normalizeEmail(email);
  if (isBootstrapAdminEmail(normalized)) {
    throw new Error('Admin utama tidak dapat dihapus agar akses sistem tidak terkunci.');
  }
  const path = `allowedEmails/${normalized}`;
  try {
    await deleteDoc(doc(db, 'allowedEmails', normalized));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
