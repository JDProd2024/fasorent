import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { FasoRentClient } from '@fasorent/api-client';

/**
 * Enregistre l'appareil pour les notifications push (§7.4), après accord de l'utilisateur.
 * Il faut l'identifiant du projet EAS (compte Expo du commanditaire) : sans lui, rien n'est fait
 * et les messages importants partent par SMS.
 */
export async function registerPush(client: FasoRentClient): Promise<string | null> {
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas
    ?.projectId;
  if (!projectId) return null;
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('default', {
      name: 'FasoRent',
      importance: Notifications.AndroidImportance.HIGH,
    });
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return null;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await client.POST('/api/v1/push-devices', {
    body: { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' },
  });
  return token;
}
