/**
 * Zenith identity: the Shift Register symbol, the custom lettering and the sky.
 *
 * - `ZenithMark`, `Wordmark` — the mark, from the web's master geometry (`geometry.ts`).
 * - `SkyBackdrop` — the signature surface (ink → vermilion horizon → peach); moments of arrival only.
 * - `HorizonRule` — the 1px vermilion line under hero areas.
 * - `StarField` — a still star layer, for a starry ink surface that is not a `SkyBackdrop`.
 */
export { ZENITH_LETTER_PATHS, ZENITH_SYMBOL_PATHS } from "./geometry";
export { HorizonRule, type HorizonRuleProps } from "./horizon-rule";
export { SkyBackdrop, type SkyBackdropProps } from "./sky-backdrop";
export { StarField, type StarFieldProps } from "./star-field";
export { Wordmark, type WordmarkProps } from "./wordmark";
export { ZenithMark, type ZenithMarkProps } from "./zenith-mark";
