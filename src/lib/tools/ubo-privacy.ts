// src/lib/tools/ubo-privacy.ts
// Pure calculation and lookup module for UBO privacy assessment.
// Shared by /tools/ubo-privacy and unit tests to ensure consistent exposure classification.

export type UboJurisdictionKey = 'uae' | 'bvi' | 'uk' | 'us';
export type ExposureLevel = 'low' | 'high';

export interface UboJurisdictionProfile {
  key: UboJurisdictionKey;
  jurisdiction: string;
  selectLabel: string;
  exposureScore: number;
  publicRegistry: boolean;
  crsReporting: boolean;
  uboConfidential: boolean;
  recommendation: string;
}

export interface PrivacyResult {
  jurisdiction: string;
  exposureScore: number;
  publicRegistry: boolean;
  crsReporting: boolean;
  uboConfidential: boolean;
  recommendation: string;
  exposureLevel: ExposureLevel;
  exposureLabel: string;
  publicRegistryLabel: string;
  uboProtectionLabel: string;
}

export const UBO_EXPOSURE_THRESHOLD = 40;

export const UBO_JURISDICTION_PROFILES: Record<UboJurisdictionKey, UboJurisdictionProfile> = {
  uae: {
    key: 'uae',
    jurisdiction: 'UAE Free Zone',
    selectLabel: 'UAE Free Zone (Dubai / RAK)',
    exposureScore: 20,
    publicRegistry: false,
    crsReporting: true,
    uboConfidential: true,
    recommendation:
      'UAE shareholder and beneficial owner registers are not open to the general public. Authorities and banks still see the beneficial owner.',
  },
  bvi: {
    key: 'bvi',
    jurisdiction: 'British Virgin Islands (BVI)',
    selectLabel: 'British Virgin Islands (BVI)',
    exposureScore: 15,
    publicRegistry: false,
    crsReporting: true,
    uboConfidential: true,
    recommendation:
      'Beneficial owner registers are not open to general public inspection. Registered agents, authorities and banks still see the beneficial owner.',
  },
  uk: {
    key: 'uk',
    jurisdiction: 'United Kingdom (Companies House)',
    selectLabel: 'United Kingdom (Companies House)',
    exposureScore: 95,
    publicRegistry: true,
    crsReporting: true,
    uboConfidential: false,
    recommendation:
      'High public exposure: details of Persons with Significant Control, including name, birth month and nationality, are published online.',
  },
  us: {
    key: 'us',
    jurisdiction: 'United States (Delaware / Wyoming)',
    selectLabel: 'United States (Delaware / Wyoming)',
    exposureScore: 40,
    publicRegistry: false,
    crsReporting: false,
    uboConfidential: true,
    recommendation:
      'No public shareholder listing in Wyoming or Delaware. Federal beneficial ownership reporting rules have changed recently, so confirm what applies. Banks still identify the beneficial owner.',
  },
};

export const UBO_JURISDICTION_OPTIONS: { value: UboJurisdictionKey; label: string }[] = [
  { value: 'uae', label: UBO_JURISDICTION_PROFILES.uae.selectLabel },
  { value: 'bvi', label: UBO_JURISDICTION_PROFILES.bvi.selectLabel },
  { value: 'uk', label: UBO_JURISDICTION_PROFILES.uk.selectLabel },
  { value: 'us', label: UBO_JURISDICTION_PROFILES.us.selectLabel },
];

/**
 * Determines whether an exposure score falls in the low-exposure (private) category.
 * A score <= 40 is classified as low exposure (including US Delaware/Wyoming at 40).
 */
export function isLowExposure(score: number): boolean {
  return score <= UBO_EXPOSURE_THRESHOLD;
}

/**
 * Classifies a numerical exposure score into low or high exposure with corresponding badge label.
 */
export function classifyExposure(score: number): {
  level: ExposureLevel;
  label: string;
  isLow: boolean;
} {
  const low = isLowExposure(score);
  return {
    level: low ? 'low' : 'high',
    label: low ? 'Low Public Exposure' : 'High Public Exposure',
    isLow: low,
  };
}

/**
 * Returns formatted tile label for public online registry status.
 */
export function getPublicRegistryLabel(publicRegistry: boolean): string {
  return publicRegistry ? 'YES (Publicly Searchable)' : 'NO (Not Public)';
}

/**
 * Returns formatted tile label for who can see the beneficial owner.
 */
export function getUboProtectionLabel(uboConfidential: boolean): string {
  return uboConfidential ? 'Banks and authorities only' : 'Published Online';
}

/**
 * Invariant verification helper: verifies that the exposure score classification
 * never contradicts the public registry and UBO confidentiality facts.
 */
export function isConsistent(
  score: number,
  publicRegistry: boolean,
  uboConfidential: boolean
): boolean {
  const low = isLowExposure(score);
  if (low) {
    // Low exposure must not be public and must be confidential
    return !publicRegistry && uboConfidential;
  } else {
    // High exposure must have public registry or disclosed UBO
    return publicRegistry || !uboConfidential;
  }
}

/**
 * Retrieves the privacy result for a given jurisdiction.
 * Unknown or unrecognised jurisdiction keys fall back gracefully to 'uae'.
 */
export function checkExposure(jurisdiction: string): PrivacyResult {
  const normalizedKey = (jurisdiction || '').trim().toLowerCase() as UboJurisdictionKey;
  const profile = UBO_JURISDICTION_PROFILES[normalizedKey] ?? UBO_JURISDICTION_PROFILES.uae;
  const classification = classifyExposure(profile.exposureScore);

  return {
    jurisdiction: profile.jurisdiction,
    exposureScore: profile.exposureScore,
    publicRegistry: profile.publicRegistry,
    crsReporting: profile.crsReporting,
    uboConfidential: profile.uboConfidential,
    recommendation: profile.recommendation,
    exposureLevel: classification.level,
    exposureLabel: classification.label,
    publicRegistryLabel: getPublicRegistryLabel(profile.publicRegistry),
    uboProtectionLabel: getUboProtectionLabel(profile.uboConfidential),
  };
}
