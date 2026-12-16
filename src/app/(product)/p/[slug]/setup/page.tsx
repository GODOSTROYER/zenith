import type { Metadata } from "next";
import { FirstService } from "./first-service";

export const metadata: Metadata = { title: "Add your first service" };

/** 04 First service. */
export default function Page() {
  return <FirstService />;
}
