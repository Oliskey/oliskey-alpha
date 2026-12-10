import { useState } from 'react';
import { router } from 'expo-router';
import { AuthError, AuthField, AuthShell, QuietButton, SwitchLine } from '@/components/AuthShell';
import { GoogleButton } from '@/components/GoogleButton';
import { useAuth } from '@/context/AuthContext';
import { neonSendVerificationOtp } from '@/lib/neonAuth';
import { Button } from '@/ui/Button';

export default function Login() {
  const { signIn, signInWithCode } = useAuth();
  const [ticket, setTicket] = useState<string | null>(null);   // admin 2-step login: password done, code next
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy(true); setError('');
    try {
      const r = await signIn(email.trim(), password);
      if (r.mfaTicket) setTicket(r.mfaTicket);
    } catch (e) {
      const err = e as { message?: string; code?: string; status?: number };
      if (String(err.code ?? '').toLowerCase().includes('email_not_verified') || /email.*not verified/i.test(err.message ?? '')) {
        try {
          await neonSendVerificationOtp(email.trim());
          router.push({ pathname: '/verify', params: { email: email.trim() } });
        } catch (sendError) {
          setError((sendError as Error).message);
        }
      } else if (err.status === 401 || String(err.code ?? '').toLowerCase().includes('invalid_email_or_password')) {
        setError('First sign-in after the move? Create an account with the same email and choose a new password. If you already did that, reset your password.');
      } else {
        setError(err.message ?? 'Sign-in failed. Try again.');
      }
    } finally { setBusy(false); }
  };
  const submitCode = async () => {
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from your authenticator app.');
    setBusy(true); setError('');
    try { await signInWithCode(ticket!, code); } catch (e) { setError((e as Error).message); setCode(''); } finally { setBusy(false); }
  };

  if (ticket) {
    return (
      <AuthShell title="Enter your code" subtitle="Open your authenticator app and enter the 6-digit code for Oliskey Alpha." onBack={() => { setTicket(null); setCode(''); setError(''); }}>
        {error ? <AuthError>{error}</AuthError> : null}
        <AuthField label="6-digit code" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" autoFocus onSubmitEditing={submitCode} />
        <Button label="Verify" height={54} onPress={submitCode} loading={busy} />
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to Oliskey Alpha to practise, learn and follow your trades.">
      {error ? <AuthError>{error}</AuthError> : null}
      <AuthField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" onSubmitEditing={submit} />
      <AuthField label="Password" value={password} onChangeText={setPassword} placeholder="Your password" secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit}
        right={<QuietButton label="Forgot password?" onPress={() => router.push('/forgot')} />} />
      <Button label="Sign in" height={54} onPress={submit} loading={busy} />
      <GoogleButton />
      <SwitchLine text="New to Oliskey Alpha?" action="Create an account" onPress={() => router.replace('/register')} />
    </AuthShell>
  );
}
