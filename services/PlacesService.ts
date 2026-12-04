/**
 * PlacesService.ts
 *
 * Live eye-care directory backed by the Google Places API (New).
 *
 * Usage:
 *   1. Enable "Places API (New)" in Google Cloud for the Firebase project.
 *   2. Create an API key and restrict it to the Android app
 *      (package `com.wajahat001.blinkfit` + your release SHA-1) and to the
 *      Places API only.
 *   3. Add `GOOGLE_PLACES_API_KEY=...` to `.env`.
 *   4. app.config.js exposes it as `expo.extra.googlePlacesApiKey`.
 *
 * If no key is configured (or the request fails) the caller falls back to the
 * curated Islamabad/Rawalpindi directory bundled with the app.
 *
 * Production note: a client-side key is still visible in the APK. For a public
 * release, proxy these calls through a Firebase Cloud Function and keep the
 * key server-side.
 */

import { GOOGLE_PLACES_API_KEY } from '../constants/config';

const SEARCH_TEXT_URL = 'https://places.googleapis.com/v1/places:searchText';

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.shortFormattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.internationalPhoneNumber',
  'places.nationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.types',
  'places.currentOpeningHours',
  'places.regularOpeningHours',
].join(',');

export interface EyeDoctorPlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  phone: string;
  rating: number;
  ratingCount: number;
  specialization: string;
  sector: string;
  city: 'Islamabad' | 'Rawalpindi';
  timing: string;
  isOpen: boolean;
  website?: string;
  mapsUrl?: string;
  source: 'google';
}

interface GooglePlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  internationalPhoneNumber?: string;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  types?: string[];
  currentOpeningHours?: { openNow?: boolean; weekdayDescriptions?: string[] };
  regularOpeningHours?: { openNow?: boolean; weekdayDescriptions?: string[] };
}

export function hasPlacesApiKey(): boolean {
  return Boolean(GOOGLE_PLACES_API_KEY);
}

/** Google returns weekday descriptions starting on Monday. */
function todaysHours(place: GooglePlace): string {
  const hours = place.currentOpeningHours ?? place.regularOpeningHours;
  const description = hours?.weekdayDescriptions?.[new Date().getDay() === 0 ? 6 : new Date().getDay() - 1];
  if (description) return description;
  if (hours?.openNow === true) return 'Open now';
  if (hours?.openNow === false) return 'Closed now';
  return 'Hours unavailable';
}

function inferCity(address: string): 'Islamabad' | 'Rawalpindi' {
  return /rawalpindi/i.test(address) ? 'Rawalpindi' : 'Islamabad';
}

function inferSector(address: string): string {
  const sector = address.match(/\b[A-Z]-\d{1,2}(?:\/\d)?\b/);
  if (sector) return sector[0];
  const firstPart = address.split(',')[0]?.trim();
  return firstPart || 'Nearby';
}

function inferSpecialization(types: string[] = []): string {
  if (types.includes('hospital')) return 'Eye hospital & ophthalmology';
  if (types.includes('doctor')) return 'Ophthalmology & eye care';
  return 'Eye care clinic';
}

export async function searchNearbyEyeCare(
  lat: number,
  lng: number,
  radiusMeters = 12000,
): Promise<EyeDoctorPlace[]> {
  if (!GOOGLE_PLACES_API_KEY) {
    return [];
  }

  try {
    const response = await fetch(SEARCH_TEXT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_PLACES_API_KEY,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery: 'eye doctor eye hospital ophthalmologist',
        locationBias: {
          circle: {
            center: { latitude: lat, longitude: lng },
            radius: radiusMeters,
          },
        },
        maxResultCount: 20,
        languageCode: 'en',
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      console.warn('[PlacesService] Places request failed:', response.status, body.slice(0, 200));
      return [];
    }

    const data = (await response.json()) as { places?: GooglePlace[] };
    const places = Array.isArray(data.places) ? data.places : [];

    return places
      .filter(place => Boolean(place.location?.latitude && place.location?.longitude))
      .map(place => {
        const address = place.formattedAddress ?? place.shortFormattedAddress ?? 'Address unavailable';
        const hours = place.currentOpeningHours ?? place.regularOpeningHours;
        return {
          id: place.id ?? `${place.location!.latitude}-${place.location!.longitude}`,
          name: place.displayName?.text ?? 'Eye care clinic',
          address,
          lat: place.location!.latitude!,
          lng: place.location!.longitude!,
          phone: place.internationalPhoneNumber ?? place.nationalPhoneNumber ?? '',
          rating: place.rating ?? 0,
          ratingCount: place.userRatingCount ?? 0,
          specialization: inferSpecialization(place.types),
          sector: inferSector(address),
          city: inferCity(address),
          timing: todaysHours(place),
          isOpen: Boolean(hours?.openNow),
          website: place.websiteUri,
          mapsUrl: place.googleMapsUri,
          source: 'google' as const,
        };
      });
  } catch (error) {
    console.warn('[PlacesService] Search failed:', error);
    return [];
  }
}
