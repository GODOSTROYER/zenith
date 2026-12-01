// Finds @playwright/test from the film folder upward, or from PLAYWRIGHT_FROM.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function loadChromium(root) {
  for (const base of [process.env.PLAYWRIGHT_FROM, root].filter(Boolean))
    try {
      const entry = createRequire(join(base, 'x.js')).resolve('@playwright/test');
      const mod = await import(pathToFileURL(entry).href);
      return mod.chromium ?? mod.default.chromium;
    } catch {
      // Try the next place.
    }
  throw new Error(
    'Install Playwright (npm i -D @playwright/test && npx playwright install chromium) or set PLAYWRIGHT_FROM to a project that has it.',
  );
}
