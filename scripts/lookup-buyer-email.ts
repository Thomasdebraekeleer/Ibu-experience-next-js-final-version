import { loadEnvLocal } from "./load-env-local";
loadEnvLocal();
import { eq } from "drizzle-orm";
import { getDb, closeAppDb } from "../src/server/db/app-db";
import { stripePurchases, giftCards } from "../src/server/db/schema";

async function main() {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!email) throw new Error("usage: tsx scripts/lookup-buyer-email.ts email");
  const db = getDb();
  const rows = await db
    .select()
    .from(stripePurchases)
    .where(eq(stripePurchases.buyerEmail, email));
  const cards = await db.select().from(giftCards);
  const byPurchase = new Map(cards.map((c) => [c.purchaseId, c]));
  console.log(
    JSON.stringify(
      rows.map((p) => ({
        session: p.stripeCheckoutSessionId,
        offer: p.offerId,
        status: p.purchaseStatus,
        payment: p.paymentStatus,
        nominal: p.nominalAmountCents,
        paid: p.paidAmountCents,
        locale: p.locale,
        card: byPurchase.get(p.id)
          ? {
              code: byPurchase.get(p.id)!.code,
              filename: byPurchase.get(p.id)!.pdfFilename,
            }
          : null,
      })),
      null,
      2
    )
  );
  await closeAppDb();
}
main();