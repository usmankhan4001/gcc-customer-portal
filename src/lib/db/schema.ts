import {
  pgTable,
  text,
  timestamp,
  uuid,
  pgEnum,
  boolean,
  integer,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------
// `role` is a real pgEnum (stable, unlikely to change). Everything else that
// is likely to keep evolving early on (status/category-style fields) uses
// `text(..., { enum: [...] })` instead — same TS-level safety, no ALTER TYPE
// friction when a new stage/category gets added.

export const roleEnum = pgEnum('user_role', [
  'client',
  'staff',
  'operations',
  'admin',
  'super_admin',
  // Phase 1 staff roles (see src/lib/staff/roles.ts). Legacy `admin` is treated as super_admin
  // and `staff` as incorporation_va there, so existing accounts keep working.
  'client_relations',
  'incorporation_va',
  'marketing_va',
]);

// ---------------------------------------------------------------------------
// users
// ---------------------------------------------------------------------------

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').unique(),
  whatsapp_number: text('whatsapp_number').notNull().unique(),
  full_name: text('full_name'),
  password_hash: text('password_hash'),
  role: roleEnum('role').default('client').notNull(),
  country_of_residence: text('country_of_residence'),
  // The number the client proved they hold with a one-time code. Verified only while it equals whatsapp_number,
  // so any other path that changes the number un-verifies it without having to remember to.
  whatsapp_verified_number: text('whatsapp_verified_number'),
  whatsapp_verified_at: timestamp('whatsapp_verified_at'),
  avatar_url: text('avatar_url'),
  whatsapp_alerts_enabled: boolean('whatsapp_alerts_enabled').default(true).notNull(),
  email_alerts_enabled: boolean('email_alerts_enabled').default(true).notNull(),
  // Staff accounts are disabled, never deleted (history and audit rows keep pointing at them).
  account_status: text('account_status', { enum: ['active', 'disabled'] }).default('active').notNull(),
  disabled_at: timestamp('disabled_at'),
  // TOTP second factor, required for every staff role.
  totp_secret: text('totp_secret'),
  totp_enabled: boolean('totp_enabled').default(false).notNull(),
  last_login_at: timestamp('last_login_at'),
  // Set when a client deleted their account: the row stays as an anonymous placeholder and no session for it works.
  deleted_at: timestamp('deleted_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// companies
// ---------------------------------------------------------------------------

export const companies = pgTable('companies', {
  id: uuid('id').primaryKey().defaultRandom(),
  user_id: uuid('user_id').references(() => users.id).notNull(),
  company_name: text('company_name').notNull(),
  jurisdiction: text('jurisdiction', {
    enum: ['uae', 'hong-kong', 'singapore', 'bahrain', 'ireland', 'bvi'],
  }).notNull(),
  tier: text('tier', {
    enum: ['tier_1_self', 'tier_2_nominee', 'tier_3_shelf'],
  }).notNull(),
  track_type: text('track_type', { enum: ['remote', 'gulf'] }),
  status: text('status', {
    enum: [
      'lead',
      'onboarding',
      'official_kyc_pending',
      'filing_in_progress',
      'bank_opening',
      'active',
      'renewal_due',
      'suspended',
      'archived',
    ],
  })
    .default('lead')
    .notNull(),
  official_kyc_completed: boolean('official_kyc_completed').default(false).notNull(),
  official_kyc_reference: text('official_kyc_reference'),
  trade_license_number: text('trade_license_number'),
  incorporation_date: timestamp('incorporation_date'),
  license_expiry_date: timestamp('license_expiry_date'),
  assigned_to: uuid('assigned_to').references((): any => users.id),
  // Which catalog package was bought (catalog_packages.key); `tier` above is the nearest legacy value.
  package_key: text('package_key'),
  // Given by the client as their first dashboard task: up to three options (first preferred) and what the company does.
  name_options: jsonb('name_options').$type<string[]>(),
  business_activity: text('business_activity'),
  annual_revenue_estimate: integer('annual_revenue_estimate'),
  fiscal_year_end: text('fiscal_year_end'), // "MM-DD"
  // Registration pipeline (src/lib/staff/stages.ts). `status` above is the older lifecycle field.
  stage: text('stage', {
    enum: [
      'order_confirmed',
      'documents_under_review',
      'kyc_pending',
      'name_approved',
      'signatures_pending',
      'filed_with_registry',
      'incorporated',
      'documents_delivered',
      'cancelled',
      'refunded',
    ],
  })
    .default('order_confirmed')
    .notNull(),
  stage_changed_at: timestamp('stage_changed_at').defaultNow().notNull(),
  bank_stage: text('bank_stage', {
    enum: ['prepared', 'submitted_to_provider', 'provider_kyc_required', 'approved', 'access_handed_over', 'rejected'],
  }),
  bank_rejection_reason: text('bank_rejection_reason'),
  // On hold records who we are waiting on and why.
  on_hold: boolean('on_hold').default(false).notNull(),
  waiting_on: text('waiting_on', { enum: ['client', 'us', 'provider', 'registry'] }),
  hold_reason: text('hold_reason'),
  registration_number: text('registration_number'),
  filing_reference: text('filing_reference'),
  next_action: text('next_action'),
  next_due_at: timestamp('next_due_at'),
  // Staff's estimate of when the registration completes; shown to the client as an estimate.
  estimated_completion_at: timestamp('estimated_completion_at'),
  estimate_updated_at: timestamp('estimate_updated_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// documents / document_versions / shareable_links / document_access_log
// ---------------------------------------------------------------------------

export const documents = pgTable('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  user_id: uuid('user_id').references(() => users.id).notNull(),
  company_id: uuid('company_id').references(() => companies.id),
  file_name: text('file_name').notNull(),
  r2_key: text('r2_key').notNull(),
  category: text('category', {
    enum: [
      'trade_license',
      'moa_aoa',
      'share_certificate',
      'tax_certificate',
      'nominee_poa',
      'bank_document',
      'passport',
      'proof_of_address',
      'certificate_of_incorporation',
      'other',
    ],
  })
    .default('other')
    .notNull(),
  // client_upload = what the client sent in; deliverable = finished document staff put in the vault.
  kind: text('kind', { enum: ['client_upload', 'deliverable'] }).default('client_upload').notNull(),
  review_status: text('review_status', { enum: ['uploaded', 'under_review', 'accepted', 'rejected'] })
    .default('uploaded')
    .notNull(),
  reviewed_by: uuid('reviewed_by').references(() => users.id),
  reviewed_at: timestamp('reviewed_at'),
  rejection_reason: text('rejection_reason'),
  // Which document requirement (catalog_document_requirements.key) this file answers.
  requirement_key: text('requirement_key'),
  mime_type: text('mime_type'),
  file_size_bytes: integer('file_size_bytes'),
  status: text('status', { enum: ['active', 'archived', 'superseded'] })
    .default('active')
    .notNull(),
  expiry_date: timestamp('expiry_date'),
  uploaded_by: uuid('uploaded_by').references(() => users.id),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const documentVersions = pgTable('document_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  document_id: uuid('document_id').references(() => documents.id).notNull(),
  version_number: integer('version_number').notNull(),
  r2_key: text('r2_key').notNull(),
  file_name: text('file_name').notNull(),
  uploaded_by: uuid('uploaded_by').references(() => users.id),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const shareableLinks = pgTable('shareable_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  document_id: uuid('document_id').references(() => documents.id).notNull(),
  // SHA-256 of the link token. Rows made before spec 023 hold the raw token until they expire.
  token: text('token').notNull().unique(),
  password_hash: text('password_hash'),
  // A pack link: every document it exposes (document_id is the first). Null = document_id only.
  pack_document_ids: jsonb('pack_document_ids').$type<string[]>(),
  expires_at: timestamp('expires_at').notNull(),
  created_by: uuid('created_by').references(() => users.id).notNull(),
  access_count: integer('access_count').default(0).notNull(),
  revoked: boolean('revoked').default(false).notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const documentAccessLog = pgTable('document_access_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  document_id: uuid('document_id').references(() => documents.id).notNull(),
  accessed_by: uuid('accessed_by').references(() => users.id),
  action: text('action', { enum: ['viewed', 'downloaded', 'refused'] }).notNull(),
  accessed_at: timestamp('accessed_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// audit_events: append-only. A DB trigger (see the Phase 1 migration) rejects UPDATE and DELETE.
// No foreign keys on purpose: the log must outlive any user, company or document it mentions,
// so the actor's name and role are copied in at write time.
// ---------------------------------------------------------------------------

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actor_id: uuid('actor_id'),
    actor_name: text('actor_name'),
    actor_role: text('actor_role'),
    action: text('action').notNull(), // e.g. stage.changed, document.accepted, document.viewed
    entity_type: text('entity_type').notNull(), // company | document | user
    entity_id: text('entity_id').notNull(),
    company_id: uuid('company_id'),
    details: jsonb('details'),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('audit_events_company_idx').on(t.company_id, t.created_at),
    index('audit_events_entity_idx').on(t.entity_type, t.entity_id),
  ],
);

// ---------------------------------------------------------------------------
// Catalog: every price, package, add-on and document requirement the client sees comes from these tables
// (managed at /admin/catalog). A null price means "not priced yet" and the item is not offered.
// ---------------------------------------------------------------------------

export const catalogPackages = pgTable(
  'catalog_packages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jurisdiction: text('jurisdiction').notNull(), // hong-kong, uae, ...
    key: text('key').notNull(), // self_ubo | nominee_director | hire_ubo
    name: text('name').notNull(),
    summary: text('summary'),
    tier: text('tier', { enum: ['tier_1_self', 'tier_2_nominee', 'tier_3_shelf'] }).notNull(),
    price_cents: integer('price_cents'),
    currency: text('currency').default('usd').notNull(),
    timeline_min_days: integer('timeline_min_days'),
    timeline_max_days: integer('timeline_max_days'),
    timeline_note: text('timeline_note'), // what the timeline depends on
    recommended: boolean('recommended').default(false).notNull(),
    active: boolean('active').default(false).notNull(),
    sort: integer('sort').default(0).notNull(),
    updated_at: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('catalog_packages_key_idx').on(t.jurisdiction, t.key)],
);

export const catalogAddons = pgTable(
  'catalog_addons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    key: text('key').notNull().unique(), // bank_account | bookkeeping_tax
    name: text('name').notNull(),
    summary: text('summary'),
    price_cents: integer('price_cents'),
    currency: text('currency').default('usd').notNull(),
    max_quantity: integer('max_quantity').default(1).notNull(), // bank accounts: more than one allowed
    jurisdictions: text('jurisdictions').array(), // null = every jurisdiction
    package_keys: text('package_keys').array(), // null = every package
    options: jsonb('options'), // e.g. bank providers: ["Airwallex","Stripe","Wise","Aspire"]
    active: boolean('active').default(false).notNull(),
    sort: integer('sort').default(0).notNull(),
    updated_at: timestamp('updated_at').defaultNow().notNull(),
  },
);

export const catalogDocumentRequirements = pgTable(
  'catalog_document_requirements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jurisdiction: text('jurisdiction').notNull(),
    package_key: text('package_key'), // null = required for every package
    key: text('key').notNull(),
    label: text('label').notNull(),
    help: text('help'),
    category: text('category').default('other').notNull(), // documents.category the upload is filed under
    required: boolean('required').default(true).notNull(),
    active: boolean('active').default(true).notNull(),
    sort: integer('sort').default(0).notNull(),
    updated_at: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('catalog_doc_req_idx').on(t.jurisdiction, t.package_key, t.key)],
);

// A quote is the visitor's choice (package + add-ons) saved before any account exists. The id is the only
// handle; totals are recomputed from the catalog at checkout, so nothing stored here is trusted for price.
// A document staff asked one client for: either a checklist item or a custom one (requirement_key "custom:...").
export const documentRequests = pgTable(
  'document_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    company_id: uuid('company_id').references(() => companies.id).notNull(),
    requirement_key: text('requirement_key').notNull(),
    label: text('label').notNull(),
    note: text('note'),
    due_date: timestamp('due_date').notNull(),
    requested_by: uuid('requested_by').references(() => users.id),
    requested_at: timestamp('requested_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('document_requests_company_key_idx').on(t.company_id, t.requirement_key)],
);

export const quotes = pgTable('quotes', {
  id: uuid('id').primaryKey().defaultRandom(),
  jurisdiction: text('jurisdiction').notNull(),
  package_key: text('package_key').notNull(),
  addons: jsonb('addons').notNull(), // [{ key, quantity, option? }]
  total_cents: integer('total_cents').notNull(),
  currency: text('currency').notNull(),
  user_id: uuid('user_id'),
  order_id: uuid('order_id'),
  expires_at: timestamp('expires_at').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// milestones (drives PipelineStepTracker)
// ---------------------------------------------------------------------------

export const milestones = pgTable('milestones', {
  id: uuid('id').primaryKey().defaultRandom(),
  company_id: uuid('company_id').references(() => companies.id).notNull(),
  stage_index: integer('stage_index').notNull(), // 1-6
  stage_name: text('stage_name').notNull(),
  status: text('status', { enum: ['pending', 'in_progress', 'completed'] })
    .default('pending')
    .notNull(),
  description: text('description'),
  official_portal_url: text('official_portal_url'),
  completed_at: timestamp('completed_at'),
  completed_by: uuid('completed_by').references(() => users.id),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// orders / jurisdiction_pricing / renewals
// ---------------------------------------------------------------------------

export const orders = pgTable('orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  user_id: uuid('user_id').references(() => users.id).notNull(),
  company_id: uuid('company_id').references(() => companies.id).notNull(),
  order_type: text('order_type', {
    enum: ['new_formation', 'renewal', 'tax_filing', 'other'],
  })
    .default('new_formation')
    .notNull(),
  amount_total: integer('amount_total').notNull(), // cents
  currency: text('currency').default('usd').notNull(),
  stripe_session_id: text('stripe_session_id'),
  stripe_payment_intent_id: text('stripe_payment_intent_id'),
  payment_status: text('payment_status', {
    enum: ['unpaid', 'processing', 'paid', 'failed', 'refunded'],
  })
    .default('unpaid')
    .notNull(),
  line_items: jsonb('line_items'),
  paid_at: timestamp('paid_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const jurisdictionPricing = pgTable('jurisdiction_pricing', {
  id: uuid('id').primaryKey().defaultRandom(),
  jurisdiction: text('jurisdiction', {
    enum: ['uae', 'hong-kong', 'singapore', 'bahrain', 'ireland', 'bvi'],
  }).notNull(),
  tier: text('tier', {
    enum: ['tier_1_self', 'tier_2_nominee', 'tier_3_shelf'],
  }).notNull(),
  price_usd: integer('price_usd').notNull(), // cents
  updated_by: uuid('updated_by').references(() => users.id),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

export const renewals = pgTable('renewals', {
  id: uuid('id').primaryKey().defaultRandom(),
  company_id: uuid('company_id').references(() => companies.id).notNull(),
  renewal_year: integer('renewal_year').notNull(),
  // Null on rows made before staff chose a type.
  renewal_type: text('renewal_type', { enum: ['annual_return', 'registered_office', 'nominee', 'tax_return'] }),
  due_date: timestamp('due_date').notNull(),
  status: text('status', {
    enum: ['upcoming', 'invoiced', 'paid', 'overdue', 'renewed'],
  })
    .default('upcoming')
    .notNull(),
  order_id: uuid('order_id').references(() => orders.id),
  // US cents, set by staff. Null = fee not known yet, so no online payment is offered.
  fee_cents: integer('fee_cents'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// Webhook dedupe: one row per delivered event ("<source>:<id>"). Insert-first claims an event;
// rows older than ~30 days can be deleted.
export const processedWebhookEvents = pgTable('processed_webhook_events', {
  id: text('id').primaryKey(),
  source: text('source').notNull(),
  received_at: timestamp('received_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// jurisdiction_tax_rules (ComplianceSnapshot / compliance-calendar data source)
// ---------------------------------------------------------------------------

export const jurisdictionTaxRules = pgTable('jurisdiction_tax_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  jurisdiction: text('jurisdiction', {
    enum: ['uae', 'hong-kong', 'singapore', 'bahrain', 'ireland', 'bvi'],
  }).notNull(),
  tax_type: text('tax_type', { enum: ['corporate', 'vat', 'other'] }).notNull(),
  rate_percent: integer('rate_percent').notNull(), // basis points would be ideal; keep integer percent *100 for 1 decimal precision
  threshold_amount: integer('threshold_amount'),
  currency: text('currency').default('usd').notNull(),
  filing_frequency: text('filing_frequency', {
    enum: ['annual', 'quarterly', 'monthly'],
  }).notNull(),
  filing_deadline_rule: text('filing_deadline_rule').notNull(),
  notes: text('notes'),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// notifications / push_subscriptions / promo_banners
// ---------------------------------------------------------------------------

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  user_id: uuid('user_id').references(() => users.id).notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  type: text('type', {
    enum: ['info', 'success', 'warning', 'action_required'],
  })
    .default('info')
    .notNull(),
  category: text('category', {
    enum: ['kyc', 'payment', 'document', 'renewal', 'promo', 'system', 'stage'],
  })
    .default('system')
    .notNull(),
  link_url: text('link_url'),
  // One row per (event, company, moment): a unique key makes a repeated event a no-op instead of a second message.
  dedupe_key: text('dedupe_key').unique(),
  is_read: boolean('is_read').default(false).notNull(),
  whatsapp_status: text('whatsapp_status', {
    enum: ['not_sent', 'sent', 'failed'],
  }).default('not_sent'),
  email_status: text('email_status', {
    enum: ['not_sent', 'sent', 'failed'],
  }).default('not_sent'),
  push_status: text('push_status', {
    enum: ['not_sent', 'sent', 'failed'],
  }).default('not_sent'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  user_id: uuid('user_id').references(() => users.id).notNull(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh_key: text('p256dh_key').notNull(),
  auth_key: text('auth_key').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const promoBanners = pgTable('promo_banners', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  link_url: text('link_url'),
  active: boolean('active').default(true).notNull(),
  starts_at: timestamp('starts_at').defaultNow().notNull(),
  ends_at: timestamp('ends_at'),
  created_by: uuid('created_by').references(() => users.id),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// leads (lead-gen tool captures — kept distinct from `users`)
// ---------------------------------------------------------------------------

export const leads = pgTable('leads', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email'),
  whatsapp_number: text('whatsapp_number'),
  source_tool: text('source_tool', {
    enum: [
      'tax_calculator',
      'banking_odds',
      'nda_generator',
      'jurisdiction_quiz',
      'vat_scorer',
      'ubo_privacy',
      'compliance_calendar',
      'visa_estimator',
      'name_checker',
      'qfzp_eligibility',
      'france_landing',
    ],
  }).notNull(),
  tool_input: jsonb('tool_input'),
  tool_result: jsonb('tool_result'),
  pdf_r2_key: text('pdf_r2_key'),
  estimated_revenue_band: text('estimated_revenue_band', {
    enum: ['under_50k', '50k_150k', '150k_500k', 'over_500k'],
  }),
  industry_risk_tier: text('industry_risk_tier', {
    enum: ['low', 'medium', 'high'],
  }),
  primary_interest_jurisdiction: text('primary_interest_jurisdiction', {
    enum: ['uae', 'hong-kong', 'singapore', 'bahrain', 'ireland', 'bvi'],
  }),
  persona_tag: text('persona_tag'),
  funnel_track: text('funnel_track', {
    enum: ['self_serve', 'consultation_led'],
  }),
  converted_user_id: uuid('converted_user_id').references(() => users.id),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// otp_codes (Phase 1b auth — WhatsApp OTP)
// ---------------------------------------------------------------------------

export const otpCodes = pgTable('otp_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  whatsapp_number: text('whatsapp_number').notNull(),
  otp_hash: text('otp_hash').notNull(),
  expires_at: timestamp('expires_at').notNull(),
  consumed: boolean('consumed').default(false).notNull(),
  attempts: integer('attempts').default(0).notNull(), // wrong guesses; code is dead after MAX_OTP_ATTEMPTS
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// referrals (Affiliate/Referral Tracker)
// ---------------------------------------------------------------------------

export const referrals = pgTable('referrals', {
  id: uuid('id').primaryKey().defaultRandom(),
  referrer_user_id: uuid('referrer_user_id').references(() => users.id).notNull(),
  referred_email: text('referred_email'),
  referred_name: text('referred_name'),
  status: text('status', {
    enum: ['sent', 'signed_up', 'paid'],
  }).default('sent').notNull(),
  commission_amount: integer('commission_amount'), // cents
  referred_user_id: uuid('referred_user_id').references(() => users.id),
  note: text('note'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// events (general lifecycle & audit event log)
// ---------------------------------------------------------------------------

export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    event_type: text('event_type').notNull(),
    user_id: uuid('user_id').references(() => users.id),
    lead_id: uuid('lead_id').references(() => leads.id),
    payload: jsonb('payload').default({}),
    ip_address: text('ip_address'),
    user_agent: text('user_agent'),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('events_event_type_idx').on(table.event_type),
    index('events_user_id_idx').on(table.user_id),
    index('events_lead_id_idx').on(table.lead_id),
    index('events_created_at_idx').on(table.created_at),
  ]
);

// ---------------------------------------------------------------------------
// user_consents (formal GDPR / UAE PDPL consent audit log)
// ---------------------------------------------------------------------------

export const userConsents = pgTable(
  'user_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id),
    lead_id: uuid('lead_id').references(() => leads.id),
    consent_type: text('consent_type').notNull(),
    consent_text: text('consent_text').notNull(),
    granted: boolean('granted').default(true).notNull(),
    ip_address: text('ip_address'),
    user_agent: text('user_agent'),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('user_consents_user_id_idx').on(table.user_id),
    index('user_consents_lead_id_idx').on(table.lead_id),
    index('user_consents_consent_type_idx').on(table.consent_type),
    index('user_consents_created_at_idx').on(table.created_at),
  ]
);

// ---------------------------------------------------------------------------
// saved_items: anything a signed-in user keeps from a tool (result, invoice, travel day). `data` is tool specific.
// ---------------------------------------------------------------------------

export const savedItems = pgTable(
  'saved_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id).notNull(),
    kind: text('kind').notNull(), // tool_result | invoice | invoice_client | travel_day | revenue_entry ...
    tool: text('tool'),
    title: text('title').notNull(),
    data: jsonb('data').notNull(),
    created_at: timestamp('created_at').defaultNow().notNull(),
    updated_at: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [index('saved_items_user_kind_idx').on(t.user_id, t.kind)],
);

// ---------------------------------------------------------------------------
// tasks: staff work with an owner and a due date. A repeated event with the same dedupe_key makes no second task.
// ---------------------------------------------------------------------------

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').default('general').notNull(), // general | booking | renewal_request | import_review | follow_up
    title: text('title').notNull(),
    notes: text('notes'),
    company_id: uuid('company_id').references(() => companies.id),
    lead_id: uuid('lead_id').references(() => leads.id),
    user_id: uuid('user_id').references(() => users.id), // the client it is about
    owner_id: uuid('owner_id').references(() => users.id), // the staff member who does it
    due_at: timestamp('due_at'),
    done_at: timestamp('done_at'),
    created_by: uuid('created_by').references(() => users.id),
    dedupe_key: text('dedupe_key').unique(),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('tasks_owner_idx').on(t.owner_id, t.due_at), index('tasks_company_idx').on(t.company_id)],
);

// ---------------------------------------------------------------------------
// Mobile app: sign-in sessions, native push tokens, and files waiting to be removed after account deletion.
// ---------------------------------------------------------------------------

// One row per signed-in app device. Only the hash of the current refresh token is stored (src/lib/app-auth.ts).
export const appSessions = pgTable(
  'app_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id).notNull(),
    token_hash: text('token_hash').notNull(),
    device_name: text('device_name').notNull(),
    platform: text('platform', { enum: ['android', 'ios', 'web'] }).notNull(),
    created_at: timestamp('created_at').defaultNow().notNull(),
    last_used_at: timestamp('last_used_at').defaultNow().notNull(),
    expires_at: timestamp('expires_at').notNull(),
    revoked_at: timestamp('revoked_at'),
    revoked_reason: text('revoked_reason'), // signed_out | removed_device | reuse_detected | account_unavailable
  },
  (t) => [index('app_sessions_user_idx').on(t.user_id)],
);

// FCM registration tokens. Browser Web Push subscriptions stay in push_subscriptions.
export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id).notNull(),
    platform: text('platform', { enum: ['android', 'ios'] }).notNull(),
    token: text('token').notNull().unique(),
    created_at: timestamp('created_at').defaultNow().notNull(),
    last_seen_at: timestamp('last_seen_at').defaultNow().notNull(),
  },
  (t) => [index('device_tokens_user_idx').on(t.user_id)],
);

// Storage keys still to delete. No user reference on purpose: it must survive the account it came from.
export const pendingFileDeletions = pgTable('pending_file_deletions', {
  r2_key: text('r2_key').primaryKey(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// client_notes: internal staff-only notes on a client record. Never read by any client-facing page or API.
// ---------------------------------------------------------------------------

export const clientNotes = pgTable(
  'client_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id).notNull(), // the client
    company_id: uuid('company_id').references(() => companies.id), // null = about the client as a whole
    author_id: uuid('author_id').references(() => users.id).notNull(),
    author_name: text('author_name'),
    body: text('body').notNull(),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('client_notes_user_idx').on(t.user_id, t.created_at)],
);

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  companies: many(companies),
  documents: many(documents),
  notifications: many(notifications),
  events: many(events),
  consents: many(userConsents),
}));

export const leadsRelations = relations(leads, ({ one, many }) => ({
  convertedUser: one(users, { fields: [leads.converted_user_id], references: [users.id] }),
  events: many(events),
  consents: many(userConsents),
}));

export const eventsRelations = relations(events, ({ one }) => ({
  user: one(users, { fields: [events.user_id], references: [users.id] }),
  lead: one(leads, { fields: [events.lead_id], references: [leads.id] }),
}));

export const userConsentsRelations = relations(userConsents, ({ one }) => ({
  user: one(users, { fields: [userConsents.user_id], references: [users.id] }),
  lead: one(leads, { fields: [userConsents.lead_id], references: [leads.id] }),
}));

export const companiesRelations = relations(companies, ({ one, many }) => ({
  user: one(users, { fields: [companies.user_id], references: [users.id] }),
  documents: many(documents),
  milestones: many(milestones),
  orders: many(orders),
  renewals: many(renewals),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  company: one(companies, { fields: [documents.company_id], references: [companies.id] }),
  user: one(users, { fields: [documents.user_id], references: [users.id] }),
  versions: many(documentVersions),
}));

export const milestonesRelations = relations(milestones, ({ one }) => ({
  company: one(companies, { fields: [milestones.company_id], references: [companies.id] }),
}));

export const ordersRelations = relations(orders, ({ one }) => ({
  company: one(companies, { fields: [orders.company_id], references: [companies.id] }),
  user: one(users, { fields: [orders.user_id], references: [users.id] }),
}));

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type User = typeof users.$inferSelect;
export type Company = typeof companies.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type Milestone = typeof milestones.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type JurisdictionPricing = typeof jurisdictionPricing.$inferSelect;
export type Renewal = typeof renewals.$inferSelect;
export type JurisdictionTaxRule = typeof jurisdictionTaxRules.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type PromoBanner = typeof promoBanners.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type OtpCode = typeof otpCodes.$inferSelect;
export type Referral = typeof referrals.$inferSelect;
export type DocumentVersion = typeof documentVersions.$inferSelect;
export type ShareableLink = typeof shareableLinks.$inferSelect;
export type DocumentAccessLog = typeof documentAccessLog.$inferSelect;
export type Event = typeof events.$inferSelect;
export type InsertEvent = typeof events.$inferInsert;
export type UserConsent = typeof userConsents.$inferSelect;
export type InsertUserConsent = typeof userConsents.$inferInsert;
export type Task = typeof tasks.$inferSelect;
