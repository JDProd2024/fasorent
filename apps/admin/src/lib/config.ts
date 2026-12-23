/** Adresse de l'API vue du serveur Next (rendu des pages publiques, routes de session). */
export const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:3000';
export const API = `${API_ORIGIN}/api/v1`;
// Cookie distinct du site public : une session du back-office ne sert jamais ailleurs.
export const REFRESH_COOKIE = 'fr_admin_rt';
export const SITE_NAME = 'FasoRent · Back-office';
