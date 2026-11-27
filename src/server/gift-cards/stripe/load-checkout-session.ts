import type Stripe from "stripe";
import { getStripeClient } from "./client";
import { findCheckoutConfirmationTime } from "./paid-at";
import {
  fetchCheckoutSessionLineItems,
  parseCheckoutSession,
  type ParsedGiftCheckoutSession,
} from "./parse-session";

export async function loadGiftCheckoutSessionFromStripe(
  sessionId: string
): Promise<ParsedGiftCheckoutSession> {
  const stripe = getStripeClient();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: [
      "line_items.data.price.product",
      "payment_intent",
      "discounts.promotion_code",
      "discounts.coupon",
    ],
  });

  const lines = await fetchCheckoutSessionLineItems(
    stripe,
    session.id,
    session.line_items ?? undefined
  );

  const checkoutCompletedAt = await findCheckoutConfirmationTime(stripe, session);

  const parsed = parseCheckoutSession(session, lines, {
    checkoutCompletedAt,
  });

  return parsed;
}

export type StripeSessionDiagnosis = {
  parsed: ParsedGiftCheckoutSession;
  stripeStatus: string | null;
  stripePaymentStatus: string | null;
  stripeMode: Stripe.Checkout.Session.Mode | null;
  amountTotal: number | null;
  amountSubtotal: number | null;
};

export async function diagnoseStripeGiftSession(
  sessionId: string
): Promise<StripeSessionDiagnosis> {
  const stripe = getStripeClient();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: [
      "line_items.data.price.product",
      "payment_intent",
      "discounts.promotion_code",
      "discounts.coupon",
    ],
  });
  const lines = await fetchCheckoutSessionLineItems(
    stripe,
    session.id,
    session.line_items ?? undefined
  );
  const parsed = parseCheckoutSession(session, lines, {
    checkoutCompletedAt: await findCheckoutConfirmationTime(stripe, session),
  });
  return {
    parsed,
    stripeStatus: session.status ?? null,
    stripePaymentStatus: session.payment_status ?? null,
    stripeMode: session.mode,
    amountTotal: session.amount_total,
    amountSubtotal: session.amount_subtotal,
  };
}
