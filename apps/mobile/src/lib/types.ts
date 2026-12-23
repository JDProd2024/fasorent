export interface ListingSummary {
  id: string;
  title: string;
  price: { amount: number; currency: string; unit: string };
  location: { city: string };
  cover?: { url: string } | null;
  rating?: { average: number | null; count: number };
  sponsored?: boolean;
}

export interface ListingDetail extends ListingSummary {
  description: string;
  bookingMode: 'INSTANT' | 'REQUEST';
  owner: { id: string; name: string };
  media?: { url: string }[];
}

export interface Booking {
  id: string;
  reference: string;
  status: string;
  startsAt: string;
  endsAt: string;
  totalAmount: number;
  currency: string;
  items?: { title?: string; listing?: { title: string } }[];
}
