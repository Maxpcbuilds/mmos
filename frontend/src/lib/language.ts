// Changing the language from a screen, and marking the page with it. The menu itself is components/LanguageMenu.tsx.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiPut } from "./api";
import { ME_KEY, errorMessage } from "./auth";
import type { MeOut } from "./auth";
import { applyLanguage, currentLanguage, markPicked, t as translate, useT } from "./i18n";
import type { Lang } from "./i18n";

/** Switch language: on screen at once, then saved to the account (or, signed out, saved at the next sign-in). */
export function useChangeLanguage() {
  const queryClient = useQueryClient();
  return async (lang: Lang) => {
    const previous = currentLanguage();
    if (lang === previous) return;
    try {
      await applyLanguage(lang);
    } catch {
      toast.error(translate("Couldn't load that language. Check your connection and try again."));
      return;
    }
    const me = queryClient.getQueryData<MeOut | null>(ME_KEY);
    if (!me) { markPicked(true); return; }
    await queryClient.cancelQueries({ queryKey: ME_KEY }); // a refresh landing mid-save would switch the screen back
    queryClient.setQueryData<MeOut>(ME_KEY, { ...me, user: { ...me.user, language: lang } });
    try {
      queryClient.setQueryData(ME_KEY, await apiPut<MeOut>("/auth/language", { language: lang }));
    } catch (err) {
      queryClient.setQueryData(ME_KEY, me);
      await applyLanguage(previous).catch(() => undefined);
      toast.error(errorMessage(err, "Couldn't save your language. Please try again."));
    }
  };
}

/** Marks the page with the language on screen (screen readers, the browser's own spell-check and the Tamil/Malayalam/
 *  Hindi CSS in index.css). Only translated screens call this; every other page stays English. */
export function useDocumentLanguage() {
  const { lang } = useT();
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => { document.documentElement.lang = "en"; };
  }, [lang]);
}
