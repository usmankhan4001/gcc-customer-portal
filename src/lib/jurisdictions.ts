export type JurisdictionId = 'uae' | 'hong-kong' | 'singapore' | 'bahrain' | 'ireland' | 'bvi';

export interface JurisdictionInfo {
  id: JurisdictionId;
  name: string;
  flagCode: string; // CountryFlag component code
  price: string; // display "starting from" price
  tax: string;
  timeline: string;
  popular?: boolean;
  description: string;
  features: string[];
}

// Single source of truth for jurisdiction catalog + detail content — was
// previously duplicated (and diverging) across services/page.tsx and
// services/[id]/page.tsx, with only uae/hong-kong having real copy.
export const JURISDICTIONS: JurisdictionInfo[] = [
  {
    id: 'uae',
    name: 'United Arab Emirates',
    flagCode: 'uae',
    price: '$1,500',
    tax: '0–9%, conditions apply',
    timeline: '~30 days',
    popular: true,
    description: 'A route to Emirates ID, UAE tax residency and local banking (subject to eligibility and bank approval) in a cosmopolitan lifestyle base.',
    features: [
      '9% corporate tax above AED 375,000 profit; 0% on qualifying Free Zone income if conditions are met',
      'Local bank applications (Emirates NBD, FAB), subject to bank approval',
      'Emirates ID and tax residency support, subject to eligibility',
      '100% foreign ownership',
    ],
  },
  {
    id: 'hong-kong',
    name: 'Hong Kong',
    flagCode: 'hong-kong',
    price: '$2,000',
    tax: '0% offshore, if eligible',
    timeline: '17–18 days',
    description: '100% remote. Fintech accounts via Airwallex & Wise, subject to their approval. The preferred structure for digital income earners.',
    features: [
      '100% fully remote setup',
      'Offshore-sourced profits may be exempt, subject to Inland Revenue conditions',
      'Fintech account application (Airwallex), subject to approval',
      'Highly reputable global jurisdiction',
    ],
  },
  {
    id: 'bahrain',
    name: 'Bahrain',
    flagCode: 'bahrain',
    price: '$1,500',
    tax: '0% for most activities',
    timeline: '~30 days',
    description: 'No general corporate income tax for most businesses, GCC market access, and local banking subject to bank approval.',
    features: [
      '0% corporate tax for most activities (oil and gas and large multinational groups excepted)',
      'GCC-wide market access',
      'Local bank account application, subject to approval',
      '100% foreign ownership in most sectors',
    ],
  },
  {
    id: 'singapore',
    name: 'Singapore',
    flagCode: 'singapore',
    price: '$2,000',
    tax: '17% headline',
    timeline: '17–18 days',
    description: 'A top-tier global financial hub with strong banking relationships and a reputation that opens doors.',
    features: [
      'Lower effective rates only through exemption schemes you qualify for',
      'World-class banking reputation',
      'Fast, fully remote incorporation',
      'Extensive double-tax treaty network',
    ],
  },
  {
    id: 'ireland',
    name: 'Ireland',
    flagCode: 'ireland',
    price: '$1,500',
    tax: '12.5% Corporate',
    timeline: '2–3 days',
    description: 'The fastest setup on our list, an EU-regulated jurisdiction, and a well-known 12.5% headline rate.',
    features: [
      'Fastest incorporation timeline available',
      'Full EU market access',
      '12.5% headline corporate tax rate',
      'Strong double-tax treaty network',
    ],
  },
  {
    id: 'bvi',
    name: 'BVI & Cayman',
    flagCode: 'bvi',
    price: 'Custom quote',
    tax: '0% local, conditions apply',
    timeline: 'Varies',
    description: 'A common choice for holding structures and investment vehicles. Privacy covers public registries only: banks and authorities still see the owner.',
    features: [
      'No local corporate or capital gains tax; substance rules and home-country tax still apply',
      'Public-registry privacy; banks and authorities still identify the owner',
      'No minimum capital requirement',
      'Widely recognized for holding structures',
    ],
  },
];

export function getJurisdiction(id: string): JurisdictionInfo | undefined {
  return JURISDICTIONS.find((j) => j.id === id);
}
