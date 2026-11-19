export type CardTheme = "free" | "starter" | "professional" | "business";

/** Everything printed on the card, already translated. */
export interface CardFace {
  theme: CardTheme;
  name: string;
  tagline: string;
  /** "₹599" */
  price: string;
  /** "/month" */
  per: string;
  /** Status pill, top right ("Current plan · Active"); empty for none. */
  badge: string;
  limits: { label: string; value: string }[];
  /** The business the card belongs to. */
  holder: string;
  /** "Member since Nov 2026 · Renews 18 Dec 2026" */
  dates: string;
  /** Small print under the chip, such as the plan code. */
  code?: string;
}

export interface PlanCardScene {
  setFace(face: CardFace): void;
  destroy(): void;
}

export function createPlanCard(opts: { host: HTMLElement; face: CardFace; reduce?: boolean; signal?: AbortSignal }): Promise<PlanCardScene>;
