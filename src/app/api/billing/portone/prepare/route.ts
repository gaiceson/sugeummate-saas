import { billingRoute } from '@/lib/billing/route';
import { preparePayment } from '@/lib/billing/service';
import { getDb } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { isTier } from '@/lib/plans';

/** Registers an order and returns what the PortOne SDK needs. Price and order number come from the server. */
export function POST(req: Request): Promise<Response> {
  return billingRoute(req, (ctx, body) => {
    if (!isTier(body.tier)) throw new AppError('invalid_input');
    return preparePayment(getDb(), ctx, body.tier);
  });
}
