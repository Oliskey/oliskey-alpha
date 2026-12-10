import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Platform } from 'react-native';
import { AuthError, AuthField, AuthShell, SwitchLine } from '@/components/AuthShell';
import { neonResetPassword } from '@/lib/neonAuth';
import { Button } from '@/ui/Button';
import { Txt } from '@/ui/Txt';

function readResetToken(param?: string): string | null {
  if (param) return param;
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const fromQuery = new URLSearchParams(window.location.search).get('token');
  const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token');
  const token = fromQuery || fromHash;
  if (token) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

export default function Reset() {
  const params = useLocalSearchParams<{ token?: string }>();
  const [token] = useState(() => readResetToken(typeof params.token === 'string' ? params.token : undefined));
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!token) return setError('This reset link is not valid or has already been used. Ask for a new one.');
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== again) return setError('The two passwords are not the same.');
    setBusy(true); setError('');
    try {
      await neonResetPassword(token, password);
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Choose a new password" subtitle="Use at least 8 characters. Sign in with your new password after saving it.">
      {error ? <AuthError>{error}</AuthError> : null}
      {saved ? (
        <>
          <Txt style={{ color: '#9CA3AF', fontSize: 14, lineHeight: 21 }}>Your password has been changed. You can now sign in.</Txt>
          <Button label="Go to sign in" height={54} onPress={() => router.replace('/login')} />
        </>
      ) : token ? (
        <>
          <AuthField label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" placeholder="At least 8 characters" />
          <AuthField label="New password again" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" textContentType="newPassword" onSubmitEditing={submit} />
          <Button label="Save new password" height={54} onPress={submit} loading={busy} />
        </>
      ) : (
        <Button label="Ask for a new link" height={54} onPress={() => router.replace('/forgot')} />
      )}
      <SwitchLine text="Remembered it?" action="Sign in" onPress={() => router.replace('/login')} />
    </AuthShell>
  );
}
