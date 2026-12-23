import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Lecture hors ligne (§10.1) : la dernière réponse connue est gardée et affichée, marquée comme
 * ancienne, quand le réseau manque. Jamais pour un prix à payer : le devis vient toujours du serveur.
 */
export async function cached<T>(key: string, load: () => Promise<T>): Promise<{ data: T; stale: boolean }> {
  try {
    const data = await load();
    await AsyncStorage.setItem(`cache:${key}`, JSON.stringify({ at: Date.now(), data }));
    return { data, stale: false };
  } catch (e) {
    const raw = await AsyncStorage.getItem(`cache:${key}`);
    if (!raw) throw e;
    return { data: (JSON.parse(raw) as { data: T }).data, stale: true };
  }
}
