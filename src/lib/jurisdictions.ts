export type JurisdictionId = 'uae' | 'hong-kong' | 'singapore' | 'bahrain' | 'ireland' | 'bvi';

export interface JurisdictionInfo {
  id: JurisdictionId;
  name: string;
  flagCode: string; // CountryFlag component code
  tax: string;
  popular?: boolean;
  description: string;
  features: string[];
}

// Prices and timelines are not here: they come from the catalog the admin edits.
// Single source of truth for jurisdiction catalog + detail content — was
// previously duplicated (and diverging) across services/page.tsx and
// services/[id]/page.tsx, with only uae/hong-kong having real copy.
export const JURISDICTIONS: JurisdictionInfo[] = [
  {
    id: 'uae',
    name: 'United Arab Emirates',
    flagCode: 'uae',
    tax: '9%; 0% on qualifying free zone income only',
    popular: true,
    description: 'Residence visa and tax residency options for those who genuinely relocate, local banking applications, and a cosmopolitan lifestyle base.',
    features: [
      '0% only on qualifying free zone income, on conditions; otherwise 9% above AED 375,000',
      'Applications to local banks such as Emirates NBD and FAB (the bank decides)',
      'Emirates ID and tax residency support (eligibility conditions apply)',
      'Up to 100% foreign ownership, depending on the activity',
    ],
  },
  {
    id: 'hong-kong',
    name: 'Hong Kong',
    flagCode: 'hong-kong',
    tax: '0% foreign-source only; 8.25% / 16.5% local',
    description: 'Remote setup, with applications to fintech providers such as Airwallex and Wise. Often used by online businesses.',
    features: [
      'Remote setup; identity checks still apply',
      '0% only on qualifying foreign-source profits; local profits are taxed at 8.25% / 16.5%',
      'Fintech account applications (the provider decides)',
      'Highly reputable global jurisdiction',
    ],
  },
  {
    id: 'bahrain',
    name: 'Bahrain',
    flagCode: 'bahrain',
    tax: '0% for most activities; exceptions apply',
    description: 'No general corporate income tax (exceptions apply), GCC market access, and local bank account applications.',
    features: [
      '0% corporate tax for most activities; exceptions apply',
      'GCC-wide market access',
      'Local bank account application (the bank decides)',
      '100% foreign ownership in most sectors',
    ],
  },
  {
    id: 'singapore',
    name: 'Singapore',
    flagCode: 'singapore',
    tax: '17% headline; reliefs may reduce it',
    description: 'A major global financial hub with a well-regarded company registry.',
    features: [
      '17% headline corporate tax rate; reliefs may reduce it for qualifying companies',
      'Established financial centre',
      'Remote incorporation',
      'Extensive double-tax treaty network',
    ],
  },
  {
    id: 'ireland',
    name: 'Ireland',
    flagCode: 'ireland',
    tax: '12.5% on trading income',
    description: 'A short indicative setup time, an EU jurisdiction, and a well-known 12.5% headline rate.',
    features: [
      'Short indicative incorporation timeline',
      'Full EU market access',
      '12.5% headline corporate tax rate',
      'Strong double-tax treaty network',
    ],
  },
  {
    id: 'bvi',
    name: 'BVI & Cayman',
    flagCode: 'bvi',
    tax: '0% local corporate tax; your home tax may apply',
    description: 'A common choice for holding structures and investment vehicles. Banks and authorities still see the beneficial owner.',
    features: [
      'No local corporate or capital gains tax; tax in your country of residence may still apply',
      'Registers are not fully public; banks and authorities still see the beneficial owner',
      'No minimum capital requirement',
      'Widely recognized for holding structures',
    ],
  },
];

export function getJurisdiction(id: string): JurisdictionInfo | undefined {
  return JURISDICTIONS.find((j) => j.id === id);
}
