import { FulfilmentType } from '@prisma/client';

export interface CheckoutLineInput {
  listingId: string;
  quantity: number;
}

/** CONTRACT §C checkout request, already validated. */
export interface CheckoutInput {
  siteRef: string;
  lines: CheckoutLineInput[];
  fulfilmentType: FulfilmentType;
  termsAccepted: boolean;
  saveCard: boolean;
  expectedTotalMinor: number;
}

/** CONTRACT §C checkout response 201. */
export interface CheckoutResult {
  orderId: string;
  reference: string;
  totalMinor: number;
  currency: string;
  savingMinor: number;
  reservationExpiresAt: string;
  payment: {
    provider: string;
    clientSecret: string;
    customerId: string;
    ephemeralKeySecret: string;
    merchantCountry: string;
  };
}
