// app/eye-doctors.tsx
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList, Linking, RefreshControl,
  StyleSheet, Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AmbientBackdrop, GlassSurface } from '../components/glass';
import { getGlassTokens } from '../constants/glass';
import { useTheme } from '../hooks/useTheme';
import {
  EyeDoctorPlace,
  hasPlacesApiKey,
  searchNearbyEyeCare,
} from '../services/PlacesService';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface EyeDoctor {
  id: string;
  name: string;
  specialistName?: string;
  specialization: string;
  city: 'Islamabad' | 'Rawalpindi';
  sector: string;
  address: string;
  lat: number;
  lng: number;
  phone: string;
  rating: number;
  experienceYears?: number;
  timing?: string;
  isOpen?: boolean;
  distance?: number; // km
  website?: string;
  mapsUrl?: string;
}

// ─── Islamabad & Rawalpindi Specialized Eye Hospitals & Doctors ───────────────

const ISLAMABAD_RAWALPINDI_CLINICS: Omit<EyeDoctor, 'id' | 'distance'>[] = [
  {
    name: 'Al-Shifa Trust Eye Hospital (Center of Excellence)',
    specialistName: 'Prof. Dr. Wajid Ali Khan (Chief Consultant)',
    specialization: 'Cornea, Cataract & Refractive Surgery',
    city: 'Rawalpindi',
    sector: 'Jhelum Road, Near Ayub Park',
    address: 'Jhelum Road, Rawalpindi, Punjab 46000',
    lat: 33.5651,
    lng: 73.0169,
    phone: '+92515487821',
    rating: 4.8,
    experienceYears: 28,
    timing: '8:00 AM - 3:00 PM (Emergency 24/7)',
    isOpen: true,
  },
  {
    name: 'Shifa International Hospital — Department of Ophthalmology',
    specialistName: 'Dr. M. Amer Kiani / Dr. Zafar Iqbal',
    specialization: 'Vitreo-Retina, Glaucoma & Pediatric Ophthalmology',
    city: 'Islamabad',
    sector: 'Sector H-8/4',
    address: 'Pitras Bukhari Road, H-8/4, Islamabad',
    lat: 33.6811,
    lng: 73.0642,
    phone: '+92518464646',
    rating: 4.7,
    experienceYears: 22,
    timing: '9:00 AM - 5:00 PM',
    isOpen: true,
  },
  {
    name: 'Pakistan Institute of Medical Sciences (PIMS) Eye Center',
    specialistName: 'Prof. Dr. Nadeem Qureshi',
    specialization: 'General Ophthalmology & Oculoplastics',
    city: 'Islamabad',
    sector: 'Sector G-8/3',
    address: 'Ibn-e-Sina Road, Sector G-8/3, Islamabad',
    lat: 33.7042,
    lng: 73.0545,
    phone: '+92519261170',
    rating: 4.3,
    experienceYears: 30,
    timing: '8:00 AM - 2:00 PM (Emergency 24/7)',
    isOpen: true,
  },
  {
    name: 'Amanat Eye Hospital (Islamabad Executive Clinic)',
    specialistName: 'Dr. Aamir Asrar (FRCS Ophth)',
    specialization: 'Femto-LASIK, SMILE & Advanced Cataract',
    city: 'Islamabad',
    sector: 'Sector F-7/2',
    address: 'School Road, Sector F-7/2, Islamabad',
    lat: 33.7214,
    lng: 73.0592,
    phone: '+92512655512',
    rating: 4.9,
    experienceYears: 25,
    timing: '10:00 AM - 8:00 PM',
    isOpen: true,
  },
  {
    name: 'Amanat Eye Hospital (Rawalpindi Main)',
    specialistName: 'Dr. Asad Asrar',
    specialization: 'Laser Vision Correction & Glaucoma Surgery',
    city: 'Rawalpindi',
    sector: 'Saddar / The Mall',
    address: '108-A The Mall, Saddar, Rawalpindi',
    lat: 33.5978,
    lng: 73.0512,
    phone: '+92515568855',
    rating: 4.8,
    experienceYears: 24,
    timing: '9:00 AM - 7:00 PM',
    isOpen: true,
  },
  {
    name: 'Rawalpindi Eye Hospital (Pvt) Ltd',
    specialistName: 'Dr. Tariq Mehmood',
    specialization: 'Diabetic Retinopathy & Phaco Emulsification',
    city: 'Rawalpindi',
    sector: 'Murree Road / Shamsabad',
    address: 'Main Murree Road, Shamsabad, Rawalpindi',
    lat: 33.6421,
    lng: 73.0762,
    phone: '+92514841122',
    rating: 4.5,
    experienceYears: 18,
    timing: '10:00 AM - 8:00 PM',
    isOpen: true,
  },
  {
    name: 'Laser Eye Vision Clinic & Surgery Center',
    specialistName: 'Dr. Farooq Afzal',
    specialization: 'Refractive Eye Surgeon & Dry Eye Therapy',
    city: 'Islamabad',
    sector: 'Sector Blue Area',
    address: 'Fazl-ul-Haq Road, Blue Area, Islamabad',
    lat: 33.7121,
    lng: 73.0655,
    phone: '+92512802200',
    rating: 4.6,
    experienceYears: 19,
    timing: '11:00 AM - 7:00 PM',
    isOpen: true,
  },
  {
    name: 'Benazir Bhutto Hospital (BBH) Ophthalmology Unit',
    specialistName: 'Dr. Munir Ahmad',
    specialization: 'Comprehensive Ophthalmology & Strabismus',
    city: 'Rawalpindi',
    sector: 'Murree Road',
    address: 'Murree Road, Rawalpindi, Punjab',
    lat: 33.6125,
    lng: 73.0689,
    phone: '+92519290301',
    rating: 4.2,
    experienceYears: 21,
    timing: '8:00 AM - 2:00 PM',
    isOpen: false,
  },
  {
    name: 'Kulsum International Hospital Eye Department',
    specialistName: 'Dr. Saima Rehman',
    specialization: 'Medical Retina, Neuro-Ophthalmology & Computer Vision Syndrome',
    city: 'Islamabad',
    sector: 'Sector Blue Area / G-6',
    address: 'Kulsum Plaza, Jinnah Avenue, Blue Area, Islamabad',
    lat: 33.7198,
    lng: 73.0745,
    phone: '+92518446666',
    rating: 4.6,
    experienceYears: 16,
    timing: '9:00 AM - 5:00 PM',
    isOpen: true,
  },
  {
    name: 'Maroof International Hospital Eye Clinic',
    specialistName: 'Dr. Kamran Baig',
    specialization: 'Cataract, Oculoplastic & Pediatric Vision',
    city: 'Islamabad',
    sector: 'Sector F-10 Markaz',
    address: '10th Avenue, F-10 Markaz, Islamabad',
    lat: 33.6932,
    lng: 73.0118,
    phone: '+92512222920',
    rating: 4.7,
    experienceYears: 20,
    timing: '10:00 AM - 6:00 PM',
    isOpen: true,
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function StarRating({ rating, color }: { rating: number; color: string }) {
  const stars = [];
  for (let i = 1; i <= 5; i++) {
    if (rating >= i) {
      stars.push(<Ionicons key={i} name="star" size={13} color={color} />);
    } else if (rating >= i - 0.5) {
      stars.push(<Ionicons key={i} name="star-half" size={13} color={color} />);
    } else {
      stars.push(<Ionicons key={i} name="star-outline" size={13} color={color} style={{ opacity: 0.35 }} />);
    }
  }
  return <View style={{ flexDirection: 'row', gap: 2, alignItems: 'center' }}>{stars}</View>;
}

const CITY_FILTERS = ['All', 'Islamabad', 'Rawalpindi'] as const;
type CityFilter = (typeof CITY_FILTERS)[number];
type SortBy = 'distance' | 'rating' | 'experience';

/** Real device coordinates, or null when permission/position is unavailable. */
async function resolveCurrentLocation(): Promise<{ lat: number; lng: number } | null> {
  try {
    if (!(await Location.hasServicesEnabledAsync())) return null;

    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== Location.PermissionStatus.GRANTED) return null;

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: 10 * 60 * 1000,
      requiredAccuracy: 5000,
    });

    const current = await Promise.race<Location.LocationObject | null>([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 7000)),
    ]);

    const position = current ?? lastKnown;
    if (!position) return null;

    return { lat: position.coords.latitude, lng: position.coords.longitude };
  } catch {
    return null;
  }
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function EyeDoctorsScreen() {
  const { colors, fonts, spacing, borderRadius, isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [doctors, setDoctors] = useState<EyeDoctor[]>([]);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);

  const [cityFilter, setCityFilter] = useState<CityFilter>('All');
  const [selectedSpecialty, setSelectedSpecialty] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('distance');
  const [filterOpen, setFilterOpen] = useState(false);
  const [dataSource, setDataSource] = useState<'live' | 'bundled'>(
    hasPlacesApiKey() ? 'live' : 'bundled',
  );

  // Default coordinate center: Islamabad Zero Point
  const DEFAULT_LAT = 33.6938;
  const DEFAULT_LNG = 73.0483;

  const loadBundledDoctors = useCallback((lat: number, lng: number) => {
    const list: EyeDoctor[] = ISLAMABAD_RAWALPINDI_CLINICS.map((c, i) => ({
      ...c,
      id: `doctor-isb-rwp-${i}`,
      distance: haversineKm(lat, lng, c.lat, c.lng),
    }));
    setDoctors(list);
    setDataSource('bundled');
  }, []);

  const mapPlace = useCallback((place: EyeDoctorPlace, lat: number, lng: number): EyeDoctor => ({
    id: place.id,
    name: place.name,
    specialization: place.specialization,
    city: place.city,
    sector: place.sector,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
    phone: place.phone,
    rating: place.rating,
    timing: place.timing,
    isOpen: place.isOpen,
    website: place.website,
    mapsUrl: place.mapsUrl,
    distance: haversineKm(lat, lng, place.lat, place.lng),
  }), []);

  const loadDoctors = useCallback(
    async (lat: number, lng: number) => {
      // Live results first when a Places API key is configured…
      if (hasPlacesApiKey()) {
        const places = await searchNearbyEyeCare(lat, lng);
        if (places.length > 0) {
          setDoctors(places.map(place => mapPlace(place, lat, lng)));
          setDataSource('live');
          return;
        }
      }
      // …otherwise use the curated offline directory.
      loadBundledDoctors(lat, lng);
    },
    [loadBundledDoctors, mapPlace],
  );

  const initLocation = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    let lat = DEFAULT_LAT;
    let lng = DEFAULT_LNG;

    try {
      const location = await resolveCurrentLocation();
      if (location) {
        lat = location.lat;
        lng = location.lng;
      }
    } catch {
      // fallback coordinates used
    } finally {
      setUserLocation({ lat, lng });
      await loadDoctors(lat, lng);
      setLoading(false);
      setRefreshing(false);
    }
  }, [loadDoctors]);

  useEffect(() => {
    initLocation();
  }, [initLocation]);

  // Unique list of specializations for filter chips
  const specialties = useMemo(() => {
    return [
      'All',
      'Cornea & Refractive',
      'Retina & Glaucoma',
      'Pediatric Vision',
      'Computer Vision Syndrome',
    ];
  }, []);

  // Filtered & Sorted Doctors
  const filteredDoctors = useMemo(() => {
    let result = [...doctors];

    // City Filter
    if (cityFilter !== 'All') {
      result = result.filter((d) => d.city === cityFilter);
    }

    // Open filter
    if (filterOpen) {
      result = result.filter((d) => d.isOpen === true);
    }

    // Specialty keyword filter
    if (selectedSpecialty !== 'All') {
      if (selectedSpecialty === 'Cornea & Refractive') {
        result = result.filter((d) =>
          /cornea|refractive|cataract|lasik/i.test(d.specialization),
        );
      } else if (selectedSpecialty === 'Retina & Glaucoma') {
        result = result.filter((d) =>
          /retina|glaucoma|diabetic/i.test(d.specialization),
        );
      } else if (selectedSpecialty === 'Pediatric Vision') {
        result = result.filter((d) =>
          /pediatric|strabismus/i.test(d.specialization),
        );
      } else if (selectedSpecialty === 'Computer Vision Syndrome') {
        result = result.filter((d) =>
          /dry eye|computer vision|neuro/i.test(d.specialization),
        );
      }
    }

    // Search query
    if (searchQuery.trim().length > 0) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          (d.specialistName && d.specialistName.toLowerCase().includes(q)) ||
          d.specialization.toLowerCase().includes(q) ||
          d.sector.toLowerCase().includes(q) ||
          d.address.toLowerCase().includes(q),
      );
    }

    // Sorting
    result.sort((a, b) => {
      if (sortBy === 'distance') {
        return (a.distance ?? 999) - (b.distance ?? 999);
      }
      if (sortBy === 'rating') {
        return b.rating - a.rating;
      }
      if (sortBy === 'experience') {
        return (b.experienceYears ?? 0) - (a.experienceYears ?? 0);
      }
      return 0;
    });

    return result;
  }, [doctors, cityFilter, filterOpen, selectedSpecialty, searchQuery, sortBy]);

  const renderDoctorCard = ({ item }: { item: EyeDoctor }) => (
    <GlassSurface variant="card" blur={false} contentStyle={styles.cardContent}>
      {/* City & Distance Tag */}
      <View style={styles.cardHeaderRow}>
        <View style={styles.badgeRow}>
          <View
            style={[
              styles.cityBadge,
              { backgroundColor: item.city === 'Islamabad' ? '#0284C720' : '#7C3AED20' },
            ]}
          >
            <Ionicons
              name="location"
              size={12}
              color={item.city === 'Islamabad' ? '#0284C7' : '#7C3AED'}
            />
            <Text
              style={[
                styles.cityBadgeText,
                { color: item.city === 'Islamabad' ? '#0284C7' : '#7C3AED' },
              ]}
            >
              {item.city} • {item.sector}
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.openBadge,
            { backgroundColor: item.isOpen ? '#10B98115' : '#EF444415' },
          ]}
        >
          <View
            style={[
              styles.statusDot,
              { backgroundColor: item.isOpen ? '#10B981' : '#EF4444' },
            ]}
          />
          <Text
            style={[
              styles.openBadgeText,
              { color: item.isOpen ? '#10B981' : '#EF4444' },
            ]}
          >
            {item.isOpen ? 'Open now' : 'Closed'}
          </Text>
        </View>
      </View>

      {/* Hospital / Clinic Name */}
      <Text style={[styles.clinicTitle, { color: colors.text }]}>
        {item.name}
      </Text>

      {/* Senior Consultant / Specialist Name */}
      {item.specialistName ? (
        <View style={styles.specialistRow}>
          <Ionicons name="person-circle-outline" size={16} color={colors.primary} />
          <Text style={[styles.specialistName, { color: colors.text }]}>
            {item.specialistName}
          </Text>
          {item.experienceYears ? (
            <Text style={[styles.expText, { color: colors.textSecondary }]}>
              ({item.experienceYears}+ yrs exp)
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Specialization Pill */}
      <View style={styles.specializationPill}>
        <Ionicons name="medkit-outline" size={13} color={colors.primary} />
        <Text style={[styles.specializationText, { color: colors.primary }]}>
          {item.specialization}
        </Text>
      </View>

      {/* Address & Timings */}
      <View style={styles.infoRow}>
        <Ionicons name="map-outline" size={14} color={colors.textSecondary} />
        <Text style={[styles.addressText, { color: colors.textSecondary }]} numberOfLines={2}>
          {item.address}
        </Text>
      </View>

      {item.timing ? (
        <View style={[styles.infoRow, { marginTop: 4 }]}>
          <Ionicons name="time-outline" size={14} color={colors.textSecondary} />
          <Text style={[styles.addressText, { color: colors.textSecondary }]}>
            {item.timing}
          </Text>
        </View>
      ) : null}

      {/* Rating & Proximity */}
      <View style={[styles.ratingDistanceRow, { borderTopColor: colors.border }]}>
        <View style={styles.ratingWrapper}>
          <StarRating rating={item.rating} color="#F59E0B" />
          <Text style={[styles.ratingNumber, { color: colors.text }]}>
            {item.rating.toFixed(1)}
          </Text>
        </View>

        {item.distance !== undefined ? (
          <View style={styles.distanceBadge}>
            <Ionicons name="navigate" size={12} color="#0284C7" />
            <Text style={styles.distanceText}>
              {item.distance < 1
                ? `${Math.round(item.distance * 1000)} m away`
                : `${item.distance.toFixed(1)} km away`}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Call & Navigation Action Buttons */}
      <View style={styles.actionRow}>
        {item.phone ? (
          <TouchableOpacity
            style={[styles.callBtn, { backgroundColor: colors.success || '#10B981' }]}
            onPress={() => Linking.openURL(`tel:${item.phone.replace(/\s+/g, '')}`)}
            activeOpacity={0.8}
          >
            <Ionicons name="call" size={16} color="#FFFFFF" />
            <Text style={styles.actionBtnLabel}>Call clinic</Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={[styles.directionsBtn, { backgroundColor: colors.primary }]}
          onPress={() =>
            Linking.openURL(
              item.mapsUrl ??
              `https://www.google.com/maps/dir/?api=1&destination=${item.lat},${item.lng}`,
            )
          }
          activeOpacity={0.8}
        >
          <Ionicons name="navigate-circle-outline" size={18} color="#FFFFFF" />
          <Text style={styles.actionBtnLabel}>Directions</Text>
        </TouchableOpacity>
      </View>
    </GlassSurface>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientBackdrop />
      {/* Top Header Bar */}
      <View style={[styles.topBar, { backgroundColor: glass.fillStrong, borderBottomColor: glass.border }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityLabel="Back"
        >
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </TouchableOpacity>

        <View style={{ flex: 1 }}>
          <Text style={[styles.screenTitle, { color: colors.text }]}>
            Eye specialists and clinics
          </Text>
          <Text style={[styles.screenSubtitle, { color: colors.textSecondary }]}>
            {dataSource === 'live'
              ? 'Live results from Google Maps'
              : 'Islamabad & Rawalpindi directory'}
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => initLocation(true)}
          style={styles.refreshIconBtn}
        >
          <Ionicons name="refresh" size={20} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {/* Data source + location notice */}
      <View style={[styles.sourceBanner, { backgroundColor: glass.fill, borderColor: glass.border }]}>
        <Ionicons
          name={dataSource === 'live' ? 'cloud-done-outline' : 'cloud-offline-outline'}
          size={15}
          color={colors.primary}
        />
        <Text style={[styles.sourceText, { color: colors.textSecondary }]}>
          {dataSource === 'live'
            ? 'Showing live clinics, hours and ratings near you.'
            : hasPlacesApiKey()
              ? 'Live directory unavailable. Showing the bundled clinic list.'
              : 'Showing the bundled clinic list. Add a Places API key for live results.'}
        </Text>
      </View>

      {/* Search Input Bar */}
      <View style={[styles.searchBox, { backgroundColor: glass.fill, borderColor: glass.border }]}>
        <Ionicons name="search" size={18} color={colors.textSecondary} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          placeholder="Search doctor, hospital, sector, or specialty"
          placeholderTextColor={colors.textSecondary}
          value={searchQuery}
          onChangeText={setSearchQuery}
          clearButtonMode="while-editing"
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity onPress={() => setSearchQuery('')}>
            <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        )}
      </View>

      {/* Region Segmented Filter (All, Islamabad, Rawalpindi) */}
      <View style={styles.regionFilterRow}>
        {CITY_FILTERS.map((city) => (
          <TouchableOpacity
            key={city}
            style={[
              styles.cityChip,
              cityFilter === city
                ? { backgroundColor: colors.primary }
                : { backgroundColor: glass.fill, borderColor: glass.border, borderWidth: 1 },
            ]}
            onPress={() => setCityFilter(city)}
          >
            <Text
              style={[
                styles.cityChipText,
                { color: cityFilter === city ? '#FFFFFF' : colors.text },
              ]}
            >
              {city}
            </Text>
          </TouchableOpacity>
        ))}

        <TouchableOpacity
          style={[
            styles.openNowChip,
            filterOpen
              ? { backgroundColor: '#10B981' }
              : { backgroundColor: glass.fill, borderColor: glass.border, borderWidth: 1 },
          ]}
          onPress={() => setFilterOpen((prev) => !prev)}
        >
          <Text
            style={[
              styles.cityChipText,
              { color: filterOpen ? '#FFFFFF' : colors.text },
            ]}
          >
            Open now
          </Text>
        </TouchableOpacity>
      </View>

      {/* Specialization Filter Horizontal Scroll */}
      <View style={styles.specialtyScrollWrapper}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={specialties}
          keyExtractor={(item) => item}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[
                styles.specialtyChip,
                selectedSpecialty === item
                  ? { backgroundColor: colors.text, borderColor: colors.text }
                  : { backgroundColor: glass.fill, borderColor: glass.border },
              ]}
              onPress={() => setSelectedSpecialty(item)}
            >
              <Text
                style={[
                  styles.specialtyChipText,
                  { color: selectedSpecialty === item ? colors.background : colors.textSecondary },
                ]}
              >
                {item}
              </Text>
            </TouchableOpacity>
          )}
        />
      </View>

      {/* Sort Options Bar */}
      <View style={styles.sortBar}>
        <Text style={[styles.resultCount, { color: colors.textSecondary }]}>
          Found {filteredDoctors.length} specialist clinic(s)
        </Text>

        <View style={styles.sortBtnRow}>
          <TouchableOpacity
            onPress={() => setSortBy('distance')}
            style={[
              styles.sortPill,
              sortBy === 'distance' && { borderBottomColor: colors.primary, borderBottomWidth: 2 },
            ]}
          >
            <Text
              style={[
                styles.sortPillText,
                { color: sortBy === 'distance' ? colors.primary : colors.textSecondary },
              ]}
            >
              Nearest
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setSortBy('rating')}
            style={[
              styles.sortPill,
              sortBy === 'rating' && { borderBottomColor: colors.primary, borderBottomWidth: 2 },
            ]}
          >
            <Text
              style={[
                styles.sortPillText,
                { color: sortBy === 'rating' ? colors.primary : colors.textSecondary },
              ]}
            >
              Top rated
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setSortBy('experience')}
            style={[
              styles.sortPill,
              sortBy === 'experience' && { borderBottomColor: colors.primary, borderBottomWidth: 2 },
            ]}
          >
            <Text
              style={[
                styles.sortPillText,
                { color: sortBy === 'experience' ? colors.primary : colors.textSecondary },
              ]}
            >
              Experience
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Doctors List */}
      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Locating nearby eye hospitals & specialists…
          </Text>
        </View>
      ) : (
        <FlatList
          data={filteredDoctors}
          keyExtractor={(item) => item.id}
          renderItem={renderDoctorCard}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => initLocation(true)}
              tintColor={colors.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.centerContainer}>
              <Ionicons name="search-outline" size={48} color={colors.textSecondary} />
              <Text style={[styles.emptyHeader, { color: colors.text }]}>
                No specialists found
              </Text>
              <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
                Try clearing your search query or switching filters to see all available eye centers.
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 12,
  },
  backBtn: {
    padding: 6,
    borderRadius: 8,
  },
  screenTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  screenSubtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  refreshIconBtn: {
    padding: 6,
  },
  sourceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  sourceText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 15,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    padding: 0,
  },
  regionFilterRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginTop: 10,
    gap: 8,
  },
  cityChip: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 8,
  },
  cityChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  openNowChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginLeft: 'auto',
  },
  specialtyScrollWrapper: {
    marginTop: 10,
    height: 34,
  },
  specialtyChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  specialtyChipText: {
    fontSize: 12,
    fontWeight: '500',
  },
  sortBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
  },
  resultCount: {
    fontSize: 12,
    fontWeight: '500',
  },
  sortBtnRow: {
    flexDirection: 'row',
    gap: 12,
  },
  sortPill: {
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  sortPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  listContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  cardContent: {
    padding: 16,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  cityBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  openBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  openBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  clinicTitle: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
    marginBottom: 4,
  },
  specialistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  specialistName: {
    fontSize: 13,
    fontWeight: '600',
  },
  expText: {
    fontSize: 12,
  },
  specializationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  specializationText: {
    fontSize: 12,
    fontWeight: '600',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  addressText: {
    fontSize: 12,
    flex: 1,
    lineHeight: 16,
  },
  ratingDistanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2E8F0',
  },
  ratingWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ratingNumber: {
    fontSize: 13,
    fontWeight: '700',
  },
  distanceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0284C715',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    gap: 4,
  },
  distanceText: {
    fontSize: 11,
    color: '#0284C7',
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  callBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    gap: 6,
  },
  directionsBtn: {
    flex: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    gap: 6,
  },
  actionBtnLabel: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
  },
  emptyHeader: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 12,
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
});
