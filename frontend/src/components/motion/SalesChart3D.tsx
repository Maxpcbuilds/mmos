import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { RotateCcw, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatINR0, formatINRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import "./sales-chart-3d.css";

/** One month on the chart. All money in paise. */
export interface ChartMonth {
  key: string;
  /** "Nov 26", under the block */
  short: string;
  /** "Nov 2026", in the readout */
  long: string;
  /** Billed so far; absent for months still to come. */
  billed?: number;
  /** The current month, still running. */
  partial?: boolean;
  forecast?: { expected: number; low: number; high: number };
}

const PITCH = 54;          // px from one block to the next
const WALL = 200;          // px of wall height = the top of the scale
const AZ = -28, TILT = 62; // the resting view
const COMPACT_WIDTH = 560; // narrower than this, show the last 6 months only

/** A scale with 1–3 round gridlines whose top is at or above `max`. */
function niceScale(max: number) {
  const raw = Math.max(1, max) / 3, exp = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * exp).find((s) => s >= raw) ?? raw;
  const top = Math.max(step, Math.ceil(max / step) * step);
  return { top, ticks: Array.from({ length: Math.round(top / step) }, (_, i) => (i + 1) * step) };
}
const compact = (paise: number) => formatINRCompact(paise).replace(/\.0(?=[KLC])/, "");

function readout(cols: ChartMonth[], i: number): { value: string; note: string } {
  const col = cols[i];
  if (col.billed == null && col.forecast) {
    return { value: formatINR0(col.forecast.expected), note: `Forecast · likely ${compact(col.forecast.low)} – ${compact(col.forecast.high)}` };
  }
  const billed = col.billed ?? 0;
  if (col.partial) {
    return { value: formatINR0(billed), note: col.forecast ? `So far this month · forecast ${compact(col.forecast.expected)} for the month` : "So far this month" };
  }
  const notes: string[] = [];
  const complete = cols.filter((c) => c.billed != null && !c.partial);
  if (complete.length > 1 && billed > 0 && billed >= Math.max(...complete.map((c) => c.billed ?? 0))) notes.push("Best month on this chart");
  const prev = cols[i - 1];
  if (prev?.billed) {
    const change = Math.round(((billed - prev.billed) / prev.billed) * 100);
    notes.push(`${change >= 0 ? "▲" : "▼"} ${Math.abs(change)}% vs ${prev.short.split(" ")[0]}`);
  }
  return { value: formatINR0(billed), note: notes.join(" · ") || "Billed this month" };
}

const FACES = (
  <>
    <i className="back" /><i className="left" /><i className="right" /><i className="front" /><i className="top" />
  </>
);

/**
 * Billing by month as 3D blocks that rise when the chart comes into view. Months still to come are dashed outlines
 * from the forecast; the current month shows what's billed so far inside its forecast. Drag to turn it; tap, hover or
 * use the arrow keys to read a month. A plain table carries the same numbers for screen readers.
 */
export function SalesChart3D({ months, ready = true }: { months: ChartMonth[]; ready?: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [seen, setSeen] = useState(false);
  const [grown, setGrown] = useState(false);
  const [replays, setReplays] = useState(0);
  const [dragging, setDragging] = useState(false);

  const cols = useMemo(() => {
    if (!narrow) return months;
    const actual = months.filter((m) => m.billed != null);
    const keep = new Set(actual.slice(-6).map((m) => m.key));
    return months.filter((m) => keep.has(m.key) || m.billed == null);
  }, [months, narrow]);
  const colsKey = cols.map((c) => c.key).join(",");
  const defaultIndex = useMemo(() => {
    const complete = cols.map((c, i) => (c.billed != null && !c.partial ? i : -1)).filter((i) => i >= 0);
    return complete.length ? complete[complete.length - 1] : Math.max(0, cols.length - 1);
  }, [cols]);
  const [picked, setPicked] = useState<string | null>(null);
  const pickedIndex = picked ? cols.findIndex((c) => c.key === picked) : -1;
  const selected = pickedIndex >= 0 ? pickedIndex : defaultIndex;
  const select = (i: number) => setPicked(cols[Math.min(cols.length - 1, Math.max(0, i))]?.key ?? null);

  const { top, ticks } = useMemo(() => niceScale(Math.max(0, ...cols.map((c) => Math.max(c.billed ?? 0, c.forecast?.expected ?? 0)))), [cols]);
  const height = (paise: number) => `${((paise / top) * WALL).toFixed(1)}px`;
  const boardWidth = Math.max(5, cols.length) * PITCH + 12;

  // Fit the scene to its box, and switch to the last 6 months on narrow screens.
  useEffect(() => {
    const view = viewRef.current, scene = sceneRef.current;
    if (!view || !scene) return;
    const fit = () => {
      const fitScale = Math.max(0.3, Math.min(1.3, (view.clientWidth - 8) / (boardWidth + 60), (view.clientHeight - 10) / 380));
      scene.style.setProperty("--fit", fitScale.toFixed(3));
      setNarrow(view.clientWidth < COMPACT_WIDTH);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(view);
    fit();
    return () => observer.disconnect();
  }, [boardWidth]);

  // The blocks rise the first time the chart is on screen, again when the months change, and on Replay.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || seen) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setSeen(true); }, { threshold: 0.25 });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen || !ready) return;
    setGrown(false);
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setGrown(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [seen, ready, colsKey, replays]);

  // Turning the chart writes straight to CSS variables, so dragging never re-renders React.
  const view = useRef({ az: AZ, tilt: TILT });
  const drag = useRef<{ x: number; y: number; az: number; tilt: number; moved: boolean; bar: number | null } | null>(null);
  const applyView = useCallback(() => {
    const board = boardRef.current;
    if (!board) return;
    board.style.setProperty("--az", `${view.current.az}deg`);
    board.style.setProperty("--tilt", `${view.current.tilt}deg`);
  }, []);
  const barAt = (target: EventTarget | null) => {
    const el = (target as HTMLElement | null)?.closest?.("[data-col]");
    return el ? Number(el.getAttribute("data-col")) : null;
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    drag.current = { x: event.clientX, y: event.clientY, ...view.current, moved: false, bar: barAt(event.target) };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) {
      if (event.pointerType === "mouse") { const bar = barAt(event.target); if (bar != null && bar !== selected) select(bar); }
      return;
    }
    const dx = event.clientX - d.x, dy = event.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    view.current = { az: d.az + dx * 0.35, tilt: Math.min(78, Math.max(30, d.tilt - dy * 0.25)) };
    applyView();
  };
  const onPointerUp = () => {
    const d = drag.current;
    if (d && !d.moved && d.bar != null) select(d.bar);
    drag.current = null;
    setDragging(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step) { event.preventDefault(); select(selected + step); }
    else if (event.key === "Home") { event.preventDefault(); select(0); }
    else if (event.key === "End") { event.preventDefault(); select(cols.length - 1); }
  };

  const hasForecast = cols.some((c) => c.forecast);
  const current = cols[selected];
  const { value, note } = current ? readout(cols, selected) : { value: "", note: "" };

  return (
    <div
      ref={stageRef}
      className={cn("sc3", dragging && "is-dragging")}
      tabIndex={0}
      role="group"
      aria-roledescription="3D chart"
      aria-label="Billing by month. Use the left and right arrow keys to read each month."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      data-testid="sales-chart-3d"
      data-grown={grown}
    >
      <div className="sc3-top">
        <div className="sc3-readout" aria-live="polite" data-testid="sales-chart-3d-readout">
          <small>{current?.long}{current && current.billed == null && current.forecast ? " · forecast" : ""}</small>
          <strong>{value}</strong>
          <em>{note}</em>
        </div>
        <div className="sc3-key" aria-hidden="true">
          <span><i />Billed</span>
          {hasForecast && <span><i className="fc" />Forecast</span>}
        </div>
      </div>
      <div ref={viewRef} className="sc3-view">
        <div ref={sceneRef} className="sc3-scene" style={{ width: boardWidth + 20 }} aria-hidden="true">
          <div ref={boardRef} className="sc3-board" style={{ width: boardWidth }}>
            <div className="sc3-floor" />
            <div className="sc3-wall">
              {ticks.map((tick) => (
                <div key={tick} style={{ bottom: `${((tick / top) * WALL).toFixed(1)}px` }}><span>{compact(tick)}</span></div>
              ))}
            </div>
            {cols.map((col, i) => {
              const left = 14 + i * PITCH, delay = `${i * 60}ms`, isSelected = i === selected;
              return (
                <Fragment key={col.key}>
                  {col.forecast && (
                    <div data-col={i} className={cn("sc3-bar is-forecast", isSelected && "is-selected")}
                      style={{ left, transitionDelay: delay, ["--h" as string]: grown ? height(col.forecast.expected) : "0px" }}>{FACES}</div>
                  )}
                  {col.billed != null && (
                    <div data-col={i} className={cn("sc3-bar", col.forecast && "is-inner", col.partial && "is-partial", isSelected && "is-selected")}
                      style={{ left, transitionDelay: delay, ["--h" as string]: grown ? height(col.billed) : "0px" }}>{FACES}</div>
                  )}
                  <div className={cn("sc3-label", col.billed == null && "is-forecast", isSelected && "is-selected")} style={{ left }}>{col.short}</div>
                </Fragment>
              );
            })}
          </div>
        </div>
        <div className="sc3-tools">
          <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 rounded-full border-neutral-300 bg-canvas/80" onClick={() => setReplays((n) => n + 1)} data-testid="sales-chart-3d-replay">
            <Play className="size-3" /> Replay
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 rounded-full border-neutral-300 bg-canvas/80" onClick={() => { view.current = { az: AZ, tilt: TILT }; applyView(); }} data-testid="sales-chart-3d-reset">
            <RotateCcw className="size-3" /> Reset view
          </Button>
        </div>
      </div>
      <table className="sr-only">
        <caption>Billing by month{hasForecast ? ", with the forecast" : ""}</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">Billed</th>{hasForecast && <th scope="col">Forecast (likely range)</th>}</tr></thead>
        <tbody>
          {cols.map((c) => (
            <tr key={c.key}>
              <th scope="row">{c.long}{c.partial ? " (so far)" : ""}</th>
              <td>{c.billed != null ? formatINR0(c.billed) : "—"}</td>
              {hasForecast && <td>{c.forecast ? `${formatINR0(c.forecast.expected)} (${formatINR0(c.forecast.low)} – ${formatINR0(c.forecast.high)})` : "—"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
