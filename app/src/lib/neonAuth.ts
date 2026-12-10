import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { API_URL } from './api';

const COOKIE_KEY = 'oliskey-alpha.neon-cookie';
const JWT_KEY = 'oliskey-alpha.neon-jwt';
let authBaseUrl: string | null = null;
const webMemory: Record<string, string> = {};

async function storageGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try { return localStorage.getItem(key) ?? webMemory[key] ?? null; } catch { return webMemory[key] ?? null; }
  }
  try { return await SecureStore.getItemAsync(key); } catch { return null; }
}

async function storageSet(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    webMemory[key] = value;
    try { localStorage.setItem(key, value); } catch {}
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function storageDelete(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    delete webMemory[key];
    try { localStorage.removeItem(key); } catch {}
    return;
  }
  await SecureStore.deleteItemAsync(key).catch(() => {});
}

async function getAuthBaseUrl(): Promise<string> {
  if (authBaseUrl) return authBaseUrl;
  const response = await fetch(`${API_URL}/auth/config`);
  if (!response.ok) throw new Error('Could not load the sign-in service. Try again.');
  const config = await response.json() as { neonAuthUrl?: string | null };
  if (!config.neonAuthUrl) throw new Error('Neon sign-in is not enabled on this environment yet.');
  authBaseUrl = config.neonAuthUrl.replace(/\/$/, '');
  return authBaseUrl;
}

function getOrigin(): string {
  const configured = process.env.EXPO_PUBLIC_APP_ORIGIN?.trim();
  if (configured) return configured.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  return 'http://localhost:8081';
}

async function saveResponseHeaders(response: Response): Promise<void> {
  const jwt = response.headers.get('set-auth-jwt');
  if (jwt) await storageSet(JWT_KEY, jwt);
  if (Platform.OS !== 'web') {
    const h = response.headers as Headers & { getSetCookie?: () => string[] };
    const cookies = h.getSetCookie?.() ?? (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')!] : []);
    if (cookies.length) await storageSet(COOKIE_KEY, cookies.join('; '));
  }
}

async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const base = await getAuthBaseUrl();
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json');
  if (Platform.OS !== 'web') {
    const cookie = await storageGet(COOKIE_KEY);
    if (cookie) headers.set('cookie', cookie);
    headers.set('origin', getOrigin());
  }
  const response = await fetch(`${base}${path.startsWith('/') ? path : `/${path}`}`, {
    ...init,
    headers,
    credentials: Platform.OS === 'web' ? 'include' : 'omit',
  });
  await saveResponseHeaders(response);
  return response;
}

async function readResponse(response: Response): Promise<any> {
  const body = await response.text();
  if (!body) return null;
  try { return JSON.parse(body); } catch { return { message: body }; }
}

export class NeonAuthError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
    this.name = 'NeonAuthError';
  }
}

function throwIfFailed(data: any, response: Response): void {
  if (response.ok) return;
  const code = typeof data?.code === 'string' ? data.code : undefined;
  const message = typeof data?.message === 'string' ? data.message
    : typeof data?.error === 'string' ? data.error : 'Sign-in failed. Check your details and try again.';
  throw new NeonAuthError(message, response.status, code);
}

function jwtFrom(data: any): string | null {
  const candidates = [data?.token, data?.session?.token, data?.data?.token, data?.data?.session?.token];
  return candidates.find((v) => typeof v === 'string' && v.split('.').length === 3) ?? null;
}

export type NeonAuthResult = {
  user: { id: string; email: string; name?: string; emailVerified?: boolean };
  jwt: string | null;
};

async function post(path: string, body: Record<string, unknown>): Promise<{ data: any; response: Response }> {
  const response = await authFetch(path, { method: 'POST', body: JSON.stringify(body) });
  const data = await readResponse(response);
  throwIfFailed(data, response);
  return { data, response };
}

export async function neonSignUpEmail(input: { name: string; email: string; password: string }): Promise<NeonAuthResult> {
  const { data, response } = await post('/sign-up/email', {
    name: input.name.trim(), email: input.email.trim().toLowerCase(), password: input.password,
  });
  const user = data?.user ?? data?.data?.user;
  if (!user?.id || !user?.email) throw new NeonAuthError('The sign-up service returned an incomplete account.', response.status);
  return { user, jwt: response.headers.get('set-auth-jwt') ?? jwtFrom(data) };
}

async function getCurrentSession(): Promise<{ user: any; jwt: string | null }> {
  const response = await authFetch('/get-session', { method: 'GET' });
  const data = await readResponse(response);
  throwIfFailed(data, response);
  return {
    user: data?.user ?? data?.data?.user ?? null,
    jwt: response.headers.get('set-auth-jwt') ?? jwtFrom(data),
  };
}

export async function neonSignInEmail(input: { email: string; password: string }): Promise<NeonAuthResult> {
  const { data, response } = await post('/sign-in/email', {
    email: input.email.trim().toLowerCase(), password: input.password,
  });
  let user = data?.user ?? data?.data?.user;
  let jwt = response.headers.get('set-auth-jwt') ?? jwtFrom(data);
  // The JWT plugin can expose its token on get-session rather than the sign-in response.
  if (!jwt) {
    const session = await getCurrentSession();
    user = session.user ?? user;
    jwt = session.jwt;
  }
  if (!user?.id || !user?.email) throw new NeonAuthError('The sign-in service returned an incomplete account.', response.status);
  return { user, jwt };
}

export async function neonSendVerificationOtp(email: string): Promise<void> {
  const { data, response } = await post('/email-otp/send-verification-otp', {
    email: email.trim().toLowerCase(), type: 'email-verification',
  });
  void data; void response;
}

export async function neonVerifyEmailOtp(email: string, otp: string): Promise<NeonAuthResult> {
  const { data, response } = await post('/email-otp/verify-email', {
    email: email.trim().toLowerCase(), otp: otp.trim(),
  });
  let user = data?.user ?? data?.data?.user;
  let jwt = response.headers.get('set-auth-jwt') ?? jwtFrom(data);
  if (!user?.id || !user?.email || !jwt) {
    const session = await getCurrentSession();
    user = session.user ?? user;
    jwt = session.jwt ?? jwt;
  }
  if (!user?.id || !user?.email || !jwt) throw new NeonAuthError('Email verified, but the sign-in session was not returned. Sign in again.', 200);
  return { user, jwt };
}

export async function neonRequestPasswordResetOtp(email: string): Promise<void> {
  await post('/email-otp/request-password-reset', { email: email.trim().toLowerCase() });
}

export async function neonResetPasswordOtp(email: string, otp: string, password: string): Promise<void> {
  await post('/email-otp/reset-password', {
    email: email.trim().toLowerCase(), otp: otp.trim(), password,
  });
}

export async function neonSignOut(): Promise<void> {
  try { await authFetch('/sign-out', { method: 'POST', body: '{}' }); } catch {}
  await Promise.all([storageDelete(COOKIE_KEY), storageDelete(JWT_KEY)]);
}

export function clearNeonAuthCache(): void {
  authBaseUrl = null;
}
