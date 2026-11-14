import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { Loader2, Maximize, Minimize, Pause, Play, RotateCcw } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { usePlans } from "@/lib/billing";
import { canPrefetch } from "@/lib/pages";
import { cn } from "@/lib/utils";
import { DEFAULT_PLANS, FILM_END_CARD, FILM_LENGTH, PLAY_TOUR_EVENT, chapterAt, filmChapters, formatClock, type FilmOptions } from "./chapters";
import type { Film, FilmState } from "./engine.js";
import "./intro-film.css";

type Status = "poster" | "loading" | "paused" | "playing" | "ended" | "error";

// three.js and the film only download when they are about to be used (see the prefetch effect below).
const loadEngine = () => import("./engine.js");
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
// For tests and poster renders: ?filmdebug exposes the player as window.__mxFilm; ?filmcapture also fixes the
// quality and keeps each frame readable for screenshots.
const urlFlag = (name: string) => typeof window !== "undefined" && new URLSearchParams(window.location.search).has(name);

/** The landing page's tour film: a 3D market street where each shop shows one part of MAXIMUMOS. */
export function IntroFilm() {
  const { data: catalog } = usePlans();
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
  const inViewRef = useRef(true);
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
  const [reducedMotion, setReducedMotion] = useState(false);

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
    if (timeRef.current && second !== shownSecondRef.current) { shownSecondRef.current = second; timeRef.current.textContent = `${formatClock(t)} / ${formatClock(FILM_LENGTH)}`; }
    if (index !== activeRef.current) { activeRef.current = index; setActive(index); }
    const end = t >= FILM_END_CARD + 0.9;
    if (end !== endRef.current) { endRef.current = end; setShowEnd(end); }
    const now = performance.now();
    if (sliderRef.current && (now - ariaAtRef.current > 300 || !filmRef.current?.playing)) {
      ariaAtRef.current = now;
      sliderRef.current.setAttribute("aria-valuenow", String(Math.round(t)));
      sliderRef.current.setAttribute("aria-valuetext", `${formatClock(t)}, ${list[index].label}`);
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
        const film = await createFilm({ frame, canvas, overlay, options: optionsRef.current, onFrame, onState, capture: urlFlag("filmcapture"), debug: urlFlag("filmdebug") });
        filmRef.current = film;
        if (urlFlag("filmdebug")) (window as Window & { __mxFilm?: Film }).__mxFilm = film;
        setStatus("paused");
        return film;
      } catch (error) {
        setStatus("error");
        setMessage((error as { code?: string }).code === "webgl"
          ? "This browser couldn't start 3D graphics. Try Chrome or Edge with hardware acceleration on. The chapters list has the same information."
          : "The tour couldn't load. Check your connection and press play again.");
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
    const film = await ensureFilm();
    film?.play();
  }, [ensureFilm]);
  const pause = useCallback(() => { autoPausedRef.current = false; filmRef.current?.pause(); }, []);
  const toggle = useCallback(() => { if (filmRef.current?.playing) pause(); else void play(); }, [pause, play]);
  const seekTo = useCallback(async (t: number, andPlay = false) => {
    const film = await ensureFilm();
    if (!film) return;
    film.seek(t);
    if (andPlay) film.play();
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

  // Start downloading the engine when the visitor reaches for the player (hover, focus, touch), not while they
  // scroll: starting three.js takes the main thread for a moment, and the landing page must stay light.
  const prefetchedRef = useRef(false);
  const prefetchEngine = useCallback(() => {
    if (prefetchedRef.current || !canPrefetch()) return;
    prefetchedRef.current = true;
    void loadEngine().catch(() => { prefetchedRef.current = false; });
  }, []);

  // Pause while scrolled away or in a background tab; carry on when the visitor comes back.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof IntersectionObserver === "undefined") return;
    const resume = () => { if (autoPausedRef.current && inViewRef.current && !document.hidden) { autoPausedRef.current = false; filmRef.current?.play(); } };
    const hold = () => { const film = filmRef.current; if (film?.playing) { film.pause(); autoPausedRef.current = true; } };
    const io = new IntersectionObserver(([entry]) => {
      inViewRef.current = entry.intersectionRatio >= 0.35;
      if (inViewRef.current) resume(); else hold();
    }, { threshold: [0, 0.35, 0.7] });
    io.observe(stage);
    const onVisibility = () => (document.hidden ? hold() : resume());
    document.addEventListener("visibilitychange", onVisibility);
    return () => { io.disconnect(); document.removeEventListener("visibilitychange", onVisibility); };
  }, []);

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
      ArrowRight: () => void (filmRef.current ? seekBy(5) : seekTo(5)), ArrowLeft: () => seekBy(-5),
      PageDown: () => jumpChapter(1), PageUp: () => jumpChapter(-1),
      Home: () => void seekTo(0), End: () => void seekTo(FILM_LENGTH - 0.01),
    };
    if (keys[e.key]) { e.preventDefault(); e.stopPropagation(); keys[e.key](); }
  };
  const onStageKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a, [role='slider']") && e.target !== e.currentTarget) return;
    if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); seekBy(5); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); seekBy(-5); }
    else if (e.key === "f" && canFullscreen) { e.preventDefault(); toggleFullscreen(); }
  };

  const started = hasStarted;
  const playing = status === "playing";
  // A paused film stays clear so a screen can be read; the control bar (or a tap on the picture) resumes it.
  const center = status === "loading" ? "loading" : status === "error" ? "error" : status === "poster" ? "poster" : null;

  return (
    <section id="tour" className="border-t border-neutral-800/70 py-20 lg:py-28" data-testid="landing-tour">
      <div className="mx-auto max-w-7xl px-5 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="eyebrow mb-3">The tour</p>
            <h2 className="text-3xl font-semibold tracking-tight text-neutral-50 sm:text-4xl">A day on Market Street</h2>
            <p className="mt-4 text-neutral-400">Walk down a market street at dusk and see what MAXIMUMOS does for each shop on it: leads, GST invoices, UPI payments, reminders, cash, sales, the AI assistant, reports, your team and your phone.</p>
          </div>
          <p className="font-mono text-xs text-neutral-500">{formatClock(FILM_LENGTH)} · {chapters.length} chapters · silent, with captions</p>
        </div>

        <div className="mt-10 grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div
            ref={stageRef}
            className="mxf-stage overflow-hidden rounded-2xl border border-white/[0.07] bg-[#050606] outline-none focus-visible:ring-2 focus-visible:ring-mint-400/70"
            tabIndex={0}
            role="region"
            aria-label="MAXIMUMOS tour film. Space plays or pauses, arrow keys skip five seconds."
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

              {center && (
                <div className="absolute inset-0 grid place-items-center bg-black/25 p-6 text-center">
                  {center === "loading" ? (
                    <p className="flex items-center gap-3 rounded-full bg-canvas/85 px-5 py-3 text-sm text-neutral-200" role="status" data-testid="tour-loading">
                      <Loader2 className="size-4 animate-spin text-mint-300" /> Setting up the street…
                    </p>
                  ) : center === "error" ? (
                    <div className="max-w-md rounded-2xl bg-canvas/90 p-5 text-sm text-neutral-200" role="alert" data-testid="tour-error">
                      <p>{message}</p>
                      <button type="button" onClick={() => void play()} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-4")}>Try again</button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void play()}
                        data-testid="tour-play-big"
                        className="flex items-center gap-3 rounded-full bg-mint-400 py-3 pl-4 pr-6 text-[15px] font-semibold text-canvas shadow-[0_10px_40px_rgba(61,219,170,0.35)] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-mint-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-mint-300"
                      >
                        <span className="grid size-9 place-items-center rounded-full bg-canvas/15"><Play className="size-4 fill-current" /></span>
                        Play the tour · {formatClock(FILM_LENGTH)}
                      </button>
                      {message && <p className="max-w-sm rounded-full bg-canvas/80 px-4 py-2 text-xs text-neutral-300">{message}</p>}
                    </div>
                  )}
                </div>
              )}

              {(showEnd || status === "ended") && (
                <div className="absolute inset-x-0 bottom-[7%] z-10 flex flex-wrap justify-center gap-3 px-4" data-testid="tour-end-actions">
                  <Link to="/register" className={cn(buttonVariants({ size: "lg" }), "h-11 bg-mint-400 px-6 text-canvas hover:bg-mint-300")} data-testid="tour-start-free">Start free</Link>
                  <button type="button" onClick={() => void seekTo(0, true)} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 gap-2 border-neutral-600 bg-canvas/70 px-5")} data-testid="tour-replay">
                    <RotateCcw className="size-4" /> Watch again
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 border-t border-white/[0.06] bg-canvas px-3 py-2.5 sm:gap-4 sm:px-4">
              <button
                type="button"
                onClick={toggle}
                aria-label={playing ? "Pause" : "Play"}
                data-testid="tour-play"
                className="grid size-10 shrink-0 place-items-center rounded-full bg-mint-400 text-canvas transition-colors hover:bg-mint-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-300"
              >
                {playing ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
              </button>
              <div
                ref={sliderRef}
                role="slider"
                tabIndex={0}
                aria-label="Position in the tour"
                aria-valuemin={0}
                aria-valuemax={FILM_LENGTH}
                aria-valuenow={0}
                aria-valuetext={`0:00, ${chapters[0].label}`}
                onPointerDown={onSliderDown}
                onPointerMove={onSliderMove}
                onPointerUp={onSliderUp}
                onPointerCancel={onSliderUp}
                onKeyDown={onSliderKey}
                data-testid="tour-progress"
                className="group flex h-8 min-w-0 flex-1 cursor-pointer touch-none items-center gap-[3px] rounded outline-none focus-visible:ring-2 focus-visible:ring-mint-400/70"
              >
                {chapters.map((c, i) => (
                  <span key={c.id} ref={(el) => { segmentRefs.current[i] = el; }} style={{ flexGrow: c.len }} className="relative h-1.5 basis-0 overflow-hidden rounded-full bg-white/[0.12] transition-[height] group-hover:h-2" title={`${formatClock(c.at)} ${c.label}`}>
                    <span ref={(el) => { fillRefs.current[i] = el; }} className="absolute inset-0 origin-left scale-x-0 rounded-full bg-mint-400" />
                  </span>
                ))}
              </div>
              <span ref={timeRef} className="shrink-0 font-mono text-xs tabular-nums text-neutral-400" data-testid="tour-time">0:00 / {formatClock(FILM_LENGTH)}</span>
              <span className="hidden max-w-[11rem] shrink-0 truncate text-xs text-neutral-300 md:block" data-testid="tour-chapter-now">{chapters[active].label}</span>
              {canFullscreen && (
                <button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? "Exit full screen" : "Full screen"} className="grid size-9 shrink-0 place-items-center rounded-full text-neutral-300 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-2 focus-visible:outline-mint-300" data-testid="tour-fullscreen">
                  {fullscreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
                </button>
              )}
            </div>
          </div>

          <div className="relative min-h-0">
            <div className="flex h-full max-h-[28rem] flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-surface lg:absolute lg:inset-0 lg:max-h-none">
              <p className="border-b border-white/[0.06] px-4 py-3 text-sm font-medium text-neutral-200">Chapters</p>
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
                        className={cn("grid w-full grid-cols-[3rem_minmax(0,1fr)] gap-x-2 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-mint-300", current && "bg-raised")}
                      >
                        <span className={cn("pt-px font-mono text-xs tabular-nums", current ? "text-mint-300" : "text-neutral-500")}>{formatClock(c.at)}</span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-neutral-100">{c.label}</span>
                          <span className="block text-[13px] leading-snug text-neutral-400">{c.title}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </div>
        {reducedMotion && <p className="mt-4 text-xs text-neutral-500">Your device asks for less motion. The tour moves a lot, so it only plays when you press play, and the chapter list has the same information.</p>}
      </div>
    </section>
  );
}
