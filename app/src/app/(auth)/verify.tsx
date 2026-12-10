import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { AuthError, AuthField, AuthShell, QuietButton } from '@/components/AuthShell';
import { useAuth } from '@/context/AuthContext';
import { neonSendVerificationOtp, neonVerifyEmailOtp } from '@/lib/neonAuth';
import { api } from '@/lib/api';
import { Button } from '@/ui/Button';
import { Txt } from '@/ui/Txt';

export default function VerifyEmail() {
  const { setSession } = useAuth();
  const params = useLocalSearchParams<{ email?: string; invite?: string }>();
  const email = typeof params.email === 'string' ? params.email : '';
  const invite = typeof params.invite === 'string' ? params.invite : '';
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [verified, setVerified] = useState(false);

  const verify = async () => {
    if (!email) return setError('Go back and enter your email address.');
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from your email.');
    setBusy(true); setError('');
    try {
      const neon = await neonVerifyEmailOtp(email, code);
      const session = await api<{ token?: string; mfaRequired?: boolean }>('/auth/neon/session', {
        method: 'POST',
        body: { accessToken: neon.jwt, inviteCode: invite || undefined },
      });
      if (session.mfaRequired) {
        setVerified(true);
        return;
      }
      if (!session.token) throw new Error('Email verified, but the app session was not created. Sign in again.');
      await setSession(session.token);
      router.replace('/');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!email) return setError('Go back and enter your email address.');
    setBusy(true); setError('');
    try { await neonSendVerificationOtp(email); setSent(true); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <AuthShell title="Verify your email" subtitle={email ? `Enter the 6-digit code we sent to ${email}.` : 'Enter the 6-digit code sent to your email.'} onBack={() => router.back()}>
      {error ? <AuthError>{error}</AuthError> : null}
      {sent ? <Txt style={{ color: '#16A34A', fontSize: 13, lineHeight: 19 }}>We sent you a new code. Check your inbox and spam folder.</Txt> : null}
      {verified ? (
        <>
          <Txt style={{ color: '#9CA3AF', fontSize: 14, lineHeight: 21 }}>Your email is verified. Sign in again to complete your admin two-step check.</Txt>
          <Button label="Continue to sign in" height={54} onPress={() => router.replace({ pathname: '/login', params: { email } })} />
        </>
      ) : (
      <>
      <AuthField
        label="6-digit code"
        value={code}
        onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
        placeholder="123456"
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        autoFocus
        onSubmitEditing={verify}
      />
      <Button label="Verify email" height={54} onPress={verify} loading={busy} />
      <QuietButton label="Send a new code" onPress={resend} />
      </>
      )}
    </AuthShell>
  );
}
