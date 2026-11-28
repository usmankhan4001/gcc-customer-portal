import { redirect } from 'next/navigation';
import { JURISDICTIONS } from '@/lib/jurisdictions';

/**
 * Old checkout links (including "Pay now" on the dashboard) land here. Ordering happens only in /start, where the
 * WhatsApp number is verified, the terms are accepted and the price comes from the catalog.
 */
export default async function CheckoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(JURISDICTIONS.some((j) => j.id === id) ? `/start/${id}` : '/services');
}
