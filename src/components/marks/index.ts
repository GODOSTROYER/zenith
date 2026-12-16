/**
 * Marks: brand and service logos, providers, Zenith, Gimbal and the starter
 * illustration. Presentational, no client hooks; tokens for everything the
 * product owns, the brands' own colours for their assets (`/public/marks`,
 * `/public/cloud-logos`). Pick a kind with the selectors in `@/lib/view`.
 */
export { ServiceMark, SERVICE_MARK_KINDS, SERVICE_MARK_NAME, type ServiceMarkKind, type ServiceMarkProps } from "./service-mark";
export {
  ProviderMark,
  PROVIDER_MARK_KINDS,
  PROVIDER_MARK_NAME,
  providerMarkFor,
  type ProviderMarkKind,
  type ProviderMarkProps,
} from "./provider-mark";
export { ZenithMark, type ZenithMarkProps } from "./zenith-mark";
export { GimbalMark, type GimbalMarkProps } from "./gimbal-mark";
export { StarterStackIllustration, type StarterStackIllustrationProps } from "./starter-stack";
