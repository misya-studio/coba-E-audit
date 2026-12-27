import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  BOOTSTRAP_ADMIN_EMAILS,
  deleteAllowedEmail,
  fetchAllowedEmails,
  isBootstrapAdminEmail,
  isValidEmailAddress,
  normalizeEmail,
  saveAllowedEmail,
} from '../lib/firestoreService.ts';
import type { AllowedEmailRecord, UserRole } from '../types/smk2.ts';

interface AdminPanelProps {
  onBackToApp: () => void;
}

type FilterMode = 'all' | 'active' | 'inactive' | 'admin';

function formatDateId(date: Date): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return '-';
  }
}

function getFriendlyError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.error === 'string') {
      if (parsed.error.includes('Missing or insufficient permissions')) {
        return 'Izin akses ditolak. Pastikan Anda masuk menggunakan akun Admin yang aktif.';
      }
      if (parsed.error.includes('Quota exceeded')) {
        return 'Kuota harian database tercapai. Silakan coba lagi nanti.';
      }
      return parsed.error;
    }
  } catch {
    // Plain string error
  }
  return raw || fallback;
}

function mergeWithBootstrapAdmins(records: AllowedEmailRecord[]): AllowedEmailRecord[] {
  const map = new Map<string, AllowedEmailRecord>();
  for (const r of records) {
    const normalized = normalizeEmail(r.email);
    const protectedAdmin = isBootstrapAdminEmail(normalized);
    map.set(normalized, {
      ...r,
      email: normalized,
      role: protectedAdmin ? 'admin' : r.role,
      enabled: protectedAdmin ? true : r.enabled,
      isBootstrapAdmin: protectedAdmin,
    });
  }

  for (const adminEmail of BOOTSTRAP_ADMIN_EMAILS) {
    const normalized = normalizeEmail(adminEmail);
    if (!map.has(normalized)) {
      map.set(normalized, {
        email: normalized,
        label: normalized === 'smk2.slk@gmail.com' ? 'Akun Operasional Utama' : 'Admin Utama Sistem',
        role: 'admin',
        enabled: true,
        addedBy: 'Sistem',
        createdAt: new Date(0),
        updatedAt: new Date(0),
        isBootstrapAdmin: true,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isBootstrapAdmin !== b.isBootstrapAdmin) {
      return a.isBootstrapAdmin ? -1 : 1;
    }
    if (a.role !== b.role) {
      return a.role === 'admin' ? -1 : 1;
    }
    return a.email.localeCompare(b.email);
  });
}

export function AdminPanel({ onBackToApp }: AdminPanelProps) {
  const { user, signOutUser } = useAuth();
  const actorEmail = normalizeEmail(user?.email ?? '');

  const [records, setRecords] = useState<AllowedEmailRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [deleteTarget, setDeleteTarget] = useState<AllowedEmailRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadEmails = useCallback(async (showSpinner = true) => {
    if (showSpinner) setIsLoading(true);
    else setIsRefreshing(true);
    setErrorMessage(null);
    try {
      const list = await fetchAllowedEmails();
      setRecords(mergeWithBootstrapAdmins(list));
    } catch (err) {
      if (showSpinner) {
        setRecords((prev) => (prev.length > 0 ? prev : mergeWithBootstrapAdmins([])));
      }
      setErrorMessage(getFriendlyError(err, 'Gagal memuat daftar email yang diizinkan.'));
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadEmails(true);
  }, [loadEmails]);

  const stats = useMemo(() => {
    const total = records.length;
    const active = records.filter((r) => r.enabled).length;
    const admins = records.filter((r) => r.role === 'admin' && r.enabled).length;
    return { total, active, admins };
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (filterMode === 'active' && !r.enabled) return false;
      if (filterMode === 'inactive' && r.enabled) return false;
      if (filterMode === 'admin' && r.role !== 'admin') return false;
      if (!q) return true;
      return (
        r.email.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q) ||
        r.addedBy.toLowerCase().includes(q)
      );
    });
  }, [records, searchQuery, filterMode]);

  const handleAddEmail = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const normalized = normalizeEmail(newEmail);
    if (!normalized) {
      setErrorMessage('Masukkan alamat email Google yang ingin ditambahkan.');
      return;
    }
    if (!isValidEmailAddress(normalized)) {
      setErrorMessage('Format alamat email Google tidak valid.');
      return;
    }
    if (!actorEmail) {
      setErrorMessage('Sesi akun admin tidak valid. Silakan masuk ulang.');
      return;
    }

    const existing = records.find((r) => r.email === normalized);
    if (existing?.isBootstrapAdmin) {
      setErrorMessage('Email ini sudah terdaftar sebagai Admin Utama sistem.');
      return;
    }

    setIsSubmitting(true);
    try {
      const trimmedLabel = newLabel.trim().slice(0, 120);
      await saveAllowedEmail(
        normalized,
        {
          label: trimmedLabel,
          role: newRole,
          enabled: true,
        },
        actorEmail
      );
      const now = new Date();
      setRecords((prev) => {
        const withoutTarget = prev.filter((r) => r.email !== normalized);
        return mergeWithBootstrapAdmins([
          ...withoutTarget,
          {
            email: normalized,
            label: trimmedLabel,
            role: newRole,
            enabled: true,
            addedBy: actorEmail,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            isBootstrapAdmin: false,
          },
        ]);
      });
      setNewEmail('');
      setNewLabel('');
      setNewRole('user');
      setSuccessMessage(
        existing
          ? `Akses untuk ${normalized} berhasil diperbarui dan diaktifkan.`
          : `Email ${normalized} berhasil ditambahkan dan kini dapat masuk ke E-Audit.`
      );
      await loadEmails(false);
    } catch (err) {
      setErrorMessage(getFriendlyError(err, 'Gagal menyimpan email baru.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleEnabled = async (record: AllowedEmailRecord) => {
    if (record.isBootstrapAdmin || !actorEmail) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setBusyEmail(record.email);
    try {
      const nextEnabled = !record.enabled;
      await saveAllowedEmail(
        record.email,
        {
          label: record.label,
          role: record.role,
          enabled: nextEnabled,
        },
        actorEmail
      );
      const now = new Date();
      setRecords((prev) =>
        mergeWithBootstrapAdmins(
          prev.map((r) =>
            r.email === record.email
              ? { ...r, enabled: nextEnabled, addedBy: actorEmail, updatedAt: now }
              : r
          )
        )
      );
      setSuccessMessage(
        nextEnabled
          ? `Akses untuk ${record.email} telah diaktifkan kembali.`
          : `Akses untuk ${record.email} telah dinonaktifkan.`
      );
      await loadEmails(false);
    } catch (err) {
      setErrorMessage(getFriendlyError(err, 'Gagal memperbarui status akses email.'));
    } finally {
      setBusyEmail(null);
    }
  };

  const handleChangeRole = async (record: AllowedEmailRecord, nextRole: UserRole) => {
    if (record.isBootstrapAdmin || record.role === nextRole || !actorEmail) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setBusyEmail(record.email);
    try {
      await saveAllowedEmail(
        record.email,
        {
          label: record.label,
          role: nextRole,
          enabled: record.enabled,
        },
        actorEmail
      );
      const now = new Date();
      setRecords((prev) =>
        mergeWithBootstrapAdmins(
          prev.map((r) =>
            r.email === record.email
              ? { ...r, role: nextRole, addedBy: actorEmail, updatedAt: now }
              : r
          )
        )
      );
      setSuccessMessage(
        `Peran ${record.email} berhasil diubah menjadi ${
          nextRole === 'admin' ? 'Admin' : 'Pengguna'
        }.`
      );
      await loadEmails(false);
    } catch (err) {
      setErrorMessage(getFriendlyError(err, 'Gagal mengubah peran akun.'));
    } finally {
      setBusyEmail(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteTarget.isBootstrapAdmin) return;
    setIsDeleting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    const removedEmail = deleteTarget.email;
    try {
      await deleteAllowedEmail(removedEmail);
      setRecords((prev) => prev.filter((r) => r.email !== removedEmail));
      setSuccessMessage(`Email ${removedEmail} berhasil dihapus dari daftar akses.`);
      setDeleteTarget(null);
      await loadEmails(false);
    } catch (err) {
      setErrorMessage(getFriendlyError(err, 'Gagal menghapus email dari daftar akses.'));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      {/* Separate dark institutional Admin header */}
      <header className="sticky top-0 z-30 bg-slate-900 border-b border-slate-800 text-white px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold tracking-tight truncate">
                Panel Admin — Akses E-Audit SMK2
              </h1>
              <p className="hidden sm:block text-[11px] text-slate-400 truncate">
                Pengelolaan daftar email Google yang diizinkan masuk dan menggunakan aplikasi
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Kembali ke E-Audit</span>
              <span className="sm:hidden">E-Audit</span>
            </button>
            <span className="hidden lg:inline text-xs text-slate-300 max-w-[180px] truncate">
              {user?.email}
            </span>
            <button
              type="button"
              onClick={signOutUser}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* KPI summary row */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">Total Email Terdaftar</p>
              <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">{stats.total}</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">Status Aktif</p>
              <p className="text-2xl font-bold text-emerald-700 tabular-nums mt-0.5">
                {stats.active}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl bg-red-50 text-red-700 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">Administrator Aktif</p>
              <p className="text-2xl font-bold text-red-700 tabular-nums mt-0.5">{stats.admins}</p>
            </div>
          </div>
        </section>

        {/* Notifications */}
        {errorMessage && (
          <div
            role="alert"
            className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm text-rose-800"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span className="leading-relaxed">{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-rose-700 hover:text-rose-900 cursor-pointer shrink-0"
              aria-label="Tutup pesan error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm text-emerald-800"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span className="leading-relaxed">{successMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessMessage(null)}
              className="text-emerald-700 hover:text-emerald-900 cursor-pointer shrink-0"
              aria-label="Tutup pesan sukses"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Add new allowed email form */}
          <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-red-600" />
                Tambah Email Google
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Akun yang didaftarkan dapat langsung masuk menggunakan Google Sign-In ke data ruang
                kerja bersama E-Audit (tersimpan di <strong>smk2.slk@gmail.com</strong>).
              </p>
            </div>

            <form onSubmit={handleAddEmail} noValidate className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="admin-new-email" className="block text-xs font-semibold text-slate-700">
                  Alamat Email Google <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-new-email"
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="contoh@gmail.com"
                    disabled={isSubmitting}
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-600 disabled:bg-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="admin-new-label" className="block text-xs font-semibold text-slate-700">
                  Nama / Unit (opsional)
                </label>
                <input
                  id="admin-new-label"
                  type="text"
                  maxLength={120}
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Misal: Tim K3L Kalteng-1"
                  disabled={isSubmitting}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-600 disabled:bg-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="admin-new-role" className="block text-xs font-semibold text-slate-700">
                  Peran Akses
                </label>
                <select
                  id="admin-new-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value === 'admin' ? 'admin' : 'user')}
                  disabled={isSubmitting}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-600 disabled:bg-slate-100"
                >
                  <option value="user">Pengguna E-Audit</option>
                  <option value="admin">Admin (Bisa Kelola Akses)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-semibold py-2.5 px-4 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>Tambahkan Email</span>
                  </>
                )}
              </button>
            </form>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-600 leading-relaxed space-y-1">
              <p className="font-semibold text-slate-700">Catatan Keamanan</p>
              <p>
                Akun <strong>Admin Utama</strong> (bertanda <em>Utama</em>) dilindungi dan tidak
                dapat dihapus atau dinonaktifkan agar panel admin tidak terkunci.
              </p>
            </div>
          </section>

          {/* Allowed emails table */}
          <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Daftar Email Diizinkan</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Perubahan aktif seketika pada login web dan akses analisis dokumen.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadEmails(false)}
                  disabled={isLoading || isRefreshing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  Muat Ulang
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari email atau nama unit..."
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-slate-900/15 focus:border-slate-600"
                  />
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'active', label: 'Aktif' },
                      { id: 'inactive', label: 'Nonaktif' },
                      { id: 'admin', label: 'Admin' },
                    ] as Array<{ id: FilterMode; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterMode(tab.id)}
                      className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        filterMode === tab.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {isLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-slate-700" />
                <span className="text-xs font-medium">Memuat daftar akses...</span>
              </div>
            ) : filteredRecords.length === 0 ? (
              <div className="py-14 px-6 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-700">Tidak ada email yang cocok</p>
                <p className="text-xs text-slate-500">
                  Ubah kata kunci pencarian atau filter untuk melihat daftar akun lainnya.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">Email &amp; Nama / Unit</th>
                      <th className="py-3 px-4">Peran</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 hidden md:table-cell">Diperbarui</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredRecords.map((record) => {
                      const isBusy = busyEmail === record.email;
                      const isSelf = record.email === actorEmail;
                      return (
                        <tr key={record.email} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3.5 px-4 align-top">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-slate-900 break-all text-xs sm:text-sm">
                                {record.email}
                              </span>
                              {record.isBootstrapAdmin && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded bg-red-100 text-red-700">
                                  Utama
                                </span>
                              )}
                              {isSelf && (
                                <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded bg-slate-200 text-slate-700">
                                  Anda
                                </span>
                              )}
                            </div>
                            {record.label && (
                              <p className="text-xs text-slate-500 mt-0.5">{record.label}</p>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            {record.isBootstrapAdmin ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
                                <ShieldCheck className="w-3.5 h-3.5 text-red-600" />
                                Admin
                              </span>
                            ) : (
                              <select
                                aria-label={`Peran untuk ${record.email}`}
                                value={record.role}
                                disabled={isBusy}
                                onChange={(e) =>
                                  void handleChangeRole(
                                    record,
                                    e.target.value === 'admin' ? 'admin' : 'user'
                                  )
                                }
                                className="text-xs font-medium bg-white border border-slate-300 rounded-md px-2 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15 disabled:opacity-50"
                              >
                                <option value="user">Pengguna</option>
                                <option value="admin">Admin</option>
                              </select>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            {record.isBootstrapAdmin ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                                Aktif
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleEnabled(record)}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
                                  record.enabled
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                    : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
                                }`}
                                title={
                                  record.enabled
                                    ? 'Klik untuk menonaktifkan akses'
                                    : 'Klik untuk mengaktifkan akses'
                                }
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : record.enabled ? (
                                  <UserCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <UserMinus className="w-3.5 h-3.5" />
                                )}
                                <span>{record.enabled ? 'Aktif' : 'Nonaktif'}</span>
                              </button>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top hidden md:table-cell text-xs text-slate-500">
                            {(() => {
                              const parsed =
                                record.updatedAt instanceof Date
                                  ? record.updatedAt
                                  : new Date(record.updatedAt);
                              if (Number.isNaN(parsed.getTime()) || parsed.getTime() === 0) {
                                return <span>Bawaan Sistem</span>;
                              }
                              return (
                                <>
                                  <div className="tabular-nums">{formatDateId(parsed)}</div>
                                  {record.addedBy && (
                                    <div className="text-[11px] text-slate-400 truncate max-w-[160px]">
                                      oleh {record.addedBy}
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </td>

                          <td className="py-3.5 px-4 align-top text-right">
                            {record.isBootstrapAdmin ? (
                              <span className="text-[11px] text-slate-400">Dilindungi</span>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setDeleteTarget(record)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-40 transition-colors cursor-pointer"
                                title={`Hapus ${record.email}`}
                                aria-label={`Hapus ${record.email}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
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
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white px-6 py-4 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>Panel Admin · E-Audit SMK2 IPP Kalteng-1</span>
          <span>PT. SKS Listrik Kalimantan</span>
        </div>
      </footer>

      {/* In-app delete confirmation modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-email-dialog-title"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-6 space-y-5">
            <div className="space-y-2">
              <h3 id="delete-email-dialog-title" className="text-base font-bold text-slate-900">
                Hapus Akses Email?
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Akun{' '}
                <strong className="font-semibold text-slate-900 break-all">
                  {deleteTarget.email}
                </strong>{' '}
                tidak akan lagi dapat masuk ke sistem E-Audit SMK2 sampai didaftarkan kembali.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 rounded-lg cursor-pointer"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Menghapus...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Ya, Hapus Akses</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
