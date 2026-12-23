/** Formes des réponses de l'API utilisées par le site (le contrat OpenAPI décrit les requêtes). */
export interface Money {
  amount: number;
  currency: string;
}

export interface MediaView {
  id: string;
  kind: 'photo' | 'video';
  isCover: boolean;
  url: string;
  /** Dérivés WebP (400 et 1200 px de large) quand la photo a pu être convertie. */
  variants?: { w400?: string; w1200?: string };
  width?: number | null;
  height?: number | null;
}

export interface ListingSummary {
  id: string;
  title: string;
  status?: string;
  category: { id: string; slug: string; name: string } | null;
  price: Money & { unit: string };
  deposit: Money;
  location: { city: string; commune?: string | null; district?: string | null };
  cover: MediaView | null;
  owner: { type: 'user' | 'organization'; id: string; name: string | null };
  publishedAt?: string;
  distanceKm?: number | null;
  sponsored?: boolean;
}

export interface ListingDetail extends ListingSummary {
  description: string;
  condition?: string | null;
  bookingMode: 'INSTANT' | 'REQUEST' | 'VERIFIED';
  durations: { minMinutes?: number | null; maxMinutes?: number | null; preparationMinutes: number };
  delivery: { pickup: boolean; owner: boolean; partner: boolean };
  conditions?: string | null;
  location: ListingSummary['location'] & { latitude: number | null; longitude: number | null };
  attributes: { key: string; label: string; display: string }[];
  media: MediaView[];
  units: number;
}

export interface SearchResult {
  items: ListingSummary[];
  page: number;
  pageSize: number;
  total: number;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  children?: Category[];
}

export interface Profile {
  id: string;
  displayName: string | null;
  bio: string | null;
  city: string | null;
  memberSince: string;
  identityVerified: boolean;
  rating: { average: number | null; count: number };
  publishedListings: number;
}

export interface BookingSummary {
  id: string;
  reference: string;
  status: string;
  startsAt: string;
  endsAt: string;
  totalAmount: number;
  currency: string;
  items?: { listingId: string; title: string; quantity: number }[];
}

export interface Me {
  id: string;
  phone: string;
  profile: { displayName: string; city?: string | null } | null;
  roles: string[];
  permissions: string[];
  organizations: { id: string; name: string; role: string }[];
}
