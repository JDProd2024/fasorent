import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '@/lib/session';
import { C } from '@/lib/ui';

export default function Root() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerTintColor: C.primary, headerTitleStyle: { color: C.text } }}>
          <Stack.Screen name="index" options={{ title: 'FasoRent' }} />
          <Stack.Screen name="annonces/[id]" options={{ title: 'Annonce' }} />
          <Stack.Screen name="connexion" options={{ title: 'Connexion' }} />
          <Stack.Screen name="reservations/index" options={{ title: 'Mes réservations' }} />
          <Stack.Screen name="reservations/[id]" options={{ title: 'Réservation' }} />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
