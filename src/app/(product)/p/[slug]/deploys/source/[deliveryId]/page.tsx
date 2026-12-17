import type { Metadata } from "next";
import { DeliveryView } from "./delivery-view";

export const metadata: Metadata = { title: "Delivery details" };

/** 45 Source activity, state 2 — one GitHub delivery. */
export default function Page() {
  return <DeliveryView />;
}
