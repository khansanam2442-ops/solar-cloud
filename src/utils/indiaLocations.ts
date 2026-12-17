import rawIndiaLocations from '../data/indiaLocations.json';

export type IndiaRegionType = 'STATE' | 'UT';

export interface IndiaLocationState {
  name: string;
  isoCode: string;
  gstCode: string;
  type: IndiaRegionType;
  aliases: string[];
  cities: string[];
}

export const INDIA_STATES_AND_UTS: IndiaLocationState[] = rawIndiaLocations as IndiaLocationState[];

const normalizeMatchText = (value?: string): string =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ');

const CITY_SEARCH_ALIASES: Record<string, string[]> = {
  bengaluru: ['bangalore'],
  mysuru: ['mysore'],
  mangaluru: ['mangalore'],
  hubballi: ['hubli'],
  belagavi: ['belgaum'],
  kalaburagi: ['gulbarga'],
  shivamogga: ['shimoga'],
  tumakuru: ['tumkur'],
  mumbai: ['bombay'],
  pune: ['poona'],
  kolkata: ['calcutta'],
  chennai: ['madras'],
  thiruvananthapuram: ['trivandrum'],
  kochi: ['cochin'],
  kozhikode: ['calicut'],
  thrissur: ['trichur'],
  vadodara: ['baroda'],
  gurugram: ['gurgaon'],
  prayagraj: ['allahabad'],
  varanasi: ['benares', 'banaras'],
  ayodhya: ['faizabad'],
  'chhatrapati sambhajinagar': ['aurangabad'],
  dharashiv: ['osmanabad'],
  puducherry: ['pondicherry'],
  vijayapura: ['bijapur']
};

export function getIndiaStateRecord(input?: string): IndiaLocationState | undefined {
  const clean = normalizeMatchText(input);
  if (!clean) return undefined;

  for (const entry of INDIA_STATES_AND_UTS) {
    if (normalizeMatchText(entry.name) === clean) return entry;
    if (entry.isoCode.toLowerCase() === clean) return entry;
    if (entry.gstCode && entry.gstCode === clean) return entry;
    if (entry.aliases.some(alias => normalizeMatchText(alias) === clean)) return entry;
  }

  return undefined;
}

export function normalizeIndiaStateName(input?: string): string {
  const trimmed = String(input || '').trim();
  if (!trimmed) return '';
  const match = getIndiaStateRecord(trimmed);
  return match ? match.name : trimmed;
}

export function resolveIndiaStateFromGstin(gstin?: string): string {
  const clean = String(gstin || '').trim().toUpperCase();
  if (/^\d{2}[A-Z0-9]{13}$/.test(clean) || /^\d{2}[A-Z]{5}\d{4}/.test(clean)) {
    const code = clean.slice(0, 2);
    const match = INDIA_STATES_AND_UTS.find(s => s.gstCode === code);
    if (match) return match.name;
  }
  return '';
}

export function getCitiesForIndiaState(stateName?: string): string[] {
  const record = getIndiaStateRecord(stateName);
  return record ? record.cities : [];
}

export function isCityInIndiaState(cityName?: string, stateName?: string): boolean {
  const cleanCity = normalizeMatchText(cityName);
  if (!cleanCity) return false;
  const cities = getCitiesForIndiaState(stateName);
  if (cities.length === 0) return false;
  return cities.some(c => normalizeMatchText(c) === cleanCity);
}

export function inferIndiaStateFromCity(cityName?: string): string {
  const cleanCity = normalizeMatchText(cityName);
  if (!cleanCity) return '';
  const matches = INDIA_STATES_AND_UTS.filter(entry =>
    entry.cities.some(c => normalizeMatchText(c) === cleanCity)
  );
  return matches.length === 1 ? matches[0].name : '';
}

export function searchIndiaStates(query: string): IndiaLocationState[] {
  const q = normalizeMatchText(query);
  if (!q) return INDIA_STATES_AND_UTS;

  const prefixMatches: IndiaLocationState[] = [];
  const otherMatches: IndiaLocationState[] = [];

  for (const entry of INDIA_STATES_AND_UTS) {
    const normName = normalizeMatchText(entry.name);
    const aliasMatch = entry.aliases.some(a => normalizeMatchText(a).includes(q));
    const codeMatch = entry.isoCode.toLowerCase() === q || entry.gstCode === q;

    if (normName.startsWith(q)) {
      prefixMatches.push(entry);
    } else if (normName.includes(q) || aliasMatch || codeMatch) {
      otherMatches.push(entry);
    }
  }

  return [...prefixMatches, ...otherMatches];
}

export function searchIndiaCities(
  stateName: string,
  query: string,
  limit: number = 150
): { matches: string[]; totalMatches: number } {
  const cities = getCitiesForIndiaState(stateName);
  if (cities.length === 0) return { matches: [], totalMatches: 0 };

  const q = String(query || '').trim().toLowerCase();
  if (!q) {
    return {
      matches: cities.slice(0, limit),
      totalMatches: cities.length
    };
  }

  const prefixMatches: string[] = [];
  const otherMatches: string[] = [];

  for (const city of cities) {
    const lowerCity = city.toLowerCase();
    const aliases = CITY_SEARCH_ALIASES[lowerCity] || [];
    const aliasHits = aliases.some(a => a.includes(q));

    if (lowerCity.startsWith(q)) {
      prefixMatches.push(city);
    } else if (lowerCity.includes(q) || aliasHits) {
      otherMatches.push(city);
    }
  }

  const combined = [...prefixMatches, ...otherMatches];
  return {
    matches: combined.slice(0, limit),
    totalMatches: combined.length
  };
}
