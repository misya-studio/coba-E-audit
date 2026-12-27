/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AlertCircle, AlertTriangle, ArrowLeft, CheckCircle2, Loader2, ShieldX, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessGate } from './components/AccessGate.tsx';
import { AdminPanel } from './components/AdminPanel.tsx';
import { AnalyticsDashboardView } from './components/AnalyticsDashboardView.tsx';
import { CapaTrackerView } from './components/CapaTrackerView.tsx';
import { ElementSidebar } from './components/ElementSidebar.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { ReviewWorkspace } from './components/ReviewWorkspace.tsx';
import { SummaryView } from './components/SummaryView.tsx';
import { type AppView, MobileNavBar, TopBar } from './components/TopBar.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { createDefaultElements, DEFAULT_GROUPS, FIELD_LIMITS } from './data/elements.ts';
import {
  AUDIT_PERIOD_REGEX,
  buildCapaDedupKey,
  collectAvailablePeriods,
  extractFindingsFromReview,
  getLatestReviewsByElementForPeriod,
  getReviewPeriod,
  LEGACY_AUDIT_PERIOD,
  resolveElementsForPeriod,
} from './lib/auditPeriod.ts';
import {
  createCapaItem,
  deleteCapaItem,
  deleteReviewRecord,
  fetchReviewsCount,
  fetchReviewsPage,
  fetchUserElementsAndGroups,
  fetchWorkspaceCapas,
  REVIEWS_PAGE_SIZE,
  saveBatchElementConfigs,
  saveElementConfig,
  saveGroupLabel,
  saveReviewResult,
  SHARED_WORKSPACE_UID,
  subscribeWorkspaceCapas,
  subscribeWorkspaceElements,
  subscribeWorkspaceGroups,
  subscribeWorkspaceReviews,
  updateCapaItem,
  type ReviewCursorDoc,
} from './lib/firestoreService.ts';
import type {
  CapaDraftInput,
  CapaItem,
  ElementAnalysisRequest,
  ElementGroup,
  ElementReviewJobState,
  ImprovementItem,
  ReportSourceType,
  ReviewAnalysisResult,
  SavedReviewRecord,
  ScoringRubricRow,
  Smk2Element,
  Smk2GroupMeta,
} from './types/smk2.ts';

const PERIOD_PREFS_KEY = 'eaudit_smk2_period_prefs_v2';

function loadPeriodPrefs(): {
  selectedPeriod: string;
  activeWritePeriod: string;
  customPeriods: string[];
} {
  const defaultYear = LEGACY_AUDIT_PERIOD;
  try {
    const raw = window.localStorage.getItem(PERIOD_PREFS_KEY);
    if (!raw) {
      return { selectedPeriod: defaultYear, activeWritePeriod: defaultYear, customPeriods: [] };
    }
    const parsed = JSON.parse(raw) as {
      selectedPeriod?: unknown;
      activeWritePeriod?: unknown;
      customPeriods?: unknown;
    };
    const customPeriods = Array.isArray(parsed.customPeriods)
      ? parsed.customPeriods.filter((p): p is string => typeof p === 'string' && AUDIT_PERIOD_REGEX.test(p))
      : [];
    const selectedPeriod =
      parsed.selectedPeriod === 'ALL' ||
      (typeof parsed.selectedPeriod === 'string' && AUDIT_PERIOD_REGEX.test(parsed.selectedPeriod))
        ? parsed.selectedPeriod
        : defaultYear;
    const activeWritePeriod =
      typeof parsed.activeWritePeriod === 'string' && AUDIT_PERIOD_REGEX.test(parsed.activeWritePeriod)
        ? parsed.activeWritePeriod
        : selectedPeriod !== 'ALL'
        ? selectedPeriod
        : defaultYear;
    return { selectedPeriod, activeWritePeriod, customPeriods };
  } catch {
    return { selectedPeriod: defaultYear, activeWritePeriod: defaultYear, customPeriods: [] };
  }
}

const EMPTY_JOB_STATE: ElementReviewJobState = {
  attachment: null,
  specialFocus: '',
  fileError: null,
  isAnalyzing: false,
  progress: 0,
  stage: '',
  error: null,
  activeResult: null,
  resultMeta: null,
};

function getAnalysisStageLabel(pct: number): string {
  if (pct < 20) return 'Menyiapkan dokumen dan kriteria elemen...';
  if (pct < 45) return 'Membaca isi, tabel, dan bukti visual laporan...';
  if (pct < 70) return 'Mencocokkan bukti terhadap kriteria & bobot penilaian...';
  if (pct < 90) return 'Mengevaluasi temuan kritis, inovasi & aspek kualitas...';
  if (pct < 100) return 'Menyusun ringkasan dan langkah remediasi...';
  return 'Analisis selesai.';
}

function AppShell() {
  const {
    user,
    isAuthorized,
    isAdmin,
    authReady,
    authError,
    clearAuthError,
    signInWithGoogle,
    signOutUser,
    getIdToken,
  } = useAuth();

  const [panelMode, setPanelMode] = useState<'app' | 'admin'>(() =>
    typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')
      ? 'admin'
      : 'app'
  );
  const [activeView, setActiveView] = useState<AppView>('review');

  const navigatePanel = useCallback((target: 'app' | 'admin') => {
    setPanelMode(target);
    if (typeof window !== 'undefined') {
      const nextPath = target === 'admin' ? '/admin' : '/';
      if (window.location.pathname !== nextPath) {
        window.history.pushState({}, '', nextPath);
      }
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setPanelMode(window.location.pathname.startsWith('/admin') ? 'admin' : 'app');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  const [elements, setElements] = useState<Smk2Element[]>(() => createDefaultElements());
  const [groups, setGroups] = useState<Smk2GroupMeta[]>(() => DEFAULT_GROUPS.map((g) => ({ ...g })));
  const [liveReviews, setLiveReviews] = useState<SavedReviewRecord[]>([]);
  const [olderReviews, setOlderReviews] = useState<SavedReviewRecord[]>([]);
  const [hasMoreReviews, setHasMoreReviews] = useState(false);
  const [isLoadingMoreReviews, setIsLoadingMoreReviews] = useState(false);
  const [totalReviewsCount, setTotalReviewsCount] = useState<number | null>(null);
  const [capas, setCapas] = useState<CapaItem[]>([]);
  const [isLoadingCapas, setIsLoadingCapas] = useState(false);
  const [isSyncingFindings, setIsSyncingFindings] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState<string>(() => loadPeriodPrefs().selectedPeriod);
  const [activeWritePeriod, setActiveWritePeriod] = useState<string>(() => loadPeriodPrefs().activeWritePeriod);
  const [customPeriods, setCustomPeriods] = useState<string[]>(() => loadPeriodPrefs().customPeriods);
  const [selectedElementId, setSelectedElementId] = useState<string>('A-1-a');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isLoadingCloud, setIsLoadingCloud] = useState(false);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [syncPopupMessage, setSyncPopupMessage] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [quotaExhausted, setQuotaExhausted] = useState(false);
  const [elementJobs, setElementJobs] = useState<Record<string, ElementReviewJobState>>({});
  const progressTimersRef = useRef<Record<string, number>>({});
  const runningElementIdsRef = useRef<Set<string>>(new Set());
  const syncPopupTimerRef = useRef<number | null>(null);
  const hasShownInitialSyncRef = useRef(false);
  const reviewCursorDocRef = useRef<ReviewCursorDoc | null>(null);
  const hasLoadedOlderPageRef = useRef(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        PERIOD_PREFS_KEY,
        JSON.stringify({ selectedPeriod, activeWritePeriod, customPeriods })
      );
    } catch {
      // ignore storage errors
    }
  }, [selectedPeriod, activeWritePeriod, customPeriods]);

  const reviews = useMemo(() => {
    const map = new Map<string, SavedReviewRecord>();
    for (const r of liveReviews) map.set(r.id, r);
    for (const r of olderReviews) {
      if (!map.has(r.id)) map.set(r.id, r);
    }
    return Array.from(map.values()).sort((a, b) => {
      const aT = a.createdAt instanceof Date ? a.createdAt.getTime() : new Date(a.createdAt).getTime();
      const bT = b.createdAt instanceof Date ? b.createdAt.getTime() : new Date(b.createdAt).getTime();
      return bT - aT;
    });
  }, [liveReviews, olderReviews]);

  const availablePeriods = useMemo(
    () => collectAvailablePeriods(reviews, capas, customPeriods),
    [reviews, capas, customPeriods]
  );

  const handleChangePeriod = useCallback((nextPeriod: string) => {
    setSelectedPeriod(nextPeriod);
    if (nextPeriod !== 'ALL' && AUDIT_PERIOD_REGEX.test(nextPeriod)) {
      setActiveWritePeriod(nextPeriod);
    }
  }, []);

  const handleAddPeriod = useCallback((period: string) => {
    const trimmed = period.trim();
    if (!AUDIT_PERIOD_REGEX.test(trimmed)) return;
    setCustomPeriods((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
  }, []);

  const workspacePeriod = selectedPeriod === 'ALL' ? activeWritePeriod : selectedPeriod;

  const workspaceElements = useMemo(
    () => resolveElementsForPeriod(elements, reviews, workspacePeriod),
    [elements, reviews, workspacePeriod]
  );

  const capaDedupSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of capas) {
      set.add(buildCapaDedupKey(c.elementId, c.issue, c.auditPeriod));
    }
    return set;
  }, [capas]);

  const getExistingCapaIssuesForElement = useCallback(
    (elementId: string, auditPeriod: string): Set<string> => {
      const set = new Set<string>();
      for (const c of capas) {
        if (c.elementId === elementId && c.auditPeriod === auditPeriod) {
          set.add(c.issue.trim().toLowerCase().slice(0, 120));
        }
      }
      return set;
    },
    [capas]
  );

  const dismissSyncPopup = useCallback(() => {
    if (syncPopupTimerRef.current !== null) {
      window.clearTimeout(syncPopupTimerRef.current);
      syncPopupTimerRef.current = null;
    }
    setSyncPopupMessage(null);
  }, []);

  const showSyncPopup = useCallback((message = 'Sudah sinkron') => {
    if (syncPopupTimerRef.current !== null) {
      window.clearTimeout(syncPopupTimerRef.current);
    }
    setSyncPopupMessage(message);
    syncPopupTimerRef.current = window.setTimeout(() => {
      syncPopupTimerRef.current = null;
      setSyncPopupMessage(null);
    }, 3200);
  }, []);

  const stopElementTimer = useCallback((elementId: string) => {
    const timer = progressTimersRef.current[elementId];
    if (timer !== undefined) {
      window.clearInterval(timer);
      delete progressTimersRef.current[elementId];
    }
  }, []);

  const stopAllTimers = useCallback(() => {
    for (const id of Object.keys(progressTimersRef.current)) {
      window.clearInterval(progressTimersRef.current[id]);
    }
    progressTimersRef.current = {};
    runningElementIdsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      stopAllTimers();
      if (syncPopupTimerRef.current !== null) {
        window.clearTimeout(syncPopupTimerRef.current);
      }
    };
  }, [stopAllTimers]);

  const uid = isAuthorized ? SHARED_WORKSPACE_UID : null;

  useEffect(() => {
    if (!authReady) return;
    if (!uid) {
      setElements(createDefaultElements());
      setGroups(DEFAULT_GROUPS.map((g) => ({ ...g })));
      setLiveReviews([]);
      setOlderReviews([]);
      setHasMoreReviews(false);
      setTotalReviewsCount(null);
      reviewCursorDocRef.current = null;
      hasLoadedOlderPageRef.current = false;
      setCapas([]);
      setIsLoadingCapas(false);
      setCloudError(null);
      setIsLoadingCloud(false);
      hasShownInitialSyncRef.current = false;
      dismissSyncPopup();
      stopAllTimers();
      setElementJobs({});
      return;
    }

    let cancelled = false;
    let elementsLoaded = false;
    let groupsLoaded = false;
    let reviewsLoaded = false;
    let capasLoaded = false;

    const markLoaded = () => {
      if (!cancelled && elementsLoaded && groupsLoaded && reviewsLoaded && capasLoaded) {
        setIsLoadingCloud(false);
        setIsLoadingCapas(false);
        if (!hasShownInitialSyncRef.current) {
          hasShownInitialSyncRef.current = true;
          showSyncPopup('Sudah sinkron');
        }
      }
    };

    const handleSyncError = (err: Error) => {
      if (cancelled) return;
      const raw = err instanceof Error ? err.message : String(err);
      let msg = 'Gagal memuat data dari cloud. Silakan coba muat ulang.';
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.error?.includes('Quota exceeded')) {
          msg = 'Kuota harian Firestore tercapai. Data lokal sementara tetap dapat digunakan.';
        } else if (parsed?.error?.includes('Missing or insufficient permissions')) {
          msg = 'Izin akses Firestore ditolak. Pastikan akun Google Anda terdaftar dan aktif di Panel Admin.';
        }
      } catch {
        // Keep friendly Indonesian message
      }
      setCloudError(msg);
      setIsLoadingCloud(false);
      setIsLoadingCapas(false);
    };

    setIsLoadingCloud(true);
    setIsLoadingCapas(true);
    setCloudError(null);
    hasLoadedOlderPageRef.current = false;
    setOlderReviews([]);
    reviewCursorDocRef.current = null;

    void fetchReviewsCount(uid).then((count) => {
      if (!cancelled && count !== null) setTotalReviewsCount(count);
    });

    const unsubElements = subscribeWorkspaceElements(
      uid,
      (nextElements) => {
        if (cancelled) return;
        setElements(nextElements);
        elementsLoaded = true;
        markLoaded();
      },
      handleSyncError
    );

    const unsubGroups = subscribeWorkspaceGroups(
      uid,
      (nextGroups) => {
        if (cancelled) return;
        setGroups(nextGroups);
        groupsLoaded = true;
        markLoaded();
      },
      handleSyncError
    );

    const unsubReviews = subscribeWorkspaceReviews(
      uid,
      (nextReviews, meta) => {
        if (cancelled) return;
        setLiveReviews(nextReviews);
        if (!hasLoadedOlderPageRef.current) {
          reviewCursorDocRef.current = meta.lastDoc;
          setHasMoreReviews(meta.hasMore);
        }
        reviewsLoaded = true;
        markLoaded();
      },
      handleSyncError,
      REVIEWS_PAGE_SIZE
    );

    const unsubCapas = subscribeWorkspaceCapas(
      uid,
      (nextCapas) => {
        if (cancelled) return;
        setCapas(nextCapas);
        capasLoaded = true;
        markLoaded();
      },
      handleSyncError
    );

    return () => {
      cancelled = true;
      unsubElements();
      unsubGroups();
      unsubReviews();
      unsubCapas();
    };
  }, [authReady, uid, stopAllTimers, dismissSyncPopup, showSyncPopup]);

  const handleLoadMoreReviews = useCallback(async () => {
    if (!uid || !hasMoreReviews || isLoadingMoreReviews || !reviewCursorDocRef.current) return;
    setIsLoadingMoreReviews(true);
    setCloudError(null);
    try {
      const page = await fetchReviewsPage(uid, {
        pageSize: REVIEWS_PAGE_SIZE,
        cursor: reviewCursorDocRef.current,
      });
      hasLoadedOlderPageRef.current = true;
      reviewCursorDocRef.current = page.lastDoc;
      setHasMoreReviews(page.hasMore);
      setOlderReviews((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const merged = [...prev];
        for (const r of page.reviews) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
        return merged;
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat riwayat berikutnya.';
      setCloudError(msg);
    } finally {
      setIsLoadingMoreReviews(false);
    }
  }, [uid, hasMoreReviews, isLoadingMoreReviews]);

  const handleManualSync = useCallback(async () => {
    if (!uid || isManualSyncing) return;
    setIsManualSyncing(true);
    setCloudError(null);
    try {
      const [elData, reviewPage, capaList, count] = await Promise.all([
        fetchUserElementsAndGroups(uid),
        fetchReviewsPage(uid, { pageSize: REVIEWS_PAGE_SIZE }),
        fetchWorkspaceCapas(uid),
        fetchReviewsCount(uid),
      ]);
      setElements(elData.elements);
      setGroups(elData.groups);
      setLiveReviews(reviewPage.reviews);
      if (!hasLoadedOlderPageRef.current) {
        reviewCursorDocRef.current = reviewPage.lastDoc;
        setHasMoreReviews(reviewPage.hasMore);
      }
      setCapas(capaList);
      if (count !== null) setTotalReviewsCount(count);
      showSyncPopup('Sudah sinkron');
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : String(err);
      let msg = 'Gagal menyinkronkan data dari cloud. Silakan coba lagi.';
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.error?.includes('Quota exceeded')) {
          msg = 'Kuota harian Firestore tercapai. Data lokal sementara tetap dapat digunakan.';
        } else if (parsed?.error?.includes('Missing or insufficient permissions')) {
          msg = 'Izin akses Firestore ditolak. Pastikan akun Google Anda terdaftar dan aktif di Panel Admin.';
        }
      } catch {
        // Keep friendly Indonesian message
      }
      setCloudError(msg);
    } finally {
      setIsManualSyncing(false);
    }
  }, [uid, isManualSyncing, showSyncPopup]);

  const selectedElement = useMemo(
    () => workspaceElements.find((e) => e.elementId === selectedElementId) ?? workspaceElements[0],
    [workspaceElements, selectedElementId]
  );

  const selectedGroupMeta = useMemo(
    () => groups.find((g) => g.groupId === selectedElement.group) ?? DEFAULT_GROUPS[0],
    [groups, selectedElement.group]
  );

  const handleSaveCriteria = useCallback(
    async (
      element: Smk2Element,
      updates: {
        title: string;
        criteria: string;
        scoringRubric: ScoringRubricRow[];
        maxScore: number;
      }
    ) => {
      if (uid) {
        const rawElement = elements.find((el) => el.elementId === element.elementId) ?? element;
        const updated = await saveElementConfig(uid, rawElement, updates);
        setElements((prev) =>
          prev.map((el) => (el.elementId === updated.elementId ? updated : el))
        );
      } else {
        setElements((prev) =>
          prev.map((el) =>
            el.elementId === element.elementId
              ? {
                  ...el,
                  title: updates.title || `Elemen ${el.code}`,
                  criteria: updates.criteria,
                  scoringRubric: updates.scoringRubric,
                  maxScore: updates.maxScore,
                  isConfigured: updates.criteria.trim().length > 0,
                  updatedAt: new Date(),
                }
              : el
          )
        );
      }
    },
    [uid, elements]
  );

  const handleReviewCompleted = useCallback(
    async (
      element: Smk2Element,
      result: ReviewAnalysisResult,
      meta: {
        title: string;
        criteria: string;
        scoringRubric: ScoringRubricRow[];
        maxScore: number;
        reportSourceType: ReportSourceType;
        attachmentName: string;
        reportExcerpt: string;
        auditPeriod: string;
      }
    ): Promise<SavedReviewRecord> => {
      const now = new Date();
      const actorEmail = user?.email ?? '';
      if (uid) {
        const rawElement = elements.find((el) => el.elementId === element.elementId) ?? element;
        const { review, updatedElement } = await saveReviewResult(uid, rawElement, result, {
          ...meta,
          reviewedByEmail: actorEmail,
        });
        setElements((prev) =>
          prev.map((el) => (el.elementId === updatedElement.elementId ? updatedElement : el))
        );
        setLiveReviews((prev) =>
          prev.some((r) => r.id === review.id) ? prev : [review, ...prev]
        );
        setTotalReviewsCount((prev) => (prev !== null ? prev + 1 : null));
        return review;
      } else {
        const localReview: SavedReviewRecord = {
          ...result,
          id: `local-${Date.now()}`,
          ownerId: 'local',
          elementId: element.elementId,
          elementCode: element.code,
          elementGroup: element.group,
          elementTitle: meta.title,
          criteriaSnapshot: meta.criteria,
          maxScore: meta.maxScore,
          reportSourceType: meta.reportSourceType,
          attachmentName: meta.attachmentName,
          reportExcerpt: meta.reportExcerpt,
          auditPeriod: meta.auditPeriod,
          reviewedByEmail: actorEmail || undefined,
          createdAt: now,
        };
        setElements((prev) =>
          prev.map((el) =>
            el.elementId === element.elementId
              ? {
                  ...el,
                  title: meta.title,
                  criteria: meta.criteria,
                  scoringRubric: meta.scoringRubric,
                  maxScore: meta.maxScore,
                  lastScore: result.estimatedScore,
                  lastPercentage: result.percentage,
                  lastStatus: result.complianceLabel,
                  lastReviewedAt: now,
                  updatedAt: now,
                  isConfigured: meta.criteria.trim().length > 0,
                }
              : el
          )
        );
        setLiveReviews((prev) => [localReview, ...prev]);
        return localReview;
      }
    },
    [uid, user?.email, elements]
  );

  const handleUpdateElementJob = useCallback(
    (
      elementId: string,
      patch: Partial<ElementReviewJobState>
    ) => {
      setElementJobs((prev) => ({
        ...prev,
        [elementId]: {
          ...(prev[elementId] ?? EMPTY_JOB_STATE),
          ...patch,
        },
      }));
    },
    []
  );

  const handleStartAnalysis = useCallback(
    (req: ElementAnalysisRequest) => {
      const elementId = req.element.elementId;
      if (runningElementIdsRef.current.has(elementId)) return;
      runningElementIdsRef.current.add(elementId);

      stopElementTimer(elementId);
      handleUpdateElementJob(elementId, {
        isAnalyzing: true,
        progress: 8,
        stage: getAnalysisStageLabel(8),
        error: null,
      });

      const startTime = Date.now();
      progressTimersRef.current[elementId] = window.setInterval(() => {
        const elapsedSec = (Date.now() - startTime) / 1000;
        const next = Math.min(95, Math.round(8 + 87 * (1 - Math.exp(-elapsedSec / 14))));
        handleUpdateElementJob(elementId, {
          progress: next,
          stage: getAnalysisStageLabel(next),
        });
      }, 250);

      void (async () => {
        try {
          const idToken = await getIdToken();
          const response = await fetch('/api/review', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              elementCode: req.element.code,
              elementTitle: req.title,
              groupLabel: req.groupLabel,
              criteria: req.criteria,
              scoringRubric: req.scoringRubric,
              maxScore: req.maxScore,
              reportText: '',
              additionalNotes: req.specialFocus,
              attachment: {
                name: req.attachment.name,
                mimeType: req.attachment.mimeType,
                dataBase64: req.attachment.dataBase64,
              },
            }),
          });

          const payload = await response.json();
          if (!response.ok) {
            const errText = String(payload?.error ?? '');
            if (
              response.status === 429 ||
              errText.includes('RESOURCE_EXHAUSTED') ||
              errText.includes('Kuota API Gemini')
            ) {
              setQuotaExhausted(true);
            }
            throw new Error(errText || 'Terjadi kendala saat menganalisis laporan.');
          }

          setQuotaExhausted(false);
          stopElementTimer(elementId);

          const result = payload as ReviewAnalysisResult;
          const nowLabel = new Intl.DateTimeFormat('id-ID', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date());

          const reviewPeriod = activeWritePeriod;
          handleUpdateElementJob(elementId, {
            isAnalyzing: false,
            progress: 100,
            stage: getAnalysisStageLabel(100),
            error: null,
            activeResult: result,
            resultMeta: {
              elementCode: req.element.code,
              elementTitle: req.title,
              groupLabel: req.groupLabel,
              maxScore: req.maxScore,
              reviewedAtLabel: nowLabel,
              attachmentName: req.attachment.name,
              auditPeriod: reviewPeriod,
            },
          });

          try {
            const savedReview = await handleReviewCompleted(req.element, result, {
              title: req.title,
              criteria: req.criteria,
              scoringRubric: req.scoringRubric,
              maxScore: req.maxScore,
              reportSourceType: 'file',
              attachmentName: req.attachment.name,
              reportExcerpt: '',
              auditPeriod: reviewPeriod,
            });
            handleUpdateElementJob(elementId, {
              resultMeta: {
                elementCode: req.element.code,
                elementTitle: req.title,
                groupLabel: req.groupLabel,
                maxScore: req.maxScore,
                reviewedAtLabel: nowLabel,
                attachmentName: req.attachment.name,
                auditPeriod: reviewPeriod,
                reviewId: savedReview.id,
              },
            });
          } catch (saveErr: unknown) {
            const saveMsg =
              saveErr instanceof Error
                ? saveErr.message
                : 'Gagal menyimpan hasil review ke cloud.';
            handleUpdateElementJob(elementId, {
              error: `Analisis selesai, namun gagal menyimpan riwayat: ${saveMsg}`,
            });
          }
        } catch (err: unknown) {
          stopElementTimer(elementId);
          const msg = err instanceof Error ? err.message : 'Gagal menghubungi layanan analisis.';
          handleUpdateElementJob(elementId, {
            isAnalyzing: false,
            progress: 0,
            stage: '',
            error: msg,
          });
        } finally {
          stopElementTimer(elementId);
          runningElementIdsRef.current.delete(elementId);
        }
      })();
    },
    [activeWritePeriod, getIdToken, handleReviewCompleted, handleUpdateElementJob, stopElementTimer]
  );

  const handleUpdateGroupLabel = useCallback(
    async (groupId: ElementGroup, label: string) => {
      if (uid) {
        const saved = await saveGroupLabel(uid, groupId, label);
        setGroups((prev) =>
          prev.map((g) => (g.groupId === groupId ? { ...g, label: saved } : g))
        );
      } else {
        setGroups((prev) =>
          prev.map((g) => (g.groupId === groupId ? { ...g, label } : g))
        );
      }
    },
    [uid]
  );

  const handleImportElements = useCallback(
    async (
      updates: Array<{
        code: string;
        title?: string;
        criteria?: string;
        scoringRubric?: ScoringRubricRow[];
        maxScore?: number;
      }>
    ) => {
      const normalize = (c: string) => c.trim().replaceAll('-', '.').toLowerCase();
      const updateMap = new Map(updates.map((u) => [normalize(u.code), u]));
      const nextElements = elements.map((el) => {
        const u = updateMap.get(normalize(el.code));
        if (!u) return el;
        const nextCriteria = u.criteria !== undefined ? u.criteria : el.criteria;
        const nextRubric = Array.isArray(u.scoringRubric) ? u.scoringRubric : el.scoringRubric;
        const nextMax =
          u.maxScore !== undefined &&
          Number.isFinite(u.maxScore) &&
          u.maxScore >= FIELD_LIMITS.maxScoreMin &&
          u.maxScore <= FIELD_LIMITS.maxScoreMax
            ? u.maxScore
            : el.maxScore;
        return {
          ...el,
          title: u.title && u.title.trim() ? u.title.trim() : el.title,
          criteria: nextCriteria,
          scoringRubric: nextRubric,
          maxScore: nextMax,
          isConfigured: nextCriteria.trim().length > 0,
          updatedAt: new Date(),
        };
      });

      const changed = nextElements.filter((el) => updateMap.has(normalize(el.code)));
      if (uid && changed.length > 0) {
        await saveBatchElementConfigs(uid, changed);
      }
      setElements(nextElements);
    },
    [elements, uid]
  );

  const handleDeleteReview = useCallback(
    async (reviewId: string) => {
      if (uid && !reviewId.startsWith('local-')) {
        await deleteReviewRecord(uid, reviewId);
      }
      setLiveReviews((prev) => prev.filter((r) => r.id !== reviewId));
      setOlderReviews((prev) => prev.filter((r) => r.id !== reviewId));
      setTotalReviewsCount((prev) => (prev !== null ? Math.max(0, prev - 1) : null));
    },
    [uid]
  );

  const handleCreateCapa = useCallback(
    async (input: CapaDraftInput) => {
      const actorEmail = user?.email ?? '';
      if (uid) {
        const created = await createCapaItem(uid, input, actorEmail);
        setCapas((prev) => (prev.some((c) => c.id === created.id) ? prev : [created, ...prev]));
      }
    },
    [uid, user?.email]
  );

  const handleUpdateCapa = useCallback(
    async (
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
    ) => {
      if (!uid) return;
      await updateCapaItem(uid, capaId, updates, user?.email ?? '');
    },
    [uid, user?.email]
  );

  const handleDeleteCapa = useCallback(
    async (capaId: string) => {
      if (!uid) return;
      await deleteCapaItem(uid, capaId);
      setCapas((prev) => prev.filter((c) => c.id !== capaId));
    },
    [uid]
  );

  const handleCreateCapaFromImprovement = useCallback(
    async (
      target: {
        elementId: string;
        elementCode: string;
        elementGroup: ElementGroup;
        elementTitle: string;
      },
      imp: ImprovementItem,
      auditPeriod: string,
      sourceReviewId = ''
    ) => {
      const safeIssue = imp.issue.trim().slice(0, 500);
      if (!safeIssue) return;
      const key = buildCapaDedupKey(target.elementId, safeIssue, auditPeriod);
      if (capaDedupSet.has(key)) return;
      await handleCreateCapa({
        elementId: target.elementId,
        elementCode: target.elementCode,
        elementGroup: target.elementGroup,
        elementTitle: target.elementTitle.trim().slice(0, 180) || `Elemen ${target.elementCode}`,
        auditPeriod,
        sourceReviewId: sourceReviewId.trim().slice(0, 128),
        priority: imp.priority,
        status: 'open',
        issue: safeIssue,
        actionPlan: (imp.suggestion ?? '').trim().slice(0, 1200),
        artifactNeeded: (imp.artifactNeeded ?? '').trim().slice(0, 300),
        pic: (imp.ownerRole ?? '').trim().slice(0, 160),
        acceptanceCriteria: (imp.acceptanceCriteria ?? '').trim().slice(0, 400),
        dueDate: '',
        evidenceNote: '',
      });
    },
    [capaDedupSet, handleCreateCapa]
  );

  const handleCreateAllCapasFromImprovements = useCallback(
    async (
      target: {
        elementId: string;
        elementCode: string;
        elementGroup: ElementGroup;
        elementTitle: string;
      },
      imps: ImprovementItem[],
      auditPeriod: string,
      sourceReviewId = ''
    ): Promise<number> => {
      let count = 0;
      const seen = new Set(capaDedupSet);
      for (const imp of imps) {
        const safeIssue = imp.issue.trim().slice(0, 500);
        if (!safeIssue) continue;
        const key = buildCapaDedupKey(target.elementId, safeIssue, auditPeriod);
        if (seen.has(key)) continue;
        seen.add(key);
        await handleCreateCapa({
          elementId: target.elementId,
          elementCode: target.elementCode,
          elementGroup: target.elementGroup,
          elementTitle: target.elementTitle.trim().slice(0, 180) || `Elemen ${target.elementCode}`,
          auditPeriod,
          sourceReviewId: sourceReviewId.trim().slice(0, 128),
          priority: imp.priority,
          status: 'open',
          issue: safeIssue,
          actionPlan: (imp.suggestion ?? '').trim().slice(0, 1200),
          artifactNeeded: (imp.artifactNeeded ?? '').trim().slice(0, 300),
          pic: (imp.ownerRole ?? '').trim().slice(0, 160),
          acceptanceCriteria: (imp.acceptanceCriteria ?? '').trim().slice(0, 400),
          dueDate: '',
          evidenceNote: '',
        });
        count += 1;
      }
      return count;
    },
    [capaDedupSet, handleCreateCapa]
  );

  const pendingFindingsSync = useMemo(() => {
    const latestReviews = getLatestReviewsByElementForPeriod(reviews, selectedPeriod);
    const seen = new Set(capaDedupSet);
    const pending: CapaDraftInput[] = [];
    let skipped = 0;

    for (const review of latestReviews) {
      const drafts = extractFindingsFromReview(review);
      for (const draft of drafts) {
        const key = buildCapaDedupKey(draft.elementId, draft.issue, draft.auditPeriod);
        if (seen.has(key)) {
          skipped += 1;
          continue;
        }
        seen.add(key);
        pending.push(draft);
      }
    }

    return { pending, skipped };
  }, [reviews, selectedPeriod, capaDedupSet]);

  const handleSyncFindingsToCapa = useCallback(async (): Promise<{
    added: number;
    skipped: number;
  }> => {
    if (!uid || isSyncingFindings) {
      return { added: 0, skipped: pendingFindingsSync.skipped };
    }
    const { pending, skipped } = pendingFindingsSync;
    if (pending.length === 0) {
      return { added: 0, skipped };
    }
    setIsSyncingFindings(true);
    let added = 0;
    try {
      for (const draft of pending) {
        await handleCreateCapa(draft);
        added += 1;
      }
      return { added, skipped };
    } finally {
      setIsSyncingFindings(false);
    }
  }, [uid, isSyncingFindings, pendingFindingsSync, handleCreateCapa]);

  const handleOpenElementFromSummary = (elementId: string) => {
    setSelectedElementId(elementId);
    setActiveView('review');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-slate-700" />
        <p className="text-xs font-medium">Memeriksa sesi akun...</p>
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <AccessGate
        onAdminMode={panelMode === 'admin'}
        onOpenAdmin={() => navigatePanel('admin')}
        onBackToApp={() => navigatePanel('app')}
      />
    );
  }

  if (panelMode === 'admin') {
    if (!isAdmin) {
      return (
        <div className="min-h-screen bg-slate-950 flex flex-col justify-center items-center px-4 py-10">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-5">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-950/60 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <ShieldX className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-bold text-white tracking-tight">Akses Khusus Admin</h1>
              <p className="text-sm text-slate-400 leading-relaxed">
                Akun <strong className="text-slate-200 break-all">{user?.email}</strong> tidak
                memiliki hak akses Administrator untuk mengelola daftar email.
              </p>
            </div>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => navigatePanel('app')}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-semibold text-sm py-3 px-4 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kembali ke E-Audit</span>
              </button>
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="w-full inline-flex items-center justify-center rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-300 font-medium text-xs py-2.5 px-4 transition-colors cursor-pointer"
              >
                Ganti Akun Google
              </button>
            </div>
          </div>
        </div>
      );
    }

    return <AdminPanel onBackToApp={() => navigatePanel('app')} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <TopBar
        activeView={activeView}
        onChangeView={setActiveView}
        onToggleMobileSidebar={() => setMobileSidebarOpen((v) => !v)}
        showSidebarToggle={activeView === 'review'}
        isAdmin={isAdmin}
        onOpenAdmin={() => navigatePanel('admin')}
        isSyncing={isLoadingCloud || isManualSyncing}
        onSync={() => void handleManualSync()}
      />
      {quotaExhausted && (
        <div
          role="status"
          className="no-print bg-rose-50 border-b border-rose-200 px-4 sm:px-6 py-2 flex items-center justify-between gap-3 text-xs font-semibold text-rose-800"
        >
          <div className="flex-1 flex items-center justify-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>Kuota Habis untuk hari ini</span>
          </div>
          <button
            type="button"
            onClick={() => setQuotaExhausted(false)}
            className="text-rose-700 hover:text-rose-900 cursor-pointer"
            aria-label="Tutup pemberitahuan kuota"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <MobileNavBar activeView={activeView} onChangeView={setActiveView} />

      {(authError || cloudError) && (
        <div className="no-print bg-rose-50 border-b border-rose-200 px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{authError || cloudError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              clearAuthError();
              setCloudError(null);
            }}
            className="text-rose-700 hover:text-rose-900 cursor-pointer"
            aria-label="Tutup pemberitahuan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeView === 'review' ? (
        <div className="flex flex-1 min-h-0">
          <ElementSidebar
            elements={workspaceElements}
            groups={groups}
            selectedElementId={selectedElementId}
            selectedPeriod={workspacePeriod}
            availablePeriods={availablePeriods}
            onChangePeriod={handleChangePeriod}
            onAddPeriod={handleAddPeriod}
            elementJobs={elementJobs}
            onSelectElement={setSelectedElementId}
            mobileOpen={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
          />
          <main className="flex-1 min-w-0">
            <ReviewWorkspace
              elements={workspaceElements}
              selectedElement={selectedElement}
              groupMeta={selectedGroupMeta}
              isAuthenticated={Boolean(user)}
              isSyncing={isLoadingCloud}
              jobState={elementJobs[selectedElement.elementId] ?? EMPTY_JOB_STATE}
              availablePeriods={availablePeriods}
              activeWritePeriod={workspacePeriod}
              onChangeWritePeriod={handleChangePeriod}
              onAddPeriod={handleAddPeriod}
              existingCapaIssues={getExistingCapaIssuesForElement(
                selectedElement.elementId,
                elementJobs[selectedElement.elementId]?.resultMeta?.auditPeriod ?? workspacePeriod
              )}
              onAddCapaFromWorkspace={(imp, auditPeriod, sourceReviewId) =>
                handleCreateCapaFromImprovement(
                  {
                    elementId: selectedElement.elementId,
                    elementCode: selectedElement.code,
                    elementGroup: selectedElement.group,
                    elementTitle: selectedElement.title,
                  },
                  imp,
                  auditPeriod,
                  sourceReviewId
                )
              }
              onAddAllCapasFromWorkspace={(imps, auditPeriod, sourceReviewId) =>
                handleCreateAllCapasFromImprovements(
                  {
                    elementId: selectedElement.elementId,
                    elementCode: selectedElement.code,
                    elementGroup: selectedElement.group,
                    elementTitle: selectedElement.title,
                  },
                  imps,
                  auditPeriod,
                  sourceReviewId
                )
              }
              onSelectElement={setSelectedElementId}
              onSaveCriteria={handleSaveCriteria}
              onUpdateJob={handleUpdateElementJob}
              onStartAnalysis={handleStartAnalysis}
              onSignInPrompt={() => void signInWithGoogle()}
            />
          </main>
        </div>
      ) : activeView === 'summary' ? (
        <main className="flex-1 min-w-0">
          <SummaryView
            elements={elements}
            groups={groups}
            reviews={reviews}
            availablePeriods={availablePeriods}
            selectedPeriod={selectedPeriod}
            onChangePeriod={handleChangePeriod}
            onAddPeriod={handleAddPeriod}
            getExistingCapaIssuesForElement={getExistingCapaIssuesForElement}
            onAddCapaFromReview={(review, imp) =>
              handleCreateCapaFromImprovement(
                {
                  elementId: review.elementId,
                  elementCode: review.elementCode,
                  elementGroup: review.elementGroup,
                  elementTitle: review.elementTitle,
                },
                imp,
                getReviewPeriod(review),
                review.id
              )
            }
            onAddAllCapasFromReview={(review, imps) =>
              handleCreateAllCapasFromImprovements(
                {
                  elementId: review.elementId,
                  elementCode: review.elementCode,
                  elementGroup: review.elementGroup,
                  elementTitle: review.elementTitle,
                },
                imps,
                getReviewPeriod(review),
                review.id
              )
            }
            onOpenElement={handleOpenElementFromSummary}
            onUpdateGroupLabel={handleUpdateGroupLabel}
            onImportElements={handleImportElements}
          />
        </main>
      ) : activeView === 'analytics' ? (
        <main className="flex-1 min-w-0">
          <AnalyticsDashboardView
            elements={elements}
            groups={groups}
            reviews={reviews}
            capas={capas}
            availablePeriods={availablePeriods}
            selectedPeriod={selectedPeriod}
            onChangePeriod={handleChangePeriod}
            onAddPeriod={handleAddPeriod}
            hasMoreReviews={hasMoreReviews}
            isLoadingMoreReviews={isLoadingMoreReviews}
            totalReviewsCount={totalReviewsCount}
            onLoadMoreReviews={() => void handleLoadMoreReviews()}
            onOpenElement={handleOpenElementFromSummary}
            onOpenCapaTracker={() => setActiveView('capa')}
          />
        </main>
      ) : activeView === 'capa' ? (
        <main className="flex-1 min-w-0">
          <CapaTrackerView
            capas={capas}
            elements={elements}
            groups={groups}
            availablePeriods={availablePeriods}
            selectedPeriod={selectedPeriod}
            activeWritePeriod={workspacePeriod}
            onChangePeriod={handleChangePeriod}
            onAddPeriod={handleAddPeriod}
            isLoading={isLoadingCapas}
            onCreateCapa={handleCreateCapa}
            onUpdateCapa={handleUpdateCapa}
            onDeleteCapa={handleDeleteCapa}
            onOpenElement={handleOpenElementFromSummary}
            unsyncedFindingsCount={pendingFindingsSync.pending.length}
            isSyncingFindings={isSyncingFindings}
            onSyncFromReviews={handleSyncFindingsToCapa}
            hasMoreReviews={hasMoreReviews}
            isLoadingMoreReviews={isLoadingMoreReviews}
            onLoadMoreReviews={() => void handleLoadMoreReviews()}
          />
        </main>
      ) : (
        <main className="flex-1 min-w-0">
          <HistoryView
            reviews={reviews}
            groups={groups}
            availablePeriods={availablePeriods}
            selectedPeriod={selectedPeriod}
            onChangePeriod={handleChangePeriod}
            onAddPeriod={handleAddPeriod}
            isLoading={isLoadingCloud}
            isAuthenticated={Boolean(user)}
            hasMoreReviews={hasMoreReviews}
            isLoadingMoreReviews={isLoadingMoreReviews}
            totalReviewsCount={totalReviewsCount}
            onLoadMoreReviews={() => void handleLoadMoreReviews()}
            getExistingCapaIssuesForElement={getExistingCapaIssuesForElement}
            onAddCapaFromReview={(review, imp) =>
              handleCreateCapaFromImprovement(
                {
                  elementId: review.elementId,
                  elementCode: review.elementCode,
                  elementGroup: review.elementGroup,
                  elementTitle: review.elementTitle,
                },
                imp,
                getReviewPeriod(review),
                review.id
              )
            }
            onAddAllCapasFromReview={(review, imps) =>
              handleCreateAllCapasFromImprovements(
                {
                  elementId: review.elementId,
                  elementCode: review.elementCode,
                  elementGroup: review.elementGroup,
                  elementTitle: review.elementTitle,
                },
                imps,
                getReviewPeriod(review),
                review.id
              )
            }
            onDeleteReview={handleDeleteReview}
            onSignInPrompt={() => void signInWithGoogle()}
          />
        </main>
      )}

      <footer className="no-print border-t border-slate-200 bg-white px-6 py-4 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
        <span>E-Audit SMK2 IPP Kalteng-1 · PT. SKS Listrik Kalimantan (IPP3 Kalteng-1 2x100MW)</span>
        <span className="tabular-nums">97 Elemen (A.1.a – E.6.a)</span>
      </footer>

      {syncPopupMessage && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-5 right-5 z-50 flex items-center gap-2.5 bg-white border border-emerald-200 shadow-lg rounded-xl px-4 py-3 text-sm font-semibold text-emerald-800"
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{syncPopupMessage}</span>
          <button
            type="button"
            onClick={dismissSyncPopup}
            className="ml-1 text-emerald-600 hover:text-emerald-900 cursor-pointer"
            aria-label="Tutup pemberitahuan sinkronisasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
