// Lime Night, the signed-in app's look (index.css, html.dark): near-black screens with one lime accent.
// The public pages (landing, sign-in, payment pages, printouts) keep the light Lagoon look for now, so the switch is
// on while a signed-in screen is open and off again when you leave one.
import { useLayoutEffect } from "react";

const NIGHT = "#050705";

/** Paths drawn inside AppShell or AdminShell. The bill and the admin sign-in sit outside them and stay light. */
export function isLimeNightPath(pathname: string): boolean {
  if (pathname === "/app" || pathname.startsWith("/app/")) return !pathname.startsWith("/app/bills/");
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return pathname !== "/admin/login";
  return false;
}

function themeColor(): HTMLMetaElement | null {
  return document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
}

/** Called once at start-up (main.tsx), before the first paint, so a signed-in page never flashes light while its
 *  code loads. The shell's hook below takes over from there. */
export function applyLimeNightEarly(pathname: string): void {
  if (!isLimeNightPath(pathname)) return;
  document.documentElement.classList.add("dark");
  themeColor()?.setAttribute("content", NIGHT);
}

/** Lime Night for as long as the calling shell is on screen (before it paints, hence a layout effect). */
export function useLimeNight(): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const meta = themeColor();
    const light = meta?.getAttribute("content") === NIGHT ? "#F2F6F6" : meta?.getAttribute("content") ?? "#F2F6F6";
    root.classList.add("dark");
    meta?.setAttribute("content", NIGHT);
    return () => {
      root.classList.remove("dark");
      meta?.setAttribute("content", light);
    };
  }, []);
}
