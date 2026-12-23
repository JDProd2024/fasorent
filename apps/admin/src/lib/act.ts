'use client';

import { useState } from 'react';
import { errorMessage } from './session';

/** Exécute une décision, affiche le résultat, recharge la file. */
export function useAct(reload: () => Promise<void>) {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  async function act(ok: string, fn: () => Promise<unknown>) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'ok', text: ok });
      await reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorMessage(e) });
    }
  }
  return { msg, act };
}
