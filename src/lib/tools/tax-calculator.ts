// Shared by /tools/tax-calculator and /api/calculator/evaluate so option values cannot drift.
// Rates are mock placeholders that still need a tax review (see docs/ai/features/tool-tax-calculator.md).

export const HOME_TAX_RATES: Record<string, number> = {
  NL: 0.495,
  DE: 0.475,
  FR: 0.45,
  GB: 0.45,
  US: 0.37,
  CA: 0.33,
  AU: 0.325,
  AE: 0.0,
  SG: 0.17,
  HK: 0.165,
  IE: 0.33,
  ES: 0.47,
  IT: 0.43,
  PT: 0.48,
  SE: 0.52,
  BE: 0.5,
  JP: 0.45,
  IN: 0.3,
  BR: 0.34,
  MX: 0.35,
};

export const JURISDICTION_TAX_RATES: Record<string, number> = {
  hong_kong: 0.0825,
  singapore: 0.17,
  uae: 0.0,
  delaware_usa: 0.0,
  uk_limited: 0.19,
  estonia_e_residency: 0.0,
  georgia: 0.01,
  cyprus: 0.125,
  malta: 0.05,
  bvi: 0.0,
  cayman: 0.0,
  labuan: 0.03,
};

// Every code here must exist in the server tables above (enforced by the test).
export const CALCULATOR_COUNTRIES = [
  { code: 'US', name: 'United States' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'CA', name: 'Canada' },
  { code: 'AU', name: 'Australia' },
  { code: 'IN', name: 'India' },
];

export const CALCULATOR_TARGETS = [
  { code: 'uae', name: 'UAE Free Zone' },
  { code: 'hong_kong', name: 'Hong Kong' },
  { code: 'singapore', name: 'Singapore' },
  { code: 'bvi', name: 'BVI / Offshore Holding' },
];

export const CALCULATOR_DISCLAIMER =
  'Illustration only, not tax, legal or financial advice. The rates are unverified placeholders. Get advice on your own situation before acting.';

// Conditions behind each destination rate above; a 0% is never shown without one.
const TARGET_CONDITIONS: Record<string, string> = {
  uae: '0% assumes a Qualifying Free Zone Person earning only qualifying income. Otherwise UAE corporate tax is 9% on profit above AED 375,000.',
  hong_kong: '8.25% is applied to the whole profit. Local profits are taxed at 8.25% or 16.5% by band; foreign-source profits may be exempt only on conditions.',
  singapore: '17% headline rate, with no reliefs applied.',
  bvi: '0% is the local corporate income tax only. Tax in your country of residence may still apply.',
};

const percent = (rate: number) => `${Number((rate * 100).toFixed(2))}%`;

/** Plain-language assumptions shown with every result. */
export function calculatorAssumptions(country: string, target: string): string[] {
  return [
    `Current country rate used: ${percent(HOME_TAX_RATES[country])}, applied flat to the whole profit (no bands, reliefs, social charges or tax on dividends).`,
    `Destination rate used: ${percent(JURISDICTION_TAX_RATES[target])}. ${TARGET_CONDITIONS[target] ?? ''}`.trim(),
    'You genuinely move your tax residency and run the business from the destination. Otherwise your current country may still tax the company or you.',
    ...(country === 'US' ? ['US citizens and green card holders are generally taxed on worldwide income wherever they live, so the real saving may be far lower or nil.'] : []),
    'Setup and running costs, exit taxes and VAT are not included.',
  ];
}

export interface CalculatorResult {
  savings: number;
  currentTax: number;
  targetTax: number;
}

/** Maps the /api/calculator/evaluate body to what the page shows; null if the shape is wrong. */
export function mapCalculatorResponse(data: unknown): CalculatorResult | null {
  const d = data as Record<string, unknown> | null;
  const savings = d?.net_annual_savings;
  const currentTax = d?.home_tax_amount;
  const targetTax = d?.optimized_tax_amount;
  if (![savings, currentTax, targetTax].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return null;
  }
  return { savings: savings as number, currentTax: currentTax as number, targetTax: targetTax as number };
}
