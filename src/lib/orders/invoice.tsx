/** The PDF invoice for a paid order. It prints only what the order recorded and what the owner configured. */
import React from 'react';
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { formatMoney } from '@/lib/catalog/quote';
import { readSnapshot } from './confirmation';

export const ISSUER_PLACEHOLDER = '[PLACEHOLDER: legal entity name and address not yet supplied]';

export interface InvoiceData {
  number: string;
  paidOn: string;
  issuer: string[];
  billTo: string[];
  lines: { description: string; quantity: number; unit: string; total: string }[];
  total: string;
  paymentReference: string | null;
}

interface InvoiceOrder {
  id: string;
  amount_total: number;
  currency: string;
  paid_at: Date | null;
  created_at: Date;
  line_items: unknown;
  stripe_payment_intent_id: string | null;
}

interface InvoiceClient {
  full_name: string | null;
  email: string | null;
  country_of_residence: string | null;
}

// shortcut: derived from the payment date and order id, so it is unique and stable but not a gapless sequence.
// Switch to a database sequence if the accountant requires consecutive numbering.
export const invoiceNumber = (order: { id: string; paid_at: Date | null; created_at: Date }) =>
  `INV-${(order.paid_at ?? order.created_at).toISOString().slice(0, 10).replace(/-/g, '')}-${order.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

/** Legal name, address and tax number come from the environment only. INVOICE_ISSUER_ADDRESS uses "|" between lines. */
function issuerLines(): string[] {
  const name = process.env.INVOICE_ISSUER_NAME?.trim();
  const address = process.env.INVOICE_ISSUER_ADDRESS?.trim();
  const taxId = process.env.INVOICE_ISSUER_TAX_ID?.trim();
  const lines = name && address ? [name, ...address.split('|').map((l) => l.trim())] : ['GCC Startup', ISSUER_PLACEHOLDER];
  return taxId ? [...lines, `Tax number: ${taxId}`] : lines;
}

export function buildInvoice(order: InvoiceOrder, client: InvoiceClient): InvoiceData {
  const { lines, details } = readSnapshot(order.line_items);
  const money = (cents: number) => formatMoney(cents, order.currency);
  // The total is what was charged. Itemise only when the recorded lines add up to it.
  const itemised = lines?.length && lines.reduce((sum, l) => sum + l.totalCents, 0) === order.amount_total ? lines : null;

  return {
    number: invoiceNumber(order),
    paidOn: (order.paid_at ?? order.created_at).toISOString().slice(0, 10),
    issuer: issuerLines(),
    billTo: [details?.legalName ?? client.full_name, client.email, details?.countryOfResidence ?? client.country_of_residence].filter(
      (v): v is string => !!v,
    ),
    lines: itemised
      ? itemised.map((l) => ({
          description: l.option ? `${l.name} (${l.option})` : l.name,
          quantity: l.quantity,
          unit: money(l.unitCents),
          total: money(l.totalCents),
        }))
      : [{ description: 'Order', quantity: 1, unit: money(order.amount_total), total: money(order.amount_total) }],
    total: money(order.amount_total),
    paymentReference: order.stripe_payment_intent_id,
  };
}

// shortcut: built-in Helvetica covers Latin text only; register a Unicode font if names in other scripts must print.
const s = StyleSheet.create({
  page: { padding: 40, fontSize: 10, fontFamily: 'Helvetica', color: '#0F172A' },
  title: { fontSize: 22, fontWeight: 700, color: '#0A142F', marginBottom: 4 },
  block: { marginTop: 18 },
  heading: { color: '#64748B', marginBottom: 4 },
  row: { flexDirection: 'row', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  head: { color: '#64748B' },
  what: { flex: 1, paddingRight: 8 },
  qty: { width: 40, textAlign: 'right' },
  money: { width: 90, textAlign: 'right' },
  total: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 12, fontSize: 13, fontWeight: 700 },
});

function InvoiceDocument({ data }: { data: InvoiceData }) {
  return (
    <Document title={`Invoice ${data.number}`}>
      <Page size="A4" style={s.page}>
        <Text style={s.title}>Invoice</Text>
        <Text>{data.number}</Text>
        <Text>Paid on {data.paidOn}</Text>
        <View style={s.block}>
          <Text style={s.heading}>From</Text>
          {data.issuer.map((line, i) => <Text key={i}>{line}</Text>)}
        </View>
        <View style={s.block}>
          <Text style={s.heading}>Billed to</Text>
          {data.billTo.map((line, i) => <Text key={i}>{line}</Text>)}
        </View>
        <View style={s.block}>
          <View style={[s.row, s.head]}>
            <Text style={s.what}>Description</Text>
            <Text style={s.qty}>Qty</Text>
            <Text style={s.money}>Unit price</Text>
            <Text style={s.money}>Amount</Text>
          </View>
          {data.lines.map((l, i) => (
            <View key={i} style={s.row}>
              <Text style={s.what}>{l.description}</Text>
              <Text style={s.qty}>{l.quantity}</Text>
              <Text style={s.money}>{l.unit}</Text>
              <Text style={s.money}>{l.total}</Text>
            </View>
          ))}
          <View style={s.total}>
            <Text>Total paid</Text>
            <Text>{data.total}</Text>
          </View>
        </View>
        {data.paymentReference && <Text style={s.block}>Card payment reference: {data.paymentReference}</Text>}
      </Page>
    </Document>
  );
}

export const renderInvoicePdf = (data: InvoiceData): Promise<Buffer> => renderToBuffer(<InvoiceDocument data={data} />);
