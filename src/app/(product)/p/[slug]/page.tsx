import type { Metadata } from "next";
import { CanvasScreen } from "./canvas-screen";

export const metadata: Metadata = { title: "Canvas" };

/**
 * The project canvas (05): the service graph, its floating tools and the
 * right-hand panels addressed by `?panel=` (PLAN §4.4). Everything it shows
 * comes from the API through the project provider, so the canvas can never
 * disagree with the rest of the product.
 */
export default function CanvasPage() {
  return <CanvasScreen />;
}
