import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { api, setApiToken, setOnUnauthorized } from '@/lib/api';
import { turnOffPush } from '@/lib/push';
import { applyPulledPrefs, clearSyncedPrefs, loadToken, saveToken, setPrefPusher } from '@/lib/storage';
import { setStreamToken } from '@/lib/ws';

type AuthState = {
  ready: boolean;
  token: string | null;
  authError: string | null;
  clearAuthError: () => void;
  signIn: (email: string, password: string) => Promise<{ mfaTicket?: string }>;
  signInWithCode: (mfaTicket: string, code: string) => Promise<void>;
  setSession: (token: string) => Promise<void>;
  register: (fullName: string, email: string, password: string, inviteCode?: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

async function pullSettings(wait: number) {
  try {
    const r = await Promise.race([
      api<{ prefs: Record<string, unknown> }>('/me/settings'),
      new Promise<null>((res) => setTimeout(() => res(null), wait)),
    ]);
    if (r) await applyPulledPrefs(r.prefs);
  } catch { /* offline: this device's copy is used */ }
  setPrefPusher((name, value) => api('/me/settings', { method: 'PUT', body: { name, value } }));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const apply = useCallback(async (t: string | null) => {
    setApiToken(t);
    setStreamToken(t);
    await saveToken(t);
    if (t) await pullSettings(4000);
    else { setPrefPusher(null); await clearSyncedPrefs(); }
    setToken(t);
    if (!t) queryClient.clear();
    else { void queryClient.invalidateQueries({ queryKey: ['favorites'] }); void queryClient.invalidateQueries({ queryKey: ['signals-seen'] }); }
  }, [queryClient]);

  useEffect(() => {
    setOnUnauthorized(() => { void apply(null); });
    const back = Platform.OS === 'web' && typeof window !== 'undefined' ? new URLSearchParams(window.location.hash.slice(1)) : null;
    const fromGoogle = back?.get('type') === 'recovery' ? null : back?.get('access_token');
    const googleError = back?.get('error_description') || back?.get('error');
    if (back && (fromGoogle || googleError) && back.get('type') !== 'recovery') {
      window.history.replaceState(null, '', window.location.pathname);
    }

    const initialise = async () => {
      if (googleError) {
        setAuthError(decodeURIComponent(googleError.replace(/\+/g, ' ')));
        await apply(null);
        setReady(true);
        return;
      }
      if (fromGoogle) {
        try {
          const result = await api<{ token?: string; mfaRequired?: boolean }>('/auth/oauth', {
            method: 'POST',
            body: { accessToken: fromGoogle },
          });
          if (!result.token) {
            throw new Error(result.mfaRequired
              ? 'Google sign-in needs an additional security step. Please use email sign-in for now.'
              : 'Google sign-in did not return an app session. Please try again.');
          }
          await apply(result.token);
          setAuthError(null);
        } catch (error) {
          await apply(null);
          setAuthError(error instanceof Error ? error.message : 'Google sign-in failed. Please try again.');
        } finally {
          setReady(true);
        }
        return;
      }
      const saved = await loadToken();
      setApiToken(saved);
      setStreamToken(saved);
      if (saved) await pullSettings(2500);
      setToken(saved);
      setReady(true);
    };
    void initialise();
  }, [apply]);

  const value = useMemo<AuthState>(() => ({
    ready,
    token,
    authError,
    clearAuthError: () => setAuthError(null),
    signIn: async (email, password) => {
      const r = await api<{ token?: string; mfaRequired?: boolean; mfaTicket?: string }>('/auth/login', { method: 'POST', body: { email, password } });
      if (r.mfaRequired) return { mfaTicket: r.mfaTicket };
      if (!r.token) throw new Error('Sign-in did not return a session. Please try again.');
      await apply(r.token);
      setAuthError(null);
      return {};
    },
    signInWithCode: async (mfaTicket, code) => {
      const r = await api<{ token: string }>('/auth/login/mfa', { method: 'POST', body: { mfaTicket, code } });
      await apply(r.token);
      setAuthError(null);
    },
    setSession: (t) => apply(t),
    register: async (fullName, email, password, inviteCode) => {
      const r = await api<{ token: string }>('/auth/register', { method: 'POST', body: { fullName, email, password, inviteCode: inviteCode || undefined } });
      await apply(r.token);
      setAuthError(null);
    },
    signOut: async () => { await turnOffPush().catch(() => {}); await apply(null); },
  }), [ready, token, authError, apply]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
