import { AlertCircle, ArrowLeft, Loader2, Lock, Mail, ShieldCheck, ShieldX } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { InstitutionalLogoStrip } from './BrandLogos.tsx';

interface AccessGateProps {
  onAdminMode?: boolean;
  onOpenAdmin?: () => void;
  onBackToApp?: () => void;
}

export function AccessGate({ onAdminMode = false, onOpenAdmin, onBackToApp }: AccessGateProps) {
  const {
    signInWithGoogle,
    isSigningIn,
    authError,
    clearAuthError,
    deniedEmail,
    clearDeniedEmail,
  } = useAuth();

  const [emailInput, setEmailInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    clearAuthError();

    const normalized = emailInput.trim().toLowerCase();
    if (!normalized) {
      setFormError('Masukkan alamat email Google terlebih dahulu.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setFormError('Format alamat email tidak valid.');
      return;
    }

    await signInWithGoogle(normalized);
  };

  const handleRetry = () => {
    clearDeniedEmail();
    clearAuthError();
    setFormError(null);
    setEmailInput('');
  };

  if (deniedEmail) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-10">
        <div className="w-full max-w-md bg-white border border-rose-200 rounded-2xl shadow-sm p-7 sm:p-9 space-y-6 text-center">
          <div className="flex justify-center">
            <InstitutionalLogoStrip compact />
          </div>

          <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-700">
            <ShieldX className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">Tidak Ada Akses</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Email <strong className="font-semibold text-rose-700 break-all">{deniedEmail}</strong>{' '}
              belum terdaftar atau sedang dinonaktifkan untuk mengakses{' '}
              <span className="font-medium text-slate-800">E-Audit SMK2 IPP Kalteng-1</span>.
            </p>
            <p className="text-xs text-slate-500">
              Hubungi Admin sistem untuk mendaftarkan atau mengaktifkan email Google Anda.
            </p>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleRetry}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm py-3 px-4 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Coba Akun Google Lain</span>
            </button>
            {onAdminMode && onBackToApp && (
              <button
                type="button"
                onClick={onBackToApp}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs py-2.5 px-4 transition-colors cursor-pointer"
              >
                Kembali ke Halaman Utama
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen flex flex-col justify-center items-center px-4 py-10 ${
        onAdminMode ? 'bg-slate-950' : 'bg-slate-50'
      }`}
    >
      <div
        className={`w-full max-w-md rounded-2xl shadow-sm p-7 sm:p-9 space-y-6 border ${
          onAdminMode
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex flex-col items-center text-center space-y-4">
          {!onAdminMode ? (
            <InstitutionalLogoStrip />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-red-600/15 border border-red-500/30 flex items-center justify-center text-red-400">
              <ShieldCheck className="w-6 h-6" />
            </div>
          )}
          <div className="space-y-1.5">
            <div
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${
                onAdminMode ? 'text-red-400' : 'text-rose-700'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{onAdminMode ? 'Khusus Administrator' : 'Akses Terbatas'}</span>
            </div>
            <h1
              className={`text-xl font-bold tracking-tight ${
                onAdminMode ? 'text-white' : 'text-slate-900'
              }`}
            >
              {onAdminMode ? 'Panel Admin Akses' : 'E-Audit SMK2 IPP Kalteng-1'}
            </h1>
            <p
              className={`text-xs leading-relaxed ${
                onAdminMode ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {onAdminMode ? (
                <>
                  Kelola daftar email Google yang diizinkan masuk ke sistem E-Audit.
                  <br />
                  Masuk menggunakan akun Admin yang terdaftar.
                </>
              ) : (
                <>
                  PT. SKS Listrik Kalimantan (IPP3 Kalteng-1 2x100MW)
                  <br />
                  Masukkan alamat email Google Anda untuk melanjutkan ke sistem.
                </>
              )}
            </p>
          </div>
        </div>

        {(formError || authError) && (
          <div
            className={`rounded-xl border px-4 py-3 flex items-start gap-2.5 text-xs ${
              onAdminMode
                ? 'border-rose-500/40 bg-rose-950/50 text-rose-200'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1 space-y-1">
              <p className="leading-relaxed">{formError || authError}</p>
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  clearAuthError();
                }}
                className={`font-semibold underline cursor-pointer ${
                  onAdminMode ? 'text-rose-300 hover:text-white' : 'text-rose-700 hover:text-rose-900'
                }`}
              >
                Tutup pesan
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="gate-email-input"
              className={`block text-xs font-semibold ${
                onAdminMode ? 'text-slate-200' : 'text-slate-700'
              }`}
            >
              Alamat Email Google
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gate-email-input"
                type="email"
                autoComplete="email"
                required
                value={emailInput}
                onChange={(e) => {
                  setEmailInput(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="nama@gmail.com"
                disabled={isSigningIn}
                className={`w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                  onAdminMode
                    ? 'bg-slate-950 border-slate-700 text-white focus:ring-red-500/30 focus:border-red-500 disabled:bg-slate-800'
                    : 'bg-white border-slate-300 text-slate-900 focus:ring-slate-900/15 focus:border-slate-600 disabled:bg-slate-100'
                }`}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSigningIn}
            className={`w-full flex items-center justify-center gap-2.5 rounded-xl font-semibold text-sm py-3 px-4 transition-colors cursor-pointer disabled:cursor-not-allowed ${
              onAdminMode
                ? 'bg-red-600 hover:bg-red-500 disabled:bg-slate-700 text-white'
                : 'bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white'
            }`}
          >
            {isSigningIn ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Memverifikasi akun Google...</span>
              </>
            ) : (
              <span>{onAdminMode ? 'Masuk ke Panel Admin' : 'Masuk dengan Google'}</span>
            )}
          </button>
        </form>

        <div className="space-y-3 pt-1">
          <p
            className={`text-center text-[11px] leading-relaxed ${
              onAdminMode ? 'text-slate-400' : 'text-slate-400'
            }`}
          >
            Hanya akun Google yang terdaftar dan aktif yang dapat mengakses sistem ini.
          </p>

          {!onAdminMode && onOpenAdmin && (
            <div className="pt-2 border-t border-slate-100 flex justify-center">
              <button
                type="button"
                onClick={onOpenAdmin}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Masuk ke Panel Admin</span>
              </button>
            </div>
          )}

          {onAdminMode && onBackToApp && (
            <div className="pt-2 border-t border-slate-800 flex justify-center">
              <button
                type="button"
                onClick={onBackToApp}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Kembali ke Halaman Login Utama</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
