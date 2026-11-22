// The language switch (English, Tamil, Malayalam, Hindi) and the bits that keep the choice in step with the account.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Languages } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiPut } from "@/lib/api";
import { ME_KEY, useMe } from "@/lib/auth";
import type { MeOut } from "@/lib/auth";
import { LANGUAGES, applyLanguage, currentLanguage, isLang, markPicked, pickedBeforeSignIn, useT } from "@/lib/i18n";
import { useChangeLanguage } from "@/lib/language";
import { cn } from "@/lib/utils";

/** Inside the app: a choice made on the sign-in page is saved to the account; otherwise the account's saved
 *  language is used, so it follows the user to every device. */
export function LanguageSync() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const userId = me?.user.id;
  const saved = me?.user.language;
  useEffect(() => {
    if (!userId) return;
    if (pickedBeforeSignIn()) {
      markPicked(false);
      const lang = currentLanguage();
      if (lang === (saved ?? "en")) return;
      apiPut<MeOut>("/auth/language", { language: lang })
        .then((next) => queryClient.setQueryData(ME_KEY, next))
        .catch(() => markPicked(true)); // try again next time
      return;
    }
    if (isLang(saved) && saved !== currentLanguage()) void applyLanguage(saved).catch(() => undefined);
  }, [userId, saved, queryClient]);
  return null;
}

export function LanguageMenu({ className, align = "end" }: { className?: string; align?: "start" | "end" }) {
  const { t, lang } = useT();
  const change = useChangeLanguage();
  const current = LANGUAGES.find((l) => l.code === lang) ?? LANGUAGES[0];
  // The English word stays in the label so someone who can't read the current language can still find the switch.
  const label = lang === "en" ? "Language" : `${t("Language")} (Language)`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="language-menu-button"
        aria-label={`${label}: ${current.name}`}
        title={label}
        className={cn("inline-flex h-11 items-center gap-2 rounded-xl border border-neutral-200 px-3 text-sm font-semibold text-neutral-600 transition-colors duration-200 hover:border-brand-300 hover:text-neutral-900", className)}
      >
        <Languages className="size-4 shrink-0" />
        <span className="hidden sm:inline" data-testid="language-menu-current">{current.name}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-64 border-neutral-200 bg-sunken" data-testid="language-menu">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-xs text-neutral-600">{label}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={lang} onValueChange={(value) => { if (isLang(value)) void change(value); }}>
            {LANGUAGES.map((l) => (
              <DropdownMenuRadioItem key={l.code} value={l.code} lang={l.code} closeOnClick className="py-1.5" data-testid={`language-option-${l.code}`}>
                <span className="text-neutral-900">{l.name}</span>
                {l.code !== "en" && <span className="text-xs text-neutral-500" lang="en">{l.english}</span>}
                {l.beta && <span className="ml-auto rounded-full border border-amber-600/30 bg-amber-600/10 px-1.5 py-px text-xs font-medium text-amber-800" lang="en" data-testid={`language-beta-${l.code}`}>Beta</span>}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <p className="px-2 pb-1.5 pt-0.5 text-xs leading-snug text-neutral-500" data-testid="language-menu-note">
          {t("Beta: the wording is still being checked. Pages not yet translated stay in English. Amounts, dates and GST details look the same in every language.")}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
