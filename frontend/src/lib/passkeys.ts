// Passkeys in the browser (backend/lib/passkeys.py). The server sends the WebAuthn options as JSON, with binary
// fields in base64url; these helpers turn them into what navigator.credentials expects, and the browser's answer
// back into JSON. Written by hand (about 60 lines) instead of adding a package to every sign-in page.
import { ApiError, apiGet, apiPost } from "./api";
import { errorMessage } from "./auth";
import type { MeOut } from "./auth";
import { t } from "./i18n";

/** A passkey in Settings → Security. Mirrors backend/models/auth.py PasskeyOut. */
export interface PasskeyOut {
  id: string;
  name: string; // the provider (Google Password Manager, Windows Hello…) or the browser it was added from
  device: string;
  synced: boolean; // kept in the person's Google, Apple or password-manager account: their other devices have it too
  created_at: string;
  last_used_at: string | null;
}
export const PASSKEYS_KEY = ["auth", "passkeys"] as const;

interface DescriptorJSON { id: string; type: "public-key"; transports?: AuthenticatorTransport[] }
interface CreationJSON {
  rp: PublicKeyCredentialRpEntity;
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: PublicKeyCredentialParameters[];
  timeout?: number;
  excludeCredentials?: DescriptorJSON[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
}
interface RequestJSON { challenge: string; timeout?: number; rpId?: string; allowCredentials?: DescriptorJSON[]; userVerification?: UserVerificationRequirement }

function toBytes(value: string): ArrayBuffer {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function toBase64url(buffer: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const descriptor = (d: DescriptorJSON): PublicKeyCredentialDescriptor => ({ ...d, id: toBytes(d.id) });

function shared(credential: PublicKeyCredential) {
  return {
    id: credential.id,
    rawId: toBase64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    clientExtensionResults: {},
  };
}

/** True when this browser can use passkeys at all (every current browser; not some in-app browsers). */
export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && !!navigator.credentials;
}

/** Passkey autofill: the browser offers saved passkeys when the email box is tapped. */
export async function autofillAvailable(): Promise<boolean> {
  if (!passkeysSupported() || typeof PublicKeyCredential.isConditionalMediationAvailable !== "function") return false;
  return PublicKeyCredential.isConditionalMediationAvailable().catch(() => false);
}

export const listPasskeys = () => apiGet<PasskeyOut[]>("/auth/passkeys");

/** Settings → Security: the password, then the device's own prompt (fingerprint, face or screen lock). */
export async function addPasskey(password: string): Promise<PasskeyOut> {
  const { options } = await apiPost<{ options: CreationJSON }>("/auth/passkeys/options", { password });
  const credential = (await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: toBytes(options.challenge),
      user: { ...options.user, id: toBytes(options.user.id) },
      excludeCredentials: (options.excludeCredentials ?? []).map(descriptor),
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException("No passkey was made", "NotAllowedError");
  const response = credential.response as AuthenticatorAttestationResponse;
  return apiPost<PasskeyOut>("/auth/passkeys", {
    credential: {
      ...shared(credential),
      response: {
        clientDataJSON: toBase64url(response.clientDataJSON),
        attestationObject: toBase64url(response.attestationObject),
        transports: typeof response.getTransports === "function" ? response.getTransports() : [],
      },
    },
  });
}

export const removePasskey = (id: string, password: string) => apiPost<PasskeyOut[]>("/auth/passkeys/remove", { id, password });

/** The sign-in page. `autofill` waits quietly for the person to pick a passkey from the email box's suggestions. */
export async function signInWithPasskey({ signal, autofill = false }: { signal?: AbortSignal; autofill?: boolean } = {}): Promise<MeOut> {
  let options: RequestJSON;
  try {
    ({ options } = await apiPost<{ options: RequestJSON }>("/auth/passkeys/login/options", {}));
  } catch (e) {
    // Autofill starts by itself when the page opens: if the server can't offer it (busy, or an older server during a
    // deploy), stay quiet; the button still works and explains any problem.
    if (autofill) throw new DOMException("Passkey autofill isn't available right now", "AbortError");
    throw e;
  }
  const credential = (await navigator.credentials.get({
    publicKey: { ...options, challenge: toBytes(options.challenge), allowCredentials: (options.allowCredentials ?? []).map(descriptor) },
    signal,
    ...(autofill ? { mediation: "conditional" as CredentialMediationRequirement } : {}),
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException("No passkey was chosen", "NotAllowedError");
  const response = credential.response as AuthenticatorAssertionResponse;
  return apiPost<MeOut>("/auth/passkeys/login", {
    credential: {
      ...shared(credential),
      response: {
        clientDataJSON: toBase64url(response.clientDataJSON),
        authenticatorData: toBase64url(response.authenticatorData),
        signature: toBase64url(response.signature),
        userHandle: response.userHandle ? toBase64url(response.userHandle) : undefined,
      },
    },
  });
}

/** Sign-in page: what to say when a passkey sign-in didn't work. "" when we stopped it ourselves. */
export function signInProblem(e: unknown): string {
  if (e instanceof ApiError) return errorMessage(e);
  const name = e instanceof Error ? e.name : "";
  if (name === "AbortError") return "";
  if (name === "NotAllowedError") return t("Passkey sign-in was cancelled or timed out. Try again, or use your password.");
  if (name === "SecurityError") return t("Passkeys can't be used on this web address.");
  return t("This device couldn't use a passkey. Try again, or sign in with your password.");
}

/** Settings → Security (English for now, like the rest of Settings). */
export function addProblem(e: unknown): string {
  if (e instanceof ApiError) return errorMessage(e);
  const name = e instanceof Error ? e.name : "";
  if (name === "InvalidStateError") return "This device already has a passkey for your account.";
  if (name === "NotAllowedError") return "Adding the passkey was cancelled or timed out. Try again when you're ready.";
  if (name === "SecurityError") return "Passkeys can't be used on this web address.";
  return "This device couldn't make a passkey. Try again, or use another device.";
}
