import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { AuthError, AuthField, AuthShell, SwitchLine } from '@/components/AuthShell';
import { neonResetPasswordOtp } from '@/lib/neonAuth';
import { Button } from '@/ui/Button';
import { Txt } from '@/ui/Txt';

export default function Reset() {
  const params = useLocalSearchParams<{ email?: string }>();
  const email = typeof params.email === 'string' ? params.email : '';
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!email) return setError('Go back and enter your email address.');
    if (!/^\d{6}$/.test(otp)) return setError('Enter the 6-digit code from your email.');
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== again) return setError('The two passwords are not the same.');
    setBusy(true); setError('');
    try {
      await neonResetPasswordOtp(email, otp, password);
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Choose a new password" subtitle={email ? `Enter the reset code sent to ${email}, then choose a new password.` : 'Enter your reset code and choose a new password.'}>
      {error ? <AuthError>{error}</AuthError> : null}
      {saved ? (
        <>
          <Txt style={{ color: '#9CA3AF', fontSize: 14, lineHeight: 21 }}>Your password has been changed. You can now sign in.</Txt>
          <Button label="Go to sign in" height={54} onPress={() => router.replace('/login')} />
        </>
      ) : email ? (
        <>
          <AuthField label="6-digit reset code" value={otp} onChangeText={(value) => setOtp(value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" />
          <AuthField label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" placeholder="At least 8 characters" />
          <AuthField label="New password again" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" textContentType="newPassword" onSubmitEditing={submit} />
          <Button label="Save new password" height={54} onPress={submit} loading={busy} />
        </>
      ) : (
        <Button label="Ask for a reset code" height={54} onPress={() => router.replace('/forgot')} />
      )}
      <SwitchLine text="Remembered it?" action="Sign in" onPress={() => router.replace('/login')} />
    </AuthShell>
  );
}
