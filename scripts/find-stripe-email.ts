import { loadEnvLocal } from "./load-env-local";
loadEnvLocal();
import Stripe from "stripe";

async function main() {
  const needle = (process.argv[2] ?? "").trim().toLowerCase();
  if (!needle) throw new Error("email required");
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  const hits: unknown[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 20; page++) {
    const list = await stripe.checkout.sessions.list({
      limit: 100,
      starting_after: startingAfter,
    });
    for (const s of list.data) {
      const em = (
        s.customer_details?.email ??
        s.customer_email ??
        ""
      ).toLowerCase();
      if (em === needle) {
        hits.push({
          id: s.id,
          created: new Date(s.created * 1000).toISOString(),
          status: s.status,
          payment_status: s.payment_status,
          amount_total: s.amount_total,
          amount_subtotal: s.amount_subtotal,
          locale: s.locale,
        });
      }
    }
    if (!list.has_more) break;
    startingAfter = list.data[list.data.length - 1]?.id;
  }
  console.log(JSON.stringify(hits, null, 2));
}
main();