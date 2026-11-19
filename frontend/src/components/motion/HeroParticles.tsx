import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { BrandMark } from "@/components/common";
import { cn } from "@/lib/utils";
import { afterLoadIdle, motionAllowed, sceneFailed } from "./support";

/**
 * The landing hero's visual: points of light that become the logo, the rupee sign and a growth chart, on their own.
 * The page itself never waits for it. three.js downloads only after the page has loaded and the browser is idle;
 * until then a soft glow with the mark holds the space. Visitors who ask for less motion, use Data Saver or 2G, or
 * whose browser can't start 3D see `fallback` instead.
 */
export function HeroParticles({ pointerArea, fallback }: { pointerArea: RefObject<HTMLElement | null>; fallback: ReactNode }) {
  const [allowed] = useState(motionAllowed);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current, area = pointerArea.current;
    if (!allowed || !host || !area) return;
    const controller = new AbortController();
    let scene: { destroy(): void } | null = null;
    const cancel = afterLoadIdle(async () => {
      try {
        const { createHero } = await import("./hero.js");
        if (controller.signal.aborted) return;
        scene = await createHero({ host, pointerArea: area, signal: controller.signal });
        setReady(true);
      } catch (error) {
        if (sceneFailed(error) && !controller.signal.aborted) setFailed(true);
      }
    });
    return () => { controller.abort(); cancel(); scene?.destroy(); };
  }, [allowed, pointerArea]);

  if (!allowed || failed) return <>{fallback}</>;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[480px]" data-testid="hero-particles" data-state={ready ? "ready" : "loading"} aria-hidden="true">
      <div className={cn("absolute inset-[24%] grid place-items-center rounded-full bg-[radial-gradient(circle,rgba(61,219,170,0.2),rgba(61,219,170,0.06)_55%,transparent_72%)] transition-opacity duration-1000", ready && "opacity-0")}>
        <BrandMark className="size-16 opacity-90" />
      </div>
      {/* Larger than the space the shapes fill, so the points have room to fly without hitting an edge. */}
      <div ref={hostRef} className="pointer-events-none absolute -inset-[18%]" data-testid="hero-particles-stage" />
    </div>
  );
}
