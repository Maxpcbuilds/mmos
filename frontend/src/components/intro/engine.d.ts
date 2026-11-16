import type { FilmOptions } from "./chapters";

export type FilmState = "playing" | "paused" | "ended" | "lost";

export interface Film {
  readonly duration: number;
  readonly endCard: number;
  readonly time: number;
  readonly playing: boolean;
  /** Current rung of the quality ladder (0 = best). */
  readonly tier: number;
  /** Only with `debug: true`. */
  readonly stats: { slow: { t: number; gap: number; before?: Record<string, number> }[] } | null;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  render(): void;
  destroy(): void;
}

export function createFilm(opts: {
  frame: HTMLElement;
  canvas: HTMLCanvasElement;
  overlay: HTMLElement;
  options?: Partial<FilmOptions>;
  onFrame?: (seconds: number) => void;
  onState?: (state: FilmState) => void;
  /** Keeps the drawing buffer and a fixed quality, for screenshots and tests. */
  capture?: boolean;
  /** Records the slowest frames and what they spent time on (tests only). */
  debug?: boolean;
  /** Tests only: start on this rung of the quality ladder and stay there. */
  tier?: number;
}): Promise<Film>;
