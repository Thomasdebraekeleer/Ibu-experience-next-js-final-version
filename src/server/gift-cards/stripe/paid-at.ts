import type Stripe from "stripe";

/** Immutable Stripe confirmation time, never the delivery or retry time. */
export function checkoutConfirmationTime(event: Stripe.Event, sessionId: string): Date | null {
  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)) return null;
  const session = event.data.object as Stripe.Checkout.Session;
  if (session.id !== sessionId || session.mode !== "payment" || session.status !== "complete") return null;
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return null;
  if (event.type === "checkout.session.async_payment_succeeded" && session.payment_status !== "paid") return null;
  return Number.isFinite(event.created) && event.created > 0 ? new Date(event.created * 1000) : null;
}

/** Stripe retains events for 30 days; without confirmation evidence return null. */
export async function findCheckoutConfirmationTime(stripe: Stripe, session: Stripe.Checkout.Session): Promise<Date | null> {
  for await (const event of stripe.events.list({
    types: ["checkout.session.completed", "checkout.session.async_payment_succeeded"],
    created: { gte: session.created },
    limit: 100,
  })) {
    if (event.livemode !== session.livemode) continue;
    const confirmedAt = checkoutConfirmationTime(event, session.id);
    if (confirmedAt) return confirmedAt;
  }
  return null;
}

export function resolveGiftCardPaidAtFromStripe(input: {
  session: Stripe.Checkout.Session;
  /** Verified confirmation event time: completed paid/free, or async success. */
  checkoutCompletedAt?: Date | null;
}): Date | null {
  if (input.session.status !== "complete") return null;
  if (input.session.payment_status !== "paid" && input.session.payment_status !== "no_payment_required") return null;
  const date = input.checkoutCompletedAt;
  return date && Number.isFinite(date.getTime()) ? date : null;
}
