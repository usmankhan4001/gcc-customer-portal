// KYC reference: "KYC" + optional separator + 6-12 alphanumerics that include at least one digit,
// so ordinary words ("KYC verification", "kyc completed") are not captured.
const KYC_REFERENCE_PATTERN = /KYC[-\s:#]{0,2}([A-Z0-9]{6,12})/gi;

export function extractKYCReference(text: string): string | null {
  for (const match of text.matchAll(KYC_REFERENCE_PATTERN)) {
    if (/\d/.test(match[1])) return match[1];
  }
  return null;
}
