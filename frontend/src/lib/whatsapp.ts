// Mirrors backend/models/whatsapp.py — keep in sync by hand.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useAutomationsKey } from "./automations";

export type TemplateStatus = "pending" | "approved" | "rejected" | "paused" | "disabled";
export interface WhatsAppOut {
  available: boolean; mode: "meta" | "simulated" | null; app_id: string | null; config_id: string | null; graph_version: string | null;
  entitled: boolean; required_plan: string; can_manage: boolean; connected: boolean; status: "connected" | "needs_reconnect" | null;
  display_phone: string | null; verified_name: string | null; keeps_app: boolean; template_status: TemplateStatus | null;
  template_reason: string | null; connected_at: string | null; error: string | null; allowance: number; used_this_month: number;
  customers_agreed: number; customers_total: number; reminders_on: boolean; message_preview: string;
}
export interface WhatsAppConnectIn { code: string; waba_id: string; phone_number_id: string; keeps_app: boolean; }

/** Lives under the automations key, so anything that refreshes automations refreshes this too. */
export function useWhatsAppKey() {
  return [...useAutomationsKey(), "whatsapp"] as const;
}

export function useWhatsApp(enabled = true) {
  const key = useWhatsAppKey();
  return useQuery({ queryKey: key, queryFn: () => apiGet<WhatsAppOut>("/whatsapp"), enabled: enabled && !!key[2] });
}

// ---------- Meta's Embedded Signup (runs in the owner's browser) ----------

interface FacebookLoginResponse { authResponse?: { code?: string } | null; status?: string; }
interface FacebookSdk {
  init(options: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(callback: (response: FacebookLoginResponse) => void, options: Record<string, unknown>): void;
}
declare global {
  interface Window { FB?: FacebookSdk; fbAsyncInit?: () => void; }
}

const SDK_URL = "https://connect.facebook.net/en_US/sdk.js";
const FACEBOOK_ORIGIN = /^https:\/\/([a-z0-9-]+\.)?facebook\.com$/;
let sdkLoading: Promise<FacebookSdk> | null = null;

/** Load Meta's SDK ahead of the click, so the sign-up window opens straight from the button press (no popup blocker). */
export function preloadMetaSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (sdkLoading) return sdkLoading;
  sdkLoading = new Promise<FacebookSdk>((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(window.FB!);
    };
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => {
      sdkLoading = null;
      reject(new Error("Couldn't load Meta's sign-up. Check your internet connection and try again."));
    };
    document.body.appendChild(script);
  });
  return sdkLoading;
}

export interface SignupResult { code: string; waba_id: string; phone_number_id: string; keeps_app: boolean; }

/**
 * Opens Meta's sign-up window. Resolves with the one-time code and the chosen account and number,
 * or null if the owner closes it. keepsApp: the owner keeps using the WhatsApp Business app on that number.
 */
export function runEmbeddedSignup(sdk: FacebookSdk, configId: string, keepsApp: boolean): Promise<SignupResult | null> {
  return new Promise((resolve, reject) => {
    let ids: { waba_id: string; phone_number_id: string } | null = null;
    let code: string | null = null;
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      fn();
    };
    const finish = () => { if (code && ids) settle(() => resolve({ code: code!, ...ids!, keeps_app: keepsApp })); };
    function onMessage(event: MessageEvent) {
      if (!FACEBOOK_ORIGIN.test(event.origin)) return;
      let data: { type?: string; event?: string; data?: Record<string, unknown> };
      try { data = typeof event.data === "string" ? JSON.parse(event.data) : event.data; } catch { return; }
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (data.event === "FINISH" || data.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") {
        const phone = String(data.data?.phone_number_id ?? "");
        const waba = String(data.data?.waba_id ?? "");
        if (!phone || !waba) return settle(() => reject(new Error("Meta didn't say which WhatsApp number you picked. Please try again.")));
        ids = { waba_id: waba, phone_number_id: phone };
        finish();
      } else if (data.event === "FINISH_ONLY_WABA") {
        settle(() => reject(new Error("Add a phone number in Meta's sign-up: reminders need a WhatsApp number to come from.")));
      } else if (data.event === "CANCEL") {
        settle(() => resolve(null));
      } else if (data.event === "ERROR") {
        settle(() => reject(new Error(String(data.data?.error_message ?? "Meta's sign-up stopped with an error. Please try again."))));
      }
    }
    window.addEventListener("message", onMessage);
    sdk.login((response) => {
      const value = response.authResponse?.code;
      if (!value) return settle(() => resolve(null));
      code = value;
      finish();
      window.setTimeout(() => settle(() => reject(new Error("Meta didn't say which WhatsApp number you picked. Please try again."))), 20_000);
    }, {
      config_id: configId, response_type: "code", override_default_response_type: true,
      extras: { setup: {}, featureType: keepsApp ? "whatsapp_business_app_onboarding" : "", sessionInfoVersion: "3" },
    });
  });
}
