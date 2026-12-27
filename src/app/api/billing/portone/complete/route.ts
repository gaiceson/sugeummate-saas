import { billingRoute } from '@/lib/billing/route';
import { completePayment } from '@/lib/billing/service';
import { getDb } from '@/lib/db';

/** Looks the payment up at PortOne and applies the pass. Nothing the browser says about the payment is trusted. */
export function POST(req: Request): Promise<Response> {
  return billingRoute(req, async (ctx, body) => {
    await completePayment(getDb(), ctx, typeof body.paymentId === 'string' ? body.paymentId : '');
    return { ok: true };
  });
}
