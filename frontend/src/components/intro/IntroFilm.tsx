import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { Loader2, Maximize, Minimize, Pause, Play, RotateCcw } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { usePlans } from "@/lib/billing";
import { canPrefetch } from "@/lib/pages";
import { cn } from "@/lib/utils";
import { DEFAULT_PLANS, FILM_END_CARD, FILM_LENGTH, FILM_SPEED, PLAY_TOUR_EVENT, chapterAt, filmChapters, filmClock, type FilmOptions } from "./chapters";
import type { Film, FilmState } from "./engine.js";
import "./intro-film.css";

type Status = "poster" | "loading" | "paused" | "playing" | "ended" | "error";

// three.js and the film download only as the tour nears the screen (see the autoplay effect below).
const loadEngine = () => import("./engine.js");
const whenIdle = (fn: () => void) => {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(fn, { timeout: 1500 });
  else setTimeout(fn, 200);
};
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Arrow keys skip five seconds of what the viewer sees, which is more film time at play speed. */
const SKIP = 5 * FILM_SPEED;
// For tests and poster renders: ?filmdebug exposes the player as window.__mxFilm; ?filmcapture also fixes the
// quality and keeps each frame readable for screenshots.
const urlFlag = (name: string) => typeof window !== "undefined" && new URLSearchParams(window.location.search).has(name);

/** The landing page's tour film: a 3D market street where each shop shows one part of MAXIMUMOS. */
export function IntroFilm() {
  const { data: catalog, isPending: catalogPending } = usePlans();
  const options = useMemo<FilmOptions>(() => ({
    whatsapp: Boolean(catalog?.whatsapp_available),
    trialDays: catalog?.trial_days || 14,
    plans: catalog?.plans?.length
      ? catalog.plans.map((p) => ({ key: p.key, name: p.name, price: p.price_inr, trialDays: p.trial_days, tagline: p.tagline, popular: p.popular }))
      : DEFAULT_PLANS,
  }), [catalog]);
  const chapters = useMemo(() => filmChapters(options), [options]);

  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const segmentRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const fillRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const filmRef = useRef<Film | null>(null);
  const loadingRef = useRef<Promise<Film | null> | null>(null);
  const autoPausedRef = useRef(false);
  const userPausedRef = useRef(false);
  const autoStartedRef = useRef(false);
  const inViewRef = useRef(false);
  const chaptersRef = useRef(chapters);
  const optionsRef = useRef(options);
  const activeRef = useRef(0);
  const endRef = useRef(false);
  const ariaAtRef = useRef(0);
  const draggingRef = useRef(false);
  const lastTimeRef = useRef(-10);
  const shownSecondRef = useRef(-1);

  const [status, setStatus] = useState<Status>("poster");
  const [message, setMessage] = useState("");
  const [active, setActive] = useState(0);
  const [showEnd, setShowEnd] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));

  useEffect(() => { chaptersRef.current = chapters; optionsRef.current = options; }, [chapters, options]);

  // Progress, time and chapter are written straight to the DOM every frame; React re-renders only when the
  // chapter or the end card changes, so playback never waits on React.
  const onFrame = useCallback((t: number) => {
    const list = chaptersRef.current;
    const index = chapterAt(list, t);
    // Only the playing chapter's bar moves; the others are set once when the chapter changes (or on a seek).
    const fill = (i: number, f: number) => { const el = fillRefs.current[i]; if (el) el.style.transform = `scaleX(${f.toFixed(4)})`; };
    if (index !== activeRef.current || Math.abs(t - lastTimeRef.current) > 1) list.forEach((c, i) => fill(i, clamp01((t - c.at) / c.len)));
    else fill(index, clamp01((t - list[index].at) / list[index].len));
    lastTimeRef.current = t;
    const second = Math.floor(t);
    if (timeRef.current && second !== shownSecondRef.current) { shownSecondRef.current = second; timeRef.current.textContent = `${filmClock(t)} / ${filmClock(FILM_LENGTH)}`; }
    if (index !== activeRef.current) { activeRef.current = index; setActive(index); }
    const end = t >= FILM_END_CARD + 0.9;
    if (end !== endRef.current) { endRef.current = end; setShowEnd(end); }
    const now = performance.now();
    if (sliderRef.current && (now - ariaAtRef.current > 300 || !filmRef.current?.playing)) {
      ariaAtRef.current = now;
      sliderRef.current.setAttribute("aria-valuenow", String(Math.round(t / FILM_SPEED)));
      sliderRef.current.setAttribute("aria-valuetext", `${filmClock(t)}, ${list[index].label}`);
    }
  }, []);

  const onState = useCallback((state: FilmState) => {
    if (state === "playing") setStatus("playing");
    else if (state === "paused") setStatus("paused");
    else if (state === "ended") setStatus("ended");
    else {
      // The browser dropped the 3D context (low memory, driver reset): start over on a fresh canvas.
      filmRef.current?.destroy();
      filmRef.current = null;
      setCanvasKey((k) => k + 1);
      setStatus("poster");
      setMessage("The browser reset the 3D view. Press play to start again.");
    }
  }, []);

  const ensureFilm = useCallback(async (): Promise<Film | null> => {
    if (filmRef.current) return filmRef.current;
    if (loadingRef.current) return loadingRef.current;
    const frame = frameRef.current, canvas = canvasRef.current, overlay = overlayRef.current;
    if (!frame || !canvas || !overlay) return null;
    setStatus("loading");
    setMessage("");
    const job = (async () => {
      try {
        const { createFilm } = await loadEngine();
        // ?filmdebug&filmtier=N pins a quality rung, for measuring each one (tests only)
        const tier = urlFlag("filmdebug") ? Number(new URLSearchParams(window.location.search).get("filmtier") ?? NaN) : NaN;
        const film = await createFilm({ frame, canvas, overlay, options: optionsRef.current, onFrame, onState, capture: urlFlag("filmcapture"), debug: urlFlag("filmdebug"), tier: Number.isInteger(tier) ? tier : undefined });
        filmRef.current = film;
        if (urlFlag("filmdebug")) (window as Window & { __mxFilm?: Film }).__mxFilm = film;
        setStatus("paused");
        return film;
      } catch (error) {
        setStatus("error");
        setMessage((error as { code?: string }).code === "webgl"
          ? "This browser couldn't start 3D graphics. Try Chrome or Edge with hardware acceleration on. The chapters list has the same information."
          : "The video couldn't load. Check your connection and press play again.");
        return null;
      } finally {
        loadingRef.current = null;
      }
    })();
    loadingRef.current = job;
    return job;
  }, [onFrame, onState]);

  const play = useCallback(async () => {
    autoPausedRef.current = false;
    userPausedRef.current = false;
    const film = await ensureFilm();
    film?.play();
  }, [ensureFilm]);
  // A pause from the visitor sticks: scrolling away and back doesn't restart the film.
  const pause = useCallback(() => { autoPausedRef.current = false; userPausedRef.current = true; filmRef.current?.pause(); }, []);
  const toggle = useCallback(() => { if (filmRef.current?.playing) pause(); else void play(); }, [pause, play]);
  const seekTo = useCallback(async (t: number, andPlay = false) => {
    const film = await ensureFilm();
    if (!film) return;
    film.seek(t);
    if (andPlay) { userPausedRef.current = false; autoPausedRef.current = false; film.play(); }
  }, [ensureFilm]);
  const seekBy = useCallback((delta: number) => { const film = filmRef.current; if (film) film.seek(film.time + delta); }, []);
  const jumpChapter = useCallback((step: number) => {
    const film = filmRef.current, list = chaptersRef.current;
    const now = film?.time ?? 0, index = chapterAt(list, now);
    // Back from the middle of a chapter goes to its start; from its first seconds, to the one before.
    const target = step < 0 && now - list[index].at > 2 ? index : index + step;
    void seekTo(list[Math.min(list.length - 1, Math.max(0, target))].at);
  }, [seekTo]);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void stageRef.current?.requestFullscreen().catch(() => undefined);
  }, []);

  // Reaching for the player (hover, focus, touch) starts the download early, for visitors who don't get autoplay.
  const prefetchedRef = useRef(false);
  const prefetchEngine = useCallback(() => {
    if (prefetchedRef.current || !canPrefetch()) return;
    prefetchedRef.current = true;
    void loadEngine().catch(() => { prefetchedRef.current = false; });
  }, []);

  // Autoplay: the film plays on its own, silently, the first time the tour scrolls into view. It is set up a
  // little earlier, in idle time while the tour is still about half a screen below, so it is ready on arrival;
  // the landing page itself still loads without three.js. Not for visitors who ask for less motion or save
  // data (Save-Data, 2G): they get the poster and press play.
  const autoplay = !reducedMotion && canPrefetch();
  const autoplayRef = useRef(autoplay);
  useEffect(() => { autoplayRef.current = autoplay; }, [autoplay]);
  const autoStart = useCallback(async () => {
    if (autoStartedRef.current || userPausedRef.current || !autoplayRef.current) return;
    autoStartedRef.current = true;
    const film = await ensureFilm();
    if (!film || userPausedRef.current || film.playing) return;
    // Scrolled past while it loaded: start when the visitor comes back.
    if (inViewRef.current && !document.hidden) film.play(); else autoPausedRef.current = true;
  }, [ensureFilm]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof IntersectionObserver === "undefined" || catalogPending) return;
    const resume = () => { if (autoPausedRef.current && inViewRef.current && !document.hidden) { autoPausedRef.current = false; filmRef.current?.play(); } };
    const hold = () => { const film = filmRef.current; if (film?.playing) { film.pause(); autoPausedRef.current = true; } };
    // Prepare only once the visitor has started scrolling, so a tall screen doesn't pay for it during page load.
    let nearNow = false, scrolled = window.scrollY > 0;
    const prepare = () => {
      if (!nearNow || !scrolled || !autoplayRef.current || filmRef.current || loadingRef.current) return;
      near.disconnect();
      whenIdle(() => void ensureFilm());
    };
    const onScroll = () => { scrolled = true; prepare(); };
    const near = new IntersectionObserver(([entry]) => { nearNow = entry.isIntersecting; prepare(); }, { rootMargin: "0px 0px 50% 0px" });
    window.addEventListener("scroll", onScroll, { passive: true, once: true });
    // In view means at least 40% of the player showing; below 40% it pauses, so it never plays unseen.
    const view = new IntersectionObserver(([entry]) => {
      inViewRef.current = entry.intersectionRatio >= 0.4;
      if (!inViewRef.current) { hold(); return; }
      if (!autoStartedRef.current) void autoStart(); else resume();
    }, { threshold: [0, 0.2, 0.4, 0.6, 0.8] });
    near.observe(stage);
    view.observe(stage);
    const onVisibility = () => (document.hidden ? hold() : resume());
    document.addEventListener("visibilitychange", onVisibility);
    return () => { near.disconnect(); view.disconnect(); window.removeEventListener("scroll", onScroll); document.removeEventListener("visibilitychange", onVisibility); };
  }, [autoStart, ensureFilm, catalogPending]);

  useEffect(() => {
    const onPlay = () => void play();
    window.addEventListener(PLAY_TOUR_EVENT, onPlay);
    return () => window.removeEventListener(PLAY_TOUR_EVENT, onPlay);
  }, [play]);

  useEffect(() => {
    setCanFullscreen(Boolean(document.fullscreenEnabled));
    const onChange = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(motion.matches);
    const onMotion = () => setReducedMotion(motion.matches);
    motion.addEventListener("change", onMotion);
    return () => { document.removeEventListener("fullscreenchange", onChange); motion.removeEventListener("change", onMotion); };
  }, []);

  useEffect(() => () => { filmRef.current?.destroy(); filmRef.current = null; }, []);

  // Keep the playing chapter visible in the list, without moving the page itself. Only once the tour has
  // started, and in the next frame: measuring the list while the page first renders forces an early layout.
  const hasStarted = status === "playing" || status === "paused" || status === "ended";
  useEffect(() => {
    if (!hasStarted) return;
    const id = requestAnimationFrame(() => {
      const list = listRef.current, item = list?.children[active] as HTMLElement | undefined;
      if (!list || !item || list.scrollHeight <= list.clientHeight + 4) return;
      const top = item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2;
      list.scrollTo({ top, behavior: reducedMotion ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [active, reducedMotion, hasStarted]);

  function timeAtPointer(clientX: number): number {
    const list = chaptersRef.current;
    for (let i = 0; i < list.length; i++) {
      const rect = segmentRefs.current[i]?.getBoundingClientRect();
      if (!rect) continue;
      if (clientX <= rect.right + 1 || i === list.length - 1) return list[i].at + clamp01((clientX - rect.left) / rect.width) * list[i].len;
    }
    return 0;
  }
  const onSliderDown = (e: PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    void seekTo(timeAtPointer(e.clientX));
  };
  const onSliderMove = (e: PointerEvent<HTMLDivElement>) => { if (draggingRef.current) filmRef.current?.seek(timeAtPointer(e.clientX)); };
  const onSliderUp = () => { draggingRef.current = false; };
  const onSliderKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, () => void> = {
      ArrowRight: () => void (filmRef.current ? seekBy(SKIP) : seekTo(SKIP)), ArrowLeft: () => seekBy(-SKIP),
      PageDown: () => jumpChapter(1), PageUp: () => jumpChapter(-1),
      Home: () => void seekTo(0), End: () => void seekTo(FILM_LENGTH - 0.01),
    };
    if (keys[e.key]) { e.preventDefault(); e.stopPropagation(); keys[e.key](); }
  };
  const onStageKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a, [role='slider']") && e.target !== e.currentTarget) return;
    if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); seekBy(SKIP); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); seekBy(-SKIP); }
    else if (e.key === "f" && canFullscreen) { e.preventDefault(); toggleFullscreen(); }
  };

  const started = hasStarted;
  const playing = status === "playing";

  return (
    <section id="about" className="scroll-mt-4 border-t border-white/[0.06] py-[100px]" data-testid="landing-tour">
      <div className="mx-auto w-full max-w-[1280px] px-4 sm:px-10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex max-w-[760px] flex-col gap-3.5">
            <p className="lx-eyebrow">ABOUT MAXIMUMOS</p>
            <h2 className="lx-h2 text-neutral-900">A day on Market Street</h2>
            <p className="text-[19px] leading-relaxed text-neutral-600">Walk down a market street at dusk and see what MAXIMUMOS does for each shop on it: leads, GST invoices, UPI payments, reminders, cash, sales, the AI assistant, reports, your team and your phone.</p>
          </div>
          <p className="tabular-nums text-sm text-neutral-500">{filmClock(FILM_LENGTH)} · {chapters.length} chapters · silent, with captions</p>
        </div>

        <div className="mt-10 grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div
            ref={stageRef}
            className="mxf-stage overflow-hidden rounded-2xl border border-neutral-900/[0.07] bg-[#050606] outline-none focus-visible:ring-2 focus-visible:ring-brand-600/70"
            tabIndex={0}
            role="region"
            aria-label="About MAXIMUMOS, a short video. It plays by itself when it comes into view. Space plays or pauses, arrow keys skip five seconds."
            onKeyDown={onStageKey}
            onPointerEnter={prefetchEngine}
            onFocus={prefetchEngine}
            onTouchStart={prefetchEngine}
            data-testid="tour-stage"
          >
            <div ref={frameRef} className="mxf-frame" onClick={(e) => { if (!(e.target as HTMLElement).closest("button, a")) toggle(); }} data-testid="tour-frame">
              <picture aria-hidden="true" style={{ opacity: started ? 0 : 1 }}>
                <source media="(max-width: 639px)" srcSet="/intro/tour-poster-tall.jpg" />
                <img src="/intro/tour-poster-wide.jpg" alt="" width={1280} height={720} loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
              </picture>
              <canvas key={canvasKey} ref={canvasRef} aria-hidden="true" style={{ opacity: started ? 1 : 0 }} />
              <div className="mxf-scrim" style={{ visibility: started ? "visible" : "hidden" }} />
              <div ref={overlayRef} className="mxf-overlay" aria-hidden="true" />

              {status === "loading" && (
                <p className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-canvas/75 px-3 py-1.5 text-xs text-neutral-700" role="status" data-testid="tour-loading">
                  <Loader2 className="size-3.5 animate-spin text-brand-700" /> Loading the video…
                </p>
              )}
              {status === "error" && (
                <div className="absolute inset-0 grid place-items-center bg-black/30 p-6 text-center">
                  <div className="max-w-md rounded-2xl bg-canvas/90 p-5 text-sm text-neutral-800" role="alert" data-testid="tour-error">
                    <p>{message}</p>
                    <button type="button" onClick={() => void play()} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-4")}>Try again</button>
                  </div>
                </div>
              )}
              {status === "poster" && message && (
                <p className="absolute inset-x-0 bottom-4 mx-auto w-fit max-w-[90%] rounded-full bg-canvas/80 px-4 py-2 text-xs text-neutral-700" role="status">{message}</p>
              )}

              {(showEnd || status === "ended") && (
                <div className="absolute inset-x-0 bottom-[7%] z-10 flex flex-wrap justify-center gap-3 px-4" data-testid="tour-end-actions">
                  <Link to="/register" className={cn(buttonVariants({ size: "lg" }), "h-11 bg-brand-600 px-6 text-on-fill hover:bg-brand-700")} data-testid="tour-start-free">Start free</Link>
                  <button type="button" onClick={() => void seekTo(0, true)} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 gap-2 border-neutral-400 bg-canvas/70 px-5")} data-testid="tour-replay">
                    <RotateCcw className="size-4" /> Watch again
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 border-t border-neutral-900/[0.06] bg-canvas px-3 py-2.5 sm:gap-4 sm:px-4">
              <button
                type="button"
                onClick={toggle}
                aria-label={playing ? "Pause" : "Play"}
                data-testid="tour-play"
                className="grid size-9 shrink-0 place-items-center rounded-full text-neutral-800 transition-colors hover:bg-neutral-900/[0.08] hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {playing ? <Pause className="size-[18px] fill-current" /> : <Play className="size-[18px] fill-current" />}
              </button>
              <div
                ref={sliderRef}
                role="slider"
                tabIndex={0}
                aria-label="Position in the video"
                aria-valuemin={0}
                aria-valuemax={Math.round(FILM_LENGTH / FILM_SPEED)}
                aria-valuenow={0}
                aria-valuetext={`0:00, ${chapters[0].label}`}
                onPointerDown={onSliderDown}
                onPointerMove={onSliderMove}
                onPointerUp={onSliderUp}
                onPointerCancel={onSliderUp}
                onKeyDown={onSliderKey}
                data-testid="tour-progress"
                className="group flex h-8 min-w-0 flex-1 cursor-pointer touch-none items-center gap-[3px] rounded outline-none focus-visible:ring-2 focus-visible:ring-brand-600/70"
              >
                {chapters.map((c, i) => (
                  <span key={c.id} ref={(el) => { segmentRefs.current[i] = el; }} style={{ flexGrow: c.len }} className="relative h-1.5 basis-0 overflow-hidden rounded-full bg-neutral-900/[0.12] transition-[height] group-hover:h-2" title={`${filmClock(c.at)} ${c.label}`}>
                    <span ref={(el) => { fillRefs.current[i] = el; }} className="absolute inset-0 origin-left scale-x-0 rounded-full bg-brand-600" />
                  </span>
                ))}
              </div>
              <span ref={timeRef} className="shrink-0 tabular-nums text-xs tabular-nums text-neutral-600" data-testid="tour-time">0:00 / {filmClock(FILM_LENGTH)}</span>
              <span className="hidden max-w-[11rem] shrink-0 truncate text-xs text-neutral-700 md:block" data-testid="tour-chapter-now">{chapters[active].label}</span>
              {canFullscreen && (
                <button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? "Exit full screen" : "Full screen"} className="grid size-9 shrink-0 place-items-center rounded-full text-neutral-700 transition-colors hover:bg-neutral-900/[0.06] hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-brand-700" data-testid="tour-fullscreen">
                  {fullscreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
                </button>
              )}
            </div>
          </div>

          <div className="relative min-h-0">
            <div className="flex h-full max-h-[28rem] flex-col overflow-hidden rounded-2xl border border-neutral-900/[0.07] bg-surface lg:absolute lg:inset-0 lg:max-h-none">
              <p className="border-b border-neutral-900/[0.06] px-4 py-3 text-sm font-medium text-neutral-800">Chapters</p>
              <ol ref={listRef} className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2" data-testid="tour-chapters">
                {chapters.map((c, i) => {
                  const current = started && i === active;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => void seekTo(c.at + 0.01, true)}
                        onPointerEnter={prefetchEngine}
                        aria-current={current ? "true" : undefined}
                        data-testid={`tour-chapter-${c.id}`}
                        className={cn("grid w-full grid-cols-[3rem_minmax(0,1fr)] gap-x-2 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-brand-700", current && "bg-raised")}
                      >
                        <span className={cn("pt-px tabular-nums text-xs tabular-nums", current ? "text-brand-700" : "text-neutral-500")}>{filmClock(c.at)}</span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-neutral-900">{c.label}</span>
                          <span className="block text-sm leading-snug text-neutral-600">{c.title}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </div>
        {reducedMotion && <p className="mt-4 text-xs text-neutral-500">Your device asks for less motion. The video moves a lot, so it doesn't play by itself: press play when you're ready, or read the chapter list, which has the same information.</p>}
      </div>
    </section>
  );
}
