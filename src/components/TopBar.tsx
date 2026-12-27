import { LogIn, LogOut, Menu, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { EsdmLockup, SksEmblem } from './BrandLogos.tsx';

export type AppView = 'review' | 'summary' | 'analytics' | 'capa' | 'history';

interface TopBarProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  onToggleMobileSidebar: () => void;
  showSidebarToggle: boolean;
  isAdmin?: boolean;
  onOpenAdmin?: () => void;
  isSyncing?: boolean;
  onSync?: () => void;
}

const NAV_ITEMS: Array<{ id: AppView; label: string }> = [
  { id: 'review', label: 'Ruang Review' },
  { id: 'summary', label: 'Ringkasan' },
  { id: 'analytics', label: 'Analitik' },
  { id: 'capa', label: 'CAPA' },
  { id: 'history', label: 'Riwayat' },
];

export function TopBar({
  activeView,
  onChangeView,
  onToggleMobileSidebar,
  showSidebarToggle,
  isAdmin = false,
  onOpenAdmin,
  isSyncing = false,
  onSync,
}: TopBarProps) {
  const { user, isSigningIn, signInWithGoogle, signOutUser } = useAuth();

  return (
    <header className="no-print sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 lg:gap-8">
      {/* Zone 1: Brand Title (single line) with compact dual official logos */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        {showSidebarToggle && (
          <button
            type="button"
            onClick={onToggleMobileSidebar}
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
            aria-label="Buka panel 97 elemen"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onChangeView('review')}
          className="flex items-center gap-3 text-left cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 rounded-md py-1"
        >
          <span className="hidden sm:inline-flex items-center gap-2.5 shrink-0">
            <SksEmblem className="h-8 w-auto" />
            <span className="w-px h-6 bg-slate-200 shrink-0" aria-hidden="true" />
            <EsdmLockup compact />
          </span>
          <span className="hidden xl:inline w-px h-5 bg-slate-200 shrink-0" aria-hidden="true" />
          <span className="text-[14px] sm:text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            E-Audit SMK2 IPP Kalteng-1
          </span>
        </button>
      </div>

      {/* Zone 2: Primary navigation links */}
      <nav className="hidden md:flex items-center gap-7" aria-label="Navigasi utama">
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeView(item.id)}
              className={`relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive ? 'text-slate-900' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
              {isActive && (
                <span className="absolute left-0 right-0 bottom-0 h-0.5 bg-red-600" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Sync, Admin menu & account actions */}
      <div className="flex items-center gap-2 shrink-0">
        {user ? (
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {onSync && (
              <button
                type="button"
                onClick={onSync}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                title="Sinkronkan ulang data dari server"
                aria-label="Sinkronisasi data"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{isSyncing ? 'Menyinkronkan...' : 'Sinkronkan'}</span>
              </button>
            )}
            {isAdmin && onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Kelola daftar email Google yang diizinkan"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-red-400" />
                <span className="hidden sm:inline">Panel Admin</span>
                <span className="sm:hidden">Admin</span>
              </button>
            )}
            <span className="hidden lg:inline text-xs text-slate-600 max-w-[140px] truncate">
              {user.displayName || user.email}
            </span>
            <button
              type="button"
              onClick={signOutUser}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            disabled={isSigningIn}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            {isSigningIn ? 'Menghubungkan...' : 'Masuk Google'}
          </button>
        )}
      </div>
    </header>
  );
}

export function MobileNavBar({
  activeView,
  onChangeView,
}: {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
}) {
  return (
    <div className="no-print md:hidden bg-white border-b border-slate-200 px-3 flex items-center gap-1 overflow-x-auto">
      {NAV_ITEMS.map((item) => {
        const isActive = activeView === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChangeView(item.id)}
            className={`relative px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              isActive ? 'text-slate-900' : 'text-slate-500'
            }`}
          >
            {item.label}
            {isActive && (
              <span className="absolute left-3 right-3 bottom-0 h-0.5 bg-red-600" />
            )}
          </button>
        );
      })}
    </div>
  );
}

export function MobileDrawerCloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
      aria-label="Tutup panel elemen"
    >
      <X className="w-4 h-4" />
    </button>
  );
}
