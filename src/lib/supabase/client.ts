"use client";
/**
 * Browser Supabase client — sessions persist in cookies for SSR parity.
 *
 * Cookie flags and lifetime come from ./cookies: `cookieOptions` carries the
 * flags the library honours (Secure, SameSite, Path), and the explicit
 * document.cookie methods impose the 7-day max-age the library would otherwise
 * overwrite with 400 days. Why these cookies cannot be httpOnly is written down
 * there too.
 */
import { createBrowserClient } from "@supabase/ssr";
import { browserCookieMethods, sessionCookieOptions } from "./cookies";
import { SUPABASE_PUBLIC_KEY, SUPABASE_URL } from "./env";

export function createClient() {
  return createBrowserClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
    cookieOptions: sessionCookieOptions(),
    cookies: browserCookieMethods(),
  });
}
