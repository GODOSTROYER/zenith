import { createContext } from "react";

/**
 * How a `RowGroup` talks to the rows inside it. A `Row` knows where its own text
 * starts, so it draws the hairline above itself (aligned with that text) and
 * claims it; anything that does not claim gets the group's default inset rule.
 */
export interface RowGroupItem {
  /** true for every item except the first */
  separator: boolean;
  /** called from a layout effect; returns the release function */
  claim: () => () => void;
}

export const RowGroupItemContext = createContext<RowGroupItem | null>(null);

/** Standing label + invalid state a `Field` hands to the `Input` inside it. */
export const FieldContext = createContext<{ label: string; invalid: boolean } | null>(null);
