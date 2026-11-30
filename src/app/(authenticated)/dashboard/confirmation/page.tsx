import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { PageHeader } from '@/components/admin/PageHeader';
import { db } from '@/lib/db';
import { orders } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { formatMoney } from '@/lib/catalog/quote';
import { NEXT_STEPS, readSnapshot, timelineSentence } from '@/lib/orders/confirmation';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where Stripe sends the client back. Only the stored payment status counts: the redirect itself proves nothing. */
export default async function ConfirmationPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const id = (await searchParams).order ?? '';
  const session = await getServerSession();
  if (!session) redirect(`/auth?redirect=${encodeURIComponent(`/dashboard/confirmation?order=${id}`)}`);
  if (!UUID.test(id)) notFound();
  const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!order || order.user_id !== session.userId) notFound();

  const paid = order.payment_status === 'paid';
  const title = paid ? 'Payment received' : order.payment_status === 'unpaid' || order.payment_status === 'processing' ? 'Confirming your payment' : 'Payment not completed';

  return (
    <div className="wrap admin-page">
      <PageHeader title={title} />
      <section className="card" role="status">
        {paid && order.order_type === 'renewal' ? (
          <>
            <p style={{ marginTop: 0 }}>Thank you. We have received your renewal payment of {formatMoney(order.amount_total, order.currency)}. We will update you on the renewal.</p>
            <p><a href={`/api/orders/${order.id}/invoice`}>Download your invoice (PDF)</a></p>
          </>
        ) : paid ? (
          <>
            <p style={{ marginTop: 0 }}>Thank you. We have received your payment of {formatMoney(order.amount_total, order.currency)}.</p>
            <h2 style={{ fontSize: 18 }}>What happens next</h2>
            <ol style={{ paddingLeft: 20, display: 'grid', gap: 8 }}>
              {NEXT_STEPS.map((step) => <li key={step}>{step}</li>)}
            </ol>
            <p>{timelineSentence(readSnapshot(order.line_items).timeline)}</p>
            <p><a href={`/api/orders/${order.id}/invoice`}>Download your invoice (PDF)</a></p>
          </>
        ) : title === 'Confirming your payment' ? (
          <>
            <p style={{ marginTop: 0 }}>We have not had confirmation from the payment provider yet. This usually takes under a minute. We will email you when it arrives.</p>
            <p><a href={`/dashboard/confirmation?order=${order.id}`}>Check again</a></p>
          </>
        ) : (
          <p style={{ marginTop: 0 }}>This payment did not go through. Your dashboard shows the order and its payment status.</p>
        )}
        <Link href="/dashboard" className="btn btn-primary">Go to your dashboard</Link>
      </section>
    </div>
  );
}
