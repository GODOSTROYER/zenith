/**
 * Gimbal's material palette — the character's own body, separate from the
 * semantic status colours (those come from theme tokens and carry the state).
 *
 * Values mirror the web product's `--gimbal-*` custom properties in
 * `src/app/globals.css`, plus the ring tone of the web SVG fallback. They are
 * the one place this package holds colours of its own: the character is a
 * fixed-material object, like the sky, and the shared tokens have no slot for it.
 */
export interface GimbalPalette {
  /** the socket the core sits in */
  body: string;
  /** ring shading, far edge → near edge */
  ringDeep: string;
  ring: string;
  ringLight: string;
  /** the warm core, highlight → rim */
  coreLight: string;
  core: string;
  coreDeep: string;
  /** the aperture that blinks */
  aperture: string;
}

const dark: GimbalPalette = {
  body: "#111621",
  ringDeep: "#444b70",
  ring: "#8999b2",
  ringLight: "#c4c9dc",
  coreLight: "#f0c181",
  core: "#c48c4f",
  coreDeep: "#6e4727",
  aperture: "#5f3c21",
};

/** On porcelain a highlight cannot be lighter than the page, so the ring shades from olive-grey down. */
const light: GimbalPalette = {
  body: "#2d3342",
  ringDeep: "#555d88",
  ring: "#6d7588",
  ringLight: "#919487",
  coreLight: "#f5cc8e",
  core: "#b67634",
  coreDeep: "#76481d",
  aperture: "#4a2b12",
};

export function gimbalPalette(isDark: boolean): GimbalPalette {
  return isDark ? dark : light;
}
