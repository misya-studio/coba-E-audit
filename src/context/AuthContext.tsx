import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, GOOGLE_DRIVE_SCOPES, googleProvider } from '../lib/firebase.ts';
import {
  checkEmailAccess,
  isBootstrapAdminEmail,
  normalizeEmail,
  syncUserProfile,
} from '../lib/firestoreService.ts';
import type { UserRole } from '../types/smk2.ts';

interface AuthContextValue {
  user: User | null;
  isAuthorized: boolean;
  isAdmin: boolean;
  accessRole: UserRole | null;
  authReady: boolean;
  authError: string | null;
  deniedEmail: string | null;
  isSigningIn: boolean;
  signInWithGoogle: (loginHint?: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  getIdToken: () => Promise<string>;
  requestDriveAccessToken: (forceRefresh?: boolean) => Promise<string>;
  clearDriveAccessToken: () => void;
  clearAuthError: () => void;
  clearDeniedEmail: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isVerifiedCandidate(candidate: User | null): candidate is User & { email: string } {
  return Boolean(candidate && candidate.email && candidate.emailVerified);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [accessRole, setAccessRole] = useState<UserRole | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [deniedEmail, setDeniedEmail] = useState<string | null>(null);
  const cachedDriveAccessTokenRef = useRef<string | null>(null);
  const isAuthorizedRef = useRef(false);

  const clearDriveAccessToken = useCallback(() => {
    cachedDriveAccessTokenRef.current = null;
  }, []);

  const rejectUser = useCallback(async (attemptedEmail: string, activeFlag?: { active: boolean }) => {
    cachedDriveAccessTokenRef.current = null;
    isAuthorizedRef.current = false;
    if (!activeFlag || activeFlag.active) {
      setUser(null);
      setIsAuthorized(false);
      setAccessRole(null);
      setDeniedEmail(attemptedEmail);
      setAuthError(null);
      setAuthReady(true);
    }
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Gagal mengeluarkan akun tidak diizinkan:', err);
    }
  }, []);

  useEffect(() => {
    const state = { active: true };
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (!nextUser) {
        cachedDriveAccessTokenRef.current = null;
        isAuthorizedRef.current = false;
        if (state.active) {
          setUser(null);
          setIsAuthorized(false);
          setAccessRole(null);
          setAuthReady(true);
        }
        return;
      }

      if (!isVerifiedCandidate(nextUser)) {
        await rejectUser(nextUser.email || 'akun ini', state);
        return;
      }

      // Wait for a fresh ID token before querying Firestore allowlist rules
      try {
        await nextUser.getIdToken();
      } catch {
        // Continue; access check will fail closed if auth token is unavailable
      }
      if (!state.active) return;

      const access = await checkEmailAccess(nextUser.email);
      if (!state.active) return;

      if (!access.allowed) {
        await rejectUser(normalizeEmail(nextUser.email), state);
        return;
      }

      isAuthorizedRef.current = true;
      setUser(nextUser);
      setIsAuthorized(true);
      setAccessRole(access.role);
      setAuthError(null);
      setDeniedEmail(null);
      setAuthReady(true);

      try {
        await syncUserProfile(
          nextUser.uid,
          nextUser.displayName || nextUser.email.split('@')[0],
          nextUser.email
        );
      } catch (err) {
        console.error('Gagal menyinkronkan profil pengguna:', err);
      }
    });

    return () => {
      state.active = false;
      unsubscribe();
    };
  }, [rejectUser]);

  const signInWithGoogle = async (loginHint?: string) => {
    setAuthError(null);
    setDeniedEmail(null);
    setIsSigningIn(true);
    try {
      const normalizedHint = loginHint ? normalizeEmail(loginHint) : '';
      let provider = googleProvider;
      if (normalizedHint) {
        provider = new GoogleAuthProvider();
        provider.setCustomParameters({
          prompt: 'select_account',
          login_hint: normalizedHint,
        });
      }

      const cred = await signInWithPopup(auth, provider);
      if (!isVerifiedCandidate(cred.user)) {
        await rejectUser(cred.user.email || 'akun ini');
        return;
      }

      try {
        await cred.user.getIdToken();
      } catch {
        // Continue to allowlist check
      }

      const access = await checkEmailAccess(cred.user.email);
      if (!access.allowed) {
        await rejectUser(normalizeEmail(cred.user.email));
        return;
      }

      // Drive scopes are requested lazily via requestDriveAccessToken so basic
      // sign-in works for all allowed Google accounts without OAuth verification blocks.
      cachedDriveAccessTokenRef.current = null;
      isAuthorizedRef.current = true;
      setUser(cred.user);
      setIsAuthorized(true);
      setAccessRole(access.role);
      setAuthReady(true);
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError(null);
      } else {
        setAuthError(
          'Gagal masuk dengan Google. Pastikan pop-up browser tidak diblokir dan coba lagi.'
        );
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const signOutUser = async () => {
    setAuthError(null);
    try {
      cachedDriveAccessTokenRef.current = null;
      isAuthorizedRef.current = false;
      setIsAuthorized(false);
      setAccessRole(null);
      await signOut(auth);
    } catch {
      setAuthError('Gagal keluar dari akun. Silakan muat ulang halaman.');
    }
  };

  const getIdToken = async (): Promise<string> => {
    const activeUser = auth.currentUser;
    if (!activeUser || !isVerifiedCandidate(activeUser) || !isAuthorizedRef.current) {
      throw new Error('Silakan masuk dengan akun Google yang terdaftar terlebih dahulu.');
    }
    return activeUser.getIdToken();
  };

  const requestDriveAccessToken = useCallback(async (forceRefresh = false): Promise<string> => {
    const activeUser = auth.currentUser;
    if (!activeUser || !isVerifiedCandidate(activeUser) || !isAuthorizedRef.current) {
      throw new Error('Silakan masuk dengan akun Google yang terdaftar terlebih dahulu.');
    }
    if (!forceRefresh && cachedDriveAccessTokenRef.current) {
      return cachedDriveAccessTokenRef.current;
    }

    const driveProvider = new GoogleAuthProvider();
    for (const scope of GOOGLE_DRIVE_SCOPES) {
      driveProvider.addScope(scope);
    }
    driveProvider.setCustomParameters({
      prompt: 'select_account',
      ...(activeUser.email ? { login_hint: activeUser.email } : {}),
    });

    try {
      const result = await reauthenticateWithPopup(activeUser, driveProvider);
      const oauthCred = GoogleAuthProvider.credentialFromResult(result);
      if (!oauthCred?.accessToken) {
        throw new Error('Gagal memperoleh izin akses Google Drive. Silakan coba lagi.');
      }
      cachedDriveAccessTokenRef.current = oauthCred.accessToken;
      return oauthCred.accessToken;
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error('CANCELLED');
      }
      if (code === 'auth/user-mismatch') {
        throw new Error(`Pilih akun Google ${activeUser.email} yang sedang digunakan.`);
      }
      if (code === 'auth/popup-blocked') {
        throw new Error('Pop-up browser diblokir. Izinkan pop-up untuk membuka Google Drive.');
      }
      const msg = error instanceof Error ? error.message : '';
      throw new Error(msg || 'Gagal menghubungkan ke Google Drive. Silakan coba kembali.');
    }
  }, []);

  const isAdmin =
    isAuthorized &&
    (accessRole === 'admin' || isBootstrapAdminEmail(user?.email));

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthorized,
        isAdmin,
        accessRole,
        authReady,
        authError,
        deniedEmail,
        isSigningIn,
        signInWithGoogle,
        signOutUser,
        getIdToken,
        requestDriveAccessToken,
        clearDriveAccessToken,
        clearAuthError: () => setAuthError(null),
        clearDeniedEmail: () => setDeniedEmail(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth harus digunakan di dalam AuthProvider.');
  }
  return ctx;
}
