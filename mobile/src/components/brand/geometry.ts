/**
 * Master geometry from the web's `src/components/shell/brand-geometry.ts`:
 * the Shift Register symbol (two offset solids and a diagonal seam, on a
 * 32 × 32 grid) and the custom lowercase lettering (256 × 66). Never redraw it.
 */
export const ZENITH_SYMBOL_PATHS = ["M3 4H29L21 12H3Z", "M20 14H29L15 28H3L11 20H14Z"] as const;
export const ZENITH_LETTER_PATHS = [
  "M2 20H42V27L14 52H42V60H2V53L30 28H2Z",
  "M51 40C51 27 59 19 71 19C85 19 91 29 91 43H60C61 50 65 54 72 54C78 54 82 51 85 48L91 53C86 59 80 62 71 62C59 62 51 54 51 40ZM60 36H82C81 29 77 26 71 26C65 26 61 30 60 36Z",
  "M102 20H110V26C114 21 118 19 125 19C136 19 142 26 142 37V60H133V38C133 30 130 27 124 27C116 27 111 32 111 40V60H102Z",
  "M154 20H163V60H154ZM154 5H165L163 13H154Z",
  "M179 9H188V20H202V28H188V46C188 52 190 54 194 54H202V60C200 61 196 62 193 62C183 62 179 57 179 47V28H172V20H179Z",
  "M213 4H222V26C226 21 230 19 237 19C248 19 254 26 254 37V60H245V38C245 30 242 27 236 27C228 27 222 32 222 40V60H213Z",
] as const;

/** The symbol's grid. */
export const ZENITH_SYMBOL_BOX = 32;
/** The lettering's box, and its width as a multiple of its height on screen. */
export const ZENITH_LETTER_BOX = { width: 256, height: 66 } as const;
export const ZENITH_LETTER_ASPECT = 3.65;
