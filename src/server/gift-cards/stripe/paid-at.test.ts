import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { checkoutConfirmationTime, findCheckoutConfirmationTime, resolveGiftCardPaidAtFromStripe } from "./paid-at";

const session = { id: "cs_paid", mode: "payment", status: "complete", payment_status: "paid", amount_total: 26500, created: 1700000000, livemode: true } as Stripe.Checkout.Session;
const event = (type: string, overrides: Partial<Stripe.Checkout.Session> = {}, created = 1700000600) => ({
  type, created, livemode: true, data: { object: { ...session, ...overrides } },
}) as Stripe.Event;

describe("resolveGiftCardPaidAtFromStripe", () => {
  it("dates a real paid purchase from the Stripe confirmation without fictional PaymentIntent fields", () => {
    const confirmation = event("checkout.session.completed");
    const date = checkoutConfirmationTime(confirmation, session.id);
    assert.equal(resolveGiftCardPaidAtFromStripe({ session, checkoutCompletedAt: date })?.getTime(), confirmation.created * 1000);
    assert.equal(resolveGiftCardPaidAtFromStripe({ session }), null);
  });

  it("does not date unpaid, expired or incomplete sessions", () => {
    for (const overrides of [{ payment_status: "unpaid" }, { status: "expired" }, { status: "open" }]) {
      assert.equal(checkoutConfirmationTime(event("checkout.session.completed", overrides as Partial<Stripe.Checkout.Session>), session.id), null);
      assert.equal(resolveGiftCardPaidAtFromStripe({ session: { ...session, ...overrides } as Stripe.Checkout.Session, checkoutCompletedAt: new Date() }), null);
    }
  });

  it("uses delayed success instead of the earlier unpaid completion", () => {
    const early = event("checkout.session.completed", { payment_status: "unpaid" });
    const later = event("checkout.session.async_payment_succeeded", {}, early.created + 86400);
    assert.equal(checkoutConfirmationTime(early, session.id), null);
    assert.equal(checkoutConfirmationTime(later, session.id)?.getTime(), later.created * 1000);
    assert.equal(checkoutConfirmationTime(event("checkout.session.async_payment_failed"), session.id), null);
    assert.equal(checkoutConfirmationTime(later, "cs_other"), null);
  });

  it("recovers confirmation beyond the first page and ignores other sessions/environments", async () => {
    const confirmation = event("checkout.session.async_payment_succeeded");
    const fakeStripe = { events: { list: () => ({ async *[Symbol.asyncIterator]() {
      for (let i = 0; i < 101; i++) yield event("checkout.session.completed", { id: `cs_other_${i}` });
      yield { ...confirmation, livemode: false };
      yield event("checkout.session.completed", { payment_status: "unpaid" });
      yield confirmation;
    } }) } } as unknown as Stripe;
    assert.equal((await findCheckoutConfirmationTime(fakeStripe, session))?.getTime(), confirmation.created * 1000);
  });

  it("does not invent a timestamp when recovery finds no confirmation", async () => {
    const fakeStripe = { events: { list: () => ({ async *[Symbol.asyncIterator]() {
      yield event("checkout.session.completed", { payment_status: "unpaid" });
    } }) } } as unknown as Stripe;
    assert.equal(await findCheckoutConfirmationTime(fakeStripe, session), null);
  });
  it("uses checkoutCompletedAt for paid + zero total without PaymentIntent", () => {
    const completed = new Date("2025-11-10T15:00:00.000Z");
    const paidAt = resolveGiftCardPaidAtFromStripe({
      session: {
        payment_status: "paid",
        status: "complete",
        amount_total: 0,
      } as Parameters<typeof resolveGiftCardPaidAtFromStripe>[0]["session"],
      checkoutCompletedAt: completed,
    });
    assert.equal(paidAt?.toISOString(), completed.toISOString());
  });

  it("uses checkoutCompletedAt for no_payment_required", () => {
    const completed = new Date("2025-11-10T15:00:00.000Z");
    const paidAt = resolveGiftCardPaidAtFromStripe({
      session: {
        payment_status: "no_payment_required",
        status: "complete",
      } as Parameters<typeof resolveGiftCardPaidAtFromStripe>[0]["session"],
      checkoutCompletedAt: completed,
    });
    assert.equal(paidAt?.toISOString(), completed.toISOString());
  });
});
