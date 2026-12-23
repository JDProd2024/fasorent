import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { errorMessage, useSession } from '@/lib/session';
import { Button, Field, Notice, s } from '@/lib/ui';

export default function Login() {
  const { login, verifyMfa } = useSession();
  const router = useRouter();
  const [phone, setPhone] = useState('+226');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (mfaToken) await verifyMfa(mfaToken, code);
      else {
        const r = await login(phone.replace(/\s/g, ''), password);
        if (r.mfaToken) return setMfaToken(r.mfaToken);
      }
      router.replace('/');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={s.screen} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>Connexion</Text>
      {mfaToken ? (
        <Field
          label="Code d’authentification"
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          maxLength={6}
        />
      ) : (
        <>
          <Field
            label="Téléphone"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="username"
          />
          <Field
            label="Mot de passe"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
          />
        </>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <Button title={mfaToken ? 'Valider' : 'Se connecter'} onPress={() => void submit()} disabled={busy} />
      <Text style={[s.muted, { marginTop: 12 }]}>
        Pas encore de compte ? L’inscription se fait aussi sur fasorent.bf avec votre numéro.
      </Text>
    </ScrollView>
  );
}
