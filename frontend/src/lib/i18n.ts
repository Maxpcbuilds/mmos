// Languages (Nov 2026): English, Tamil, Malayalam and Hindi.
//
// How it works:
// - The English text in the code IS the key: t("Create invoice"). Each language file (src/locales/ta.ts, ml.ts, hi.ts)
//   maps that English text to its translation. Anything missing falls back to English, so nothing ever shows blank.
// - Only the chosen language's file is downloaded (a separate chunk); English users download nothing extra.
// - Text in module-level constants is marked with msg("…") and translated where it is shown: t(item.label).
// - Placeholders use {name}: t("Step {step} of {total}", { step: 1, total: 2 }). tx() accepts JSX for placeholders.
// - `npm run i18n:check` lists every t()/tx()/msg() text missing from a language file, and unused entries.
//
// The choice is kept on this device (localStorage) and, once signed in, on the user's account (PUT /auth/language), so it
// follows them to every device. A choice made on the sign-in or sign-up page is saved to the account at sign-in.
import { Fragment, createContext, createElement, useContext, useMemo, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

export type Lang = "en" | "ta" | "ml" | "hi";
export type Dict = Record<string, string>;

/** `beta`: the wording hasn't been checked by a native speaker yet. Remove it once someone has. */
export const LANGUAGES: { code: Lang; name: string; english: string; beta: boolean }[] = [
  { code: "en", name: "English", english: "English", beta: false },
  { code: "ta", name: "தமிழ்", english: "Tamil", beta: true },
  { code: "ml", name: "മലയാളം", english: "Malayalam", beta: true },
  { code: "hi", name: "हिन्दी", english: "Hindi", beta: true },
];

const loaders: Record<Exclude<Lang, "en">, () => Promise<{ default: Dict }>> = {
  ta: () => import("@/locales/ta"),
  ml: () => import("@/locales/ml"),
  hi: () => import("@/locales/hi"),
};

const STORE_KEY = "mx.lang";
/** Set when someone picks a language while signed out, so it is saved to their account when they sign in. */
const PICKED_KEY = "mx.lang.picked";

export const isLang = (value: unknown): value is Lang => LANGUAGES.some((l) => l.code === value);

function readStorage(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch { /* private mode or blocked storage: the choice just isn't remembered on this device */ }
}

type State = { lang: Lang; dict: Dict };
let state: State = { lang: "en", dict: {} };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => state;

function publish(next: State): void {
  state = next;
  listeners.forEach((listener) => listener());
}

let loading: { lang: Lang; promise: Promise<void> } | null = null;

/** Switch the screens to `lang` (downloads its file the first time). Remembers it on this device. */
export function applyLanguage(lang: Lang): Promise<void> {
  writeStorage(STORE_KEY, lang === "en" ? null : lang);
  if (lang === state.lang) return Promise.resolve();
  if (lang === "en") { loading = null; publish({ lang, dict: {} }); return Promise.resolve(); }
  if (loading?.lang === lang) return loading.promise;
  const promise = loaders[lang]()
    .then((module) => { if (loading?.lang === lang) publish({ lang, dict: module.default }); })
    .finally(() => { if (loading?.lang === lang) loading = null; });
  loading = { lang, promise };
  return promise;
}

/** Called once before the first render, so a Tamil user never sees an English flash. */
export function initLanguage(): Promise<void> {
  const stored = readStorage(STORE_KEY);
  return isLang(stored) && stored !== "en" ? applyLanguage(stored).catch(() => undefined) : Promise.resolve();
}

export const currentLanguage = (): Lang => state.lang;
export const pickedBeforeSignIn = () => readStorage(PICKED_KEY) === "1";
export const markPicked = (picked: boolean) => writeStorage(PICKED_KEY, picked ? "1" : null);

function fill(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

function fillNodes(template: string, vars: Record<string, ReactNode>): ReactNode {
  const parts = template.split(/\{(\w+)\}/g);
  // split() with a capture group: even indexes are text, odd indexes are placeholder names.
  const children = parts.map((part, i) => (i % 2 === 0 ? part : part in vars ? vars[part] : `{${part}}`));
  return createElement(Fragment, null, ...children);
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;
export type TranslateNodes = (key: string, vars: Record<string, ReactNode>) => ReactNode;

function translators(dict: Dict): { t: Translate; tx: TranslateNodes } {
  return {
    t: (key, vars) => fill(dict[key] ?? key, vars),
    tx: (key, vars) => fillNodes(dict[key] ?? key, vars),
  };
}

/** Outside React (toasts, error messages): uses the language that is on screen right now. */
export const t: Translate = (key, vars) => fill(state.dict[key] ?? key, vars);

/** Marks text in a constant for translation; translate it where it's shown with t(value). */
export const msg = <T extends string>(text: T): T => text;

const EnglishOnlyContext = createContext(false);
const ENGLISH = { ...translators({}), lang: "en" as Lang };

/** For pages that stay English in every language (the landing page): shared components inside show English. */
export function EnglishOnly({ children }: { children: ReactNode }) {
  return createElement(EnglishOnlyContext.Provider, { value: true }, children);
}

/** In components: re-renders when the language changes. */
export function useT() {
  const englishOnly = useContext(EnglishOnlyContext);
  const current = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => (englishOnly ? ENGLISH : { ...translators(current.dict), lang: current.lang }), [current, englishOnly]);
}

export const useLang = (): Lang => useSyncExternalStore(subscribe, snapshot).lang;

/** "1 day" / "5 days", in the language on screen. */
export const daysText = (translate: Translate, n: number) => translate(n === 1 ? "{n} day" : "{n} days", { n });
