// Lime Night (index.css, html.dark) is the whole site's look: near-black screens with one lime accent.
// A few pages stay light because they are a shop's own paper: the bill it prints or sends, printed reports, and the
// payment page its customer opens (a UPI QR code scans best on white).
import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";

const NIGHT = "#050705";
const DAY = "#F2F6F6";
const LIGHT_PAGES = [/^\/app\/bills\//, /^\/reports\/print\//, /^\/pay\//];

export function isLimeNightPath(pathname: string): boolean {
  return !LIGHT_PAGES.some((page) => page.test(pathname));
}

/** Sets the look for a path. index.html starts dark, and main.tsx calls this before the first paint, so a light page
 *  switches before anything shows. */
export function applyThemeFor(pathname: string): void {
  const night = isLimeNightPath(pathname);
  document.documentElement.classList.toggle("dark", night);
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", night ? NIGHT : DAY);
}

/** Keeps the look in step with the page while people move around the site (before it paints, hence a layout effect). */
export function useThemeByRoute(): void {
  const { pathname } = useLocation();
  useLayoutEffect(() => applyThemeFor(pathname), [pathname]);
}
