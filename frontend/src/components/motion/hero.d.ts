export interface HeroScene { destroy(): void }

/** Builds the landing hero's particle scene inside `host` (it adds its own canvas). Throws if WebGL can't start. */
export function createHero(opts: {
  host: HTMLElement;
  /** Pointer movement anywhere over this element pushes the particles. */
  pointerArea: HTMLElement;
  reduce?: boolean;
  signal?: AbortSignal;
}): Promise<HeroScene>;
