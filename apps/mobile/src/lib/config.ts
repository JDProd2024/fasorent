import Constants from 'expo-constants';

/** Adresse de l'API : EXPO_PUBLIC_API_URL en développement, sinon celle de app.json. */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ??
  'http://localhost:3000';
