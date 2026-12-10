import { useState } from 'react';
import { router } from 'expo-router';
import { AuthError, AuthField, AuthShell, SwitchLine } from '@/components/AuthShell';
import { neonRequestPasswordReset } from '@/lib/neonAuth';
import { Button } from '@/ui/Button';
import { Txt } from '@/ui/Txt';

export default function Forgot() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const ask = async () => {
    if (!email.trim()) return setError('Enter the email you signed up with.');
    setBusy(true); setError('');
    try {
      const origin = process.env.EXPO_PUBLIC_APP_ORIGIN?.trim()
        || (typeof window !== 'undefined' ? window.location.origin : 'https://alpha.oliskey.com');
      await neonRequestPasswordReset(email.trim(), `${origin.replace(/\/$/, '')}/reset`);
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Reset your password" subtitle="Enter your email and we'll send you a secure link to choose a new password.">
      {error ? <AuthError>{error}</AuthError> : null}
      {sent ? (
        <Txt style={{ fontSize: 14, lineHeight: 21, color: '#9CA3AF' }}>
          If an account uses {email.trim()}, a password reset email has been sent. Check your inbox and spam folder.
        </Txt>
      ) : null}
      <AuthField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" onSubmitEditing={ask} />
      <Button label={sent ? 'Send the link again' : 'Send reset link'} height={54} onPress={ask} loading={busy} />
      <SwitchLine text="Remembered it?" action="Sign in" onPress={() => router.replace('/login')} />
    </AuthShell>
  );
}
