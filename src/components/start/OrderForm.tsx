'use client';

import { useState } from 'react';
import { formatMoney } from '@/lib/catalog/quote';
import { toE164 } from '@/lib/catalog/order';
import PhoneInputWithCountry from '@/components/ui/PhoneInputWithCountry';
import CountrySelect from '@/components/ui/CountrySelect';

interface Props {
  quoteId: string;
  jurisdiction: string;
  termsUrl: string;
  engagementUrl: string;
  currency: string;
  total: { cents: number; label: string };
  lines: { key: string; label: string; amount: string }[];
  client: { legalName: string; email: string; emailLocked: boolean; phone: string; phoneVerified: boolean; country: string };
}

async function send(url: string, method: 'POST' | 'PUT', body: unknown) {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: res.ok, data: await res.json().catch(() => null) };
  } catch {
    return { ok: false, data: null };
  }
}

const muted = { margin: 0, color: 'var(--text-secondary)' };
const alert = { color: 'var(--danger, #b91c1c)', margin: 0 };

export function OrderForm({ quoteId, jurisdiction, termsUrl, engagementUrl, currency, total, lines, client }: Props) {
  const [legalName, setLegalName] = useState(client.legalName);
  const [email, setEmail] = useState(client.email);
  const [phone, setPhone] = useState(client.phone);
  const [verifiedPhone, setVerifiedPhone] = useState(client.phoneVerified ? client.phone : null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [country, setCountry] = useState(client.country);
  const [activity, setActivity] = useState('');
  const [restricted, setRestricted] = useState<'yes' | 'no' | ''>('');
  const [terms, setTerms] = useState(false);
  const [expected, setExpected] = useState(total);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  const number = toE164(phone);
  const verified = !!number && number === verifiedPhone;
  const codeSent = !!number && number === sentTo && !verified;

  async function sendCode() {
    if (!number) return setPhoneError('Enter your WhatsApp number with its country code.');
    setPhoneBusy(true);
    setPhoneError(null);
    const { ok, data } = await send('/api/orders/phone', 'POST', { phone: number });
    setPhoneBusy(false);
    if (!ok) return setPhoneError(data?.error ?? 'We could not send the code. Please try again.');
    setSentTo(number);
    setCode('');
  }

  async function verify() {
    if (code.length !== 6) return setPhoneError('Enter the 6-digit code.');
    setPhoneBusy(true);
    setPhoneError(null);
    const { ok, data } = await send('/api/orders/phone', 'PUT', { phone: number, code });
    setPhoneBusy(false);
    if (!ok) return setPhoneError(data?.error ?? 'We could not check the code. Please try again.');
    setVerifiedPhone(number);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, data } = await send('/api/orders', 'POST', {
      quoteId,
      expectedTotalCents: expected.cents,
      legalName,
      email,
      whatsappNumber: number,
      countryOfResidence: country,
      businessActivity: activity,
      inRestrictedIndustry: restricted === 'yes',
      acceptedTerms: terms,
    });
    if (ok && data?.url) return window.location.assign(data.url);
    setBusy(false);
    if (data?.restricted) setBlocked(true);
    if (data?.needsPhoneVerification) setVerifiedPhone(null);
    if (data?.changed) setExpected({ cents: data.totalCents, label: formatMoney(data.totalCents, currency) });
    setError(data?.error ?? 'Something went wrong. Please try again.');
  }

  if (blocked) {
    return (
      <div className="card" role="status" style={{ padding: 24 }}>
        <p style={{ margin: 0 }}>{error}</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 20 }}>
      <label className="field">
        <span>Full legal name, as on your passport</span>
        <input value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={120} autoComplete="name" required />
      </label>

      <label className="field">
        <span>Email</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} autoComplete="email" readOnly={client.emailLocked} required />
      </label>

      <div style={{ display: 'grid', gap: 8 }}>
        <label htmlFor="order-whatsapp" style={{ fontWeight: 700 }}>WhatsApp number</label>
        <PhoneInputWithCountry id="order-whatsapp" value={phone} onChange={setPhone} disabled={phoneBusy} />
        {verified ? (
          <p role="status" style={muted}>Number verified.</p>
        ) : (
          <>
            <p style={muted}>We send a one-time code to this number on WhatsApp. It must be verified before you can pay.</p>
            <div>
              <button type="button" className="btn btn-outline" onClick={sendCode} disabled={phoneBusy || !number}>
                {codeSent ? 'Send a new code' : 'Send code'}
              </button>
            </div>
          </>
        )}
        {codeSent && (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="field" style={{ margin: 0 }}>
              <span>6-digit code</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  verify();
                }}
                inputMode="numeric"
                autoComplete="one-time-code"
              />
            </label>
            <button type="button" className="btn btn-outline" onClick={verify} disabled={phoneBusy || code.length !== 6}>Verify</button>
          </div>
        )}
        {phoneError && !verified && <p role="alert" style={alert}>{phoneError}</p>}
      </div>

      <div style={{ display: 'grid', gap: 8 }}>
        <label htmlFor="order-country" style={{ fontWeight: 700 }}>Country of residence</label>
        <CountrySelect id="order-country" value={country} onChange={setCountry} required />
      </div>

      <label className="field">
        <span>What will the company do?</span>
        <textarea value={activity} onChange={(e) => setActivity(e.target.value)} rows={3} minLength={10} maxLength={500} required />
      </label>

      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontWeight: 700, marginBottom: 8 }}>Restricted industries</legend>
        <p style={{ ...muted, marginBottom: 8 }}>
          Will the company be involved in gambling, adult entertainment, fraud or money laundering, sanctions evasion, weapons or illegal goods, drug manufacture or trafficking, cryptocurrency exchange, money services, or another regulated or sanctioned activity?
        </p>
        <label style={{ marginRight: 16 }}><input type="radio" name="restricted" checked={restricted === 'no'} onChange={() => setRestricted('no')} required /> No</label>
        <label><input type="radio" name="restricted" checked={restricted === 'yes'} onChange={() => setRestricted('yes')} /> Yes or not sure</label>
      </fieldset>

      <section className="card" style={{ padding: 16 }} aria-label="Order summary">
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 8px' }}>
          {lines.map((l) => (
            <li key={l.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><span>{l.label}</span><span>{l.amount}</span></li>
          ))}
        </ul>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}><span>Total</span><span>{expected.label}</span></div>
      </section>

      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required style={{ marginTop: 4 }} />
        <span>
          I accept the <a href={termsUrl} target="_blank" rel="noreferrer">terms</a> and the <a href={engagementUrl} target="_blank" rel="noreferrer">engagement agreement</a>. I understand the bank or registry decides on its own applications.
        </span>
      </label>

      {error && <p role="alert" style={alert}>{error}</p>}
      {!verified && <p style={muted}>Verify your WhatsApp number to continue to payment.</p>}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <a className="btn btn-outline" href={`/start/${jurisdiction}`}>Change my order</a>
        <button type="submit" className="btn btn-primary" disabled={busy || !verified || !restricted || !terms}>{busy ? 'Opening payment…' : `Pay ${expected.label} by card`}</button>
      </div>
    </form>
  );
}
