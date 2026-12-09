import type { ReactNode } from "react";

import type { Rect } from "./layout";

/**
 * What the viewport is showing: the map at 1:1 from the top, the whole map
 * scaled to fit, or wherever the reader has pinched and dragged it to.
 */
export type MapView = "actual" | "fit" | "free";

export interface MapViewportProps {
  /** natural (unscaled) size of the canvas */
  contentWidth: number;
  contentHeight: number;
  /** measured size of the viewport */
  width: number;
  height: number;
  view: MapView;
  /** the scale at which the whole canvas fits the viewport */
  fitScale: number;
  /** the reader moved or zoomed the canvas by hand */
  onFree: () => void;
  /** keep this part of the canvas in sight above `obstructed` */
  focus?: Rect | null;
  /** height at the bottom of the viewport covered by the inspector sheet */
  obstructed?: number;
  refreshing?: boolean;
  onRefresh?: () => void;
  children: ReactNode;
}
