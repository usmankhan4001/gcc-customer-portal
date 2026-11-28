/** The preset rejection reasons from the requirements; anything else is a custom reason. */
export const REJECTION_PRESETS = [
  'Blurry',
  'Expired',
  'Wrong document',
  'Proof of address too old',
  'Name mismatch',
] as const;

/** Finished documents staff put in the client's vault. Identity documents are the client's own uploads. */
export const DELIVERABLE_CATEGORIES = [
  { value: 'certificate_of_incorporation', label: 'Certificate of incorporation' },
  { value: 'trade_license', label: 'Trade licence' },
  { value: 'moa_aoa', label: 'Memorandum and articles' },
  { value: 'share_certificate', label: 'Share certificate' },
  { value: 'tax_certificate', label: 'Tax certificate' },
  { value: 'nominee_poa', label: 'Nominee power of attorney' },
  { value: 'bank_document', label: 'Bank document' },
  { value: 'other', label: 'Other' },
] as const;

export const REVIEW_LABEL = {
  uploaded: 'Uploaded',
  under_review: 'Under review',
  accepted: 'Accepted',
  rejected: 'Rejected',
} as const;
