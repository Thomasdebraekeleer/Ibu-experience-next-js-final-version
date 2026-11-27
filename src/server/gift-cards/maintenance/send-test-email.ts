import { getOfferById } from "@/config/gift-cards/catalog";
import type { GiftCardLocale } from "@/config/gift-cards/types";
import { generateGiftCardCode } from "../code";
import { giftCardDocumentLocale } from "../document-locale";
import { buildGiftCardEmail } from "../email/templates";
import {
  getEmailMode,
  getReplyToAddress,
  sendGiftCardEmail,
} from "../email/transport";
import { generateGiftCardPdf } from "../pdf/generate";
import { computeGiftCardExpiresAt } from "../validity";

export type SendTestGiftCardEmailInput = {
  to: string;
  offerId: string;
  siteLocale?: GiftCardLocale;
  buyerFullName?: string | null;
  buyerFirstName?: string | null;
  /** Par défaut false — pas de filigrane SPÉCIMEN sur le PDF. */
  specimen?: boolean;
};

export type SendTestGiftCardEmailResult = {
  ok: boolean;
  mode: string;
  recipient: string;
  offerId: string;
  code: string;
  pdfFilename: string;
  idempotencyKey: string;
  providerMessageId?: string;
  simulated?: boolean;
  error?: string;
};

/** Envoi Resend hors achat (pas d’écriture en base). Usage : aperçu ou envoi manuel ciblé. */
export async function sendTestGiftCardEmail(
  input: SendTestGiftCardEmailInput
): Promise<SendTestGiftCardEmailResult> {
  const offer = getOfferById(input.offerId);
  if (!offer) {
    throw new Error(`Unknown offer: ${input.offerId}`);
  }

  const siteLocale = input.siteLocale ?? "fr";
  const documentLocale = giftCardDocumentLocale(siteLocale);
  const paidAt = new Date();
  const expiresAt = computeGiftCardExpiresAt(paidAt);
  const code = generateGiftCardCode();

  const pdf = await generateGiftCardPdf({
    code,
    offerId: offer.offerId,
    nominalAmountCents: offer.nominalAmountCents,
    currency: offer.currency,
    documentLocale,
    paidAt,
    expiresAt,
    specimen: input.specimen === true,
  });

  const email = buildGiftCardEmail({
    siteLocale,
    buyerFullName: input.buyerFullName ?? null,
    buyerFirstName: input.buyerFirstName ?? null,
    code,
    nominalAmountCents: offer.nominalAmountCents,
    currency: offer.currency,
    pdfFilename: pdf.filename,
    paidAt,
    expiresAt,
  });

  const idempotencyKey = `gift-card-test/${offer.offerId}/${Date.now()}`;

  const sendResult = await sendGiftCardEmail({
    to: input.to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    pdfFilename: pdf.filename,
    pdfBytes: pdf.bytes,
    idempotencyKey,
    replyTo: getReplyToAddress(),
  });

  if (!sendResult.ok) {
    return {
      ok: false,
      mode: getEmailMode(),
      recipient: input.to,
      offerId: offer.offerId,
      code,
      pdfFilename: pdf.filename,
      idempotencyKey,
      error: sendResult.message,
    };
  }

  return {
    ok: true,
    mode: getEmailMode(),
    recipient: input.to,
    offerId: offer.offerId,
    code,
    pdfFilename: pdf.filename,
    idempotencyKey,
    providerMessageId:
      !sendResult.simulated ? sendResult.providerMessageId : undefined,
    simulated: sendResult.simulated,
  };
}