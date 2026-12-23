'use client';

import { unwrap, type FasoRentClient } from '@fasorent/api-client';

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Envoi direct d'un fichier (§3.4, A-06) : déclaration (type, taille, empreinte), envoi vers l'URL
 * présignée, puis contrôle par l'API (type réel, antivirus). En développement, l'URL locale de
 * l'API passe par le même domaine que le site.
 */
export async function uploadFile(
  client: FasoRentClient,
  file: File,
  purpose: 'LISTING_PHOTO' | 'EVIDENCE' | 'DOCUMENT',
): Promise<string> {
  const buf = await file.arrayBuffer();
  const declared = (await unwrap(
    client.POST('/api/v1/media/uploads', {
      body: { purpose, mimeType: file.type, sizeBytes: file.size, sha256: await sha256Hex(buf) },
    }),
  )) as unknown as {
    mediaId: string;
    upload: { url: string; method: 'PUT'; headers: Record<string, string> };
  };
  const u = new URL(declared.upload.url);
  const target = u.pathname.startsWith('/api/v1/media/local/') ? u.pathname : declared.upload.url;
  const { 'Content-Length': _len, ...headers } = declared.upload.headers;
  const put = await fetch(target, { method: 'PUT', headers, body: buf });
  if (!put.ok) throw new Error('Envoi du fichier refusé');
  await unwrap(client.POST('/api/v1/media/{id}/complete', { params: { path: { id: declared.mediaId } } }));
  return declared.mediaId;
}
