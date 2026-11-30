import { useEffect, useRef } from 'react';
import { Clip, Project, Track, audibleTracks, clipEnd, clipLength, clipSegment, dbToGain, groupColor } from '../project/model';
import { moveClip, snapCandidates, snapClipPosition, snap, trimClip, updateClip } from '../project/ops';
import { RangeSel } from '../state/history';
import { getSource, peaks } from '../audio/sources';
import { engine } from '../audio/engine';
import { fadeShape } from '../project/schedule';
import { AutoTarget, addPoint, editLane, fromUnit, laneFor, movePoint, removePoint, targetInfo, toUnit, valueAt } from '../project/automation';

/**
 * Línea de tiempo multipista (canvas). Gestos pensados para el dedo:
 * - Tocar: mueve el cursor. Arrastrar en una pista: selecciona un rango.
 * - Mantener presionado un clip: lo selecciona; luego arrastrar lo mueve (también a otra pista).
 * - Con un clip seleccionado: arrastrarlo lo mueve; arrastrar sus bordes lo recorta.
 * - Arrastrar la regla de tiempo: desplaza la vista. Pellizcar: zoom.
 */

export const RULER_H = 22;
export const LANE_H = 68;
const EDGE_PX = 16;
const LONG_PRESS_MS = 380;
const MOVE_TOL = 6;
const SNAP_PX = 10;
const AUTO_PAD = 8;
const POINT_HIT_PX = 16;

const C = {
  bg: '#14171d',
  lane: '#151920',
  laneSel: '#1a1f28',
  sep: '#232833',
  ruler: '#10131a',
  tick: '#3b4252',
  text: '#8b93a7',
  clip: '#133a35',
  clipSel: '#1d5a51',
  clipBorder: '#2a6b61',
  wave: '#5eead4',
  fade: 'rgba(0,0,0,0.45)',
  sel: 'rgba(94,234,212,0.28)',
  selEdge: '#5eead4',
  handle: '#fbbf24',
  cursor: '#fbbf24',
  play: '#f472b6',
  marker: '#a78bfa',
  auto: '#fbbf24',
  autoBg: 'rgba(15,17,21,0.55)',
};

/** Pista y parámetro cuya automatización se está editando. */
export interface AutoView {
  trackId: string;
  target: AutoTarget;
}

interface Props {
  project: Project;
  viewStart: number;
  samplesPerPx: number;
  cursor: number;
  sel: RangeSel | null;
  selectedTrack: string | null;
  selectedClip: string | null;
  playing: boolean;
  snapOn: boolean;
  auto: AutoView | null;
  onToggleAuto: (trackId: string) => void;
  onCursor: (pos: number, trackId: string | null) => void;
  onSelect: (sel: RangeSel | null) => void;
  onSelectTrack: (id: string) => void;
  onSelectClip: (id: string | null) => void;
  onPreview: (p: Project) => void;
  onCommit: (label: string) => void;
  onTrackPatch: (id: string, patch: Partial<Track>, label: string) => void;
  onWidth: (w: number) => void;
  onScroll: (deltaSamples: number) => void;
  onZoom: (factor: number, anchorSample: number) => void;
  /** Alto de cada pista en px (más alto = onda más grande). */
  laneH?: number;
  /** Zoom vertical de la onda (1 = normal). */
  waveZoom?: number;
  /** Mostrar solo estas pistas (pestaña de un stem); null = todas. */
  onlyTracks?: string[] | null;
}

type Gesture =
  | { kind: 'pending'; x0: number; y0: number; lane: number; clip: Clip | null; timer: number }
  | { kind: 'select'; trackId: string; s0: number }
  | { kind: 'move'; clip: Clip; x0: number; base: Project; moved: boolean }
  | { kind: 'trim'; clip: Clip; edge: 'start' | 'end'; base: Project; srcLen: number }
  | { kind: 'pan'; x0: number; view0: number }
  | { kind: 'point'; base: Project; index: number; x0: number; y0: number; moved: boolean; added: boolean; timer: number }
  | { kind: 'pinch'; d0: number; spp0: number };

const fmtTime = (sec: number, step: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const dec = step < 1 ? 1 : 0;
  return m > 0 ? `${m}:${s.toFixed(dec).padStart(dec ? 4 : 2, '0')}` : `${s.toFixed(dec)}s`;
};

export function Timeline(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const width = useRef(300);
  const props = useRef(p);
  props.current = p;
  /** Pistas que se dibujan (todas, o las de la pestaña elegida); el índice de carril es sobre esta lista. */
  const visOf = (pr: Project) => {
    const only = props.current.onlyTracks;
    return only ? pr.tracks.filter((t) => only.includes(t.id)) : pr.tracks;
  };
  const vis = () => visOf(props.current.project);
  const LH = () => props.current.laneH ?? LANE_H;

  const height = RULER_H + Math.max(1, vis().length) * LH();

  // Ancho responsivo
  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      width.current = Math.max(50, Math.floor(el.getBoundingClientRect().width));
      props.current.onWidth(width.current);
      draw();
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sizeCanvas = (c: HTMLCanvasElement, w: number, h: number) => {
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return g;
  };

  const draw = () => {
    const c = canvas.current;
    if (!c) return;
    const { project, viewStart, samplesPerPx: spp, sel, selectedTrack, selectedClip } = props.current;
    const w = width.current;
    const h = RULER_H + Math.max(1, visOf(project).length) * LH();
    const g = sizeCanvas(c, w, h);
    const sr = project.sampleRate;
    const toX = (s: number) => (s - viewStart) / spp;
    g.fillStyle = C.bg;
    g.fillRect(0, 0, w, h);

    // Regla de tiempo
    g.fillStyle = C.ruler;
    g.fillRect(0, 0, w, RULER_H);
    const steps = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = steps.find((s) => (s * sr) / spp >= 64) ?? 600;
    const first = Math.floor(viewStart / sr / step) * step;
    g.font = '10px -apple-system, Segoe UI, sans-serif';
    g.textBaseline = 'middle';
    for (let t = first; ; t += step) {
      const x = toX(t * sr);
      if (x > w) break;
      if (x < -60) continue;
      g.fillStyle = C.tick;
      g.fillRect(Math.round(x), RULER_H - 7, 1, 7);
      g.fillStyle = C.text;
      g.fillText(fmtTime(t, step), Math.round(x) + 3, RULER_H / 2 - 1);
    }

    // Grilla de beats (si hay): líneas tenues por beat y más marcadas por compás
    if (project.grid) {
      const beat = (60 / project.grid.bpm) * sr;
      if (beat / spp >= 6) {
        const k0 = Math.max(0, Math.floor((viewStart - project.grid.offset) / beat));
        for (let k = k0; ; k++) {
          const x = toX(project.grid.offset + k * beat);
          if (x > w) break;
          g.fillStyle = k % 4 === 0 ? 'rgba(167,139,250,0.35)' : 'rgba(167,139,250,0.12)';
          g.fillRect(Math.round(x), RULER_H, 1, h - RULER_H);
        }
      }
    }

    // Pistas (las que no suenan, por mute o por solo en otra, se ven atenuadas)
    const audible = new Set(audibleTracks(project).map((t) => t.id));
    visOf(project).forEach((t, i) => {
      const y = RULER_H + i * LH();
      g.fillStyle = t.id === selectedTrack ? C.laneSel : C.lane;
      g.fillRect(0, y, w, LH());
      g.fillStyle = C.sep;
      g.fillRect(0, y + LH() - 1, w, 1);

      for (const clip of t.clips) drawClip(g, clip, y, w, toX, spp, clip.id === selectedClip, !audible.has(t.id));

      // Curva de automatización que se está editando
      const auto = props.current.auto;
      if (auto && auto.trackId === t.id) drawAuto(g, t, auto, y, w, toX, spp);

      // Selección de rango en esta pista
      if (sel && sel.trackId === t.id) {
        const x0 = Math.max(0, toX(sel.range[0]));
        const x1 = Math.min(w, toX(sel.range[1]));
        if (x1 > x0) {
          g.fillStyle = C.sel;
          g.fillRect(x0, y, x1 - x0, LH() - 1);
          g.fillStyle = C.selEdge;
          g.fillRect(x0, y, 1, LH() - 1);
          g.fillRect(x1 - 1, y, 1, LH() - 1);
        }
      }
    });

    // Fin del video de referencia: línea y zona sombreada después
    if (project.video) {
      const xv = toX(project.video.length);
      if (xv < w) {
        g.fillStyle = 'rgba(244,114,182,0.08)';
        g.fillRect(Math.max(0, xv), RULER_H, w - Math.max(0, xv), h - RULER_H);
      }
      if (xv >= 0 && xv <= w) {
        g.fillStyle = C.play;
        g.fillRect(Math.round(xv), 0, 2, h);
        g.fillText('fin del video', Math.round(xv) - 64, RULER_H + 10);
      }
    }

    // Marcadores
    for (const m of project.markers) {
      const x = toX(m.position);
      if (x < 0 || x > w) continue;
      g.fillStyle = C.marker;
      g.fillRect(Math.round(x), 0, 1, h);
      g.fillText(m.name, Math.round(x) + 3, 6);
    }
  };

  const drawClip = (
    g: CanvasRenderingContext2D,
    clip: Clip,
    y: number,
    w: number,
    toX: (s: number) => number,
    spp: number,
    selected: boolean,
    muted: boolean,
  ) => {
    const cx0 = toX(clip.position);
    const cx1 = toX(clipEnd(clip));
    if (cx1 < 0 || cx0 > w) return;
    const x0 = Math.max(0, Math.floor(cx0));
    const x1 = Math.min(w, Math.ceil(cx1));
    const top = y + 3;
    const ch = LH() - 7;
    g.globalAlpha = muted ? 0.4 : 1;
    g.fillStyle = selected ? C.clipSel : C.clip;
    g.fillRect(x0, top, Math.max(1, x1 - x0), ch);

    // Onda (picos exactos de la caché)
    const vw = x1 - x0;
    if (vw > 0 && getSource(clip.sourceId)) {
      const { viewStart } = props.current;
      const { min, max } = peaks([clipSegment(clip)], viewStart + x0 * spp - clip.position, spp, vw);
      const scale = Math.min(1.5, dbToGain(clip.gain)) * (props.current.waveZoom ?? 1);
      const mid = top + ch / 2;
      const amp = ch / 2 - 2;
      g.fillStyle = C.wave;
      for (let i = 0; i < vw; i++) {
        const y0 = mid - Math.min(1, max[i] * scale) * amp;
        const y1 = mid - Math.max(-1, min[i] * scale) * amp;
        g.fillRect(x0 + i, y0, 1, Math.max(1, y1 - y0));
      }
    }

    // Fades (zona oscurecida sobre la curva)
    const len = clipLength(clip);
    const fadePoly = (from: number, to: number, rising: boolean) => {
      const n = 24;
      g.beginPath();
      g.moveTo(toX(clip.position + from), top);
      for (let k = 0; k <= n; k++) {
        const s = from + ((to - from) * k) / n;
        const xk = (s - from) / (to - from);
        const lvl = fadeShape(clip.fadeCurve, rising ? xk : 1 - xk);
        g.lineTo(toX(clip.position + s), top + ch - lvl * ch);
      }
      g.lineTo(toX(clip.position + to), top);
      g.closePath();
      g.fillStyle = C.fade;
      g.fill();
    };
    if (clip.fadeIn > 0) fadePoly(0, clip.fadeIn, true);
    if (clip.fadeOut > 0) fadePoly(len - clip.fadeOut, len, false);

    // Borde y nombre
    g.strokeStyle = selected ? C.handle : C.clipBorder;
    g.lineWidth = selected ? 2 : 1;
    g.strokeRect(cx0 + 0.5, top + 0.5, cx1 - cx0 - 1, ch - 1);
    if (cx1 - cx0 > 50) {
      g.fillStyle = '#cfe9e4';
      g.font = `${LH() >= 120 ? 12 : 10}px -apple-system, Segoe UI, sans-serif`;
      const name = getSource(clip.sourceId)?.name ?? '';
      g.fillText(name.length > 28 ? `${name.slice(0, 27)}…` : name, Math.max(cx0, 0) + 4, top + (LH() >= 120 ? 12 : 8));
    }
    // Manijas para recortar
    if (selected) {
      g.fillStyle = C.handle;
      g.fillRect(cx0, top + ch / 2 - 12, 4, 24);
      g.fillRect(cx1 - 4, top + ch / 2 - 12, 4, 24);
    }
    g.globalAlpha = 1;
  };

  const drawAuto = (
    g: CanvasRenderingContext2D,
    t: Track,
    auto: AutoView,
    y: number,
    w: number,
    toX: (s: number) => number,
    spp: number,
  ) => {
    const info = targetInfo(t, auto.target);
    if (!info) return;
    const lane = laneFor(t, auto.target);
    const pts = lane?.points ?? [];
    const vy = (v: number) => y + AUTO_PAD + (1 - toUnit(v, info)) * (LH() - 1 - 2 * AUTO_PAD);
    g.fillStyle = C.autoBg;
    g.fillRect(0, y, w, LH() - 1);
    g.strokeStyle = C.auto;
    g.globalAlpha = lane?.enabled === false ? 0.4 : 1;
    g.lineWidth = 2;
    g.beginPath();
    const { viewStart } = props.current;
    for (let x = 0; x <= w; x += 3) {
      const v = valueAt(pts, viewStart + x * spp, info.def);
      if (x === 0) g.moveTo(x, vy(v));
      else g.lineTo(x, vy(v));
    }
    g.stroke();
    g.fillStyle = C.auto;
    for (const pt of pts) {
      const x = toX(pt.pos);
      if (x < -8 || x > w + 8) continue;
      g.beginPath();
      g.arc(x, vy(pt.value), 5, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    g.font = '10px -apple-system, Segoe UI, sans-serif';
    g.fillText(info.label, 6, y + LH() - 9);
  };

  // draw lee todo de props.current; estas dependencias solo deciden cuándo redibujar
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(draw, [p.project, p.viewStart, p.samplesPerPx, p.sel, p.selectedTrack, p.selectedClip, p.auto, p.laneH, p.waveZoom, p.onlyTracks]);

  // Cursor y cabezal (capa aparte, animada sin redibujar las ondas)
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const c = overlay.current;
      if (c) {
        const { project, viewStart, samplesPerPx, cursor, playing } = props.current;
        const w = width.current;
        const h = RULER_H + Math.max(1, visOf(project).length) * LH();
        const g = sizeCanvas(c, w, h);
        g.clearRect(0, 0, w, h);
        const cx = (cursor - viewStart) / samplesPerPx;
        g.fillStyle = C.cursor;
        if (cx >= 0 && cx <= w) g.fillRect(Math.round(cx) - 1, 0, 2, h);
        if (playing) {
          const px = (engine.position() - viewStart) / samplesPerPx;
          g.fillStyle = C.play;
          if (px >= 0 && px <= w) g.fillRect(Math.round(px) - 1, 0, 2, h);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  /* ---------- Gestos ---------- */

  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const sampleAtX = (x: number) => {
    const { viewStart, samplesPerPx } = props.current;
    return Math.max(0, Math.round(viewStart + x * samplesPerPx));
  };
  const laneAt = (y: number) => Math.floor((y - RULER_H) / LH());
  const clipAt = (lane: number, s: number): Clip | null => {
    const t = vis()[lane];
    if (!t) return null;
    for (let i = t.clips.length - 1; i >= 0; i--) {
      const c = t.clips[i];
      if (s >= c.position && s < clipEnd(c)) return c;
    }
    return null;
  };
  const snapThreshold = () => (props.current.snapOn ? SNAP_PX * props.current.samplesPerPx : 0);

  const cancelPending = () => {
    const gst = gesture.current;
    if (gst?.kind === 'pending') window.clearTimeout(gst.timer);
  };

  const startMove = (clip: Clip, x0: number) => {
    gesture.current = { kind: 'move', clip, x0, base: props.current.project, moved: false };
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    const pt = local(e);
    pointers.current.set(e.pointerId, pt);

    // Dos dedos: pellizcar para zoom
    if (pointers.current.size === 2) {
      cancelPending();
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', d0: Math.abs(a.x - b.x) || 1, spp0: props.current.samplesPerPx };
      return;
    }
    if (pt.y < RULER_H) {
      gesture.current = { kind: 'pan', x0: pt.x, view0: props.current.viewStart };
      return;
    }
    const lane = laneAt(pt.y);
    const track = vis()[lane];
    if (!track) return;
    const s = sampleAtX(pt.x);

    // Pista en modo automatización: tocar agrega un punto, arrastrar lo mueve, mantener lo borra
    const auto = props.current.auto;
    if (auto && auto.trackId === track.id) {
      startPointGesture(track, lane, pt);
      return;
    }
    const { selectedClip, samplesPerPx } = props.current;
    const clip = clipAt(lane, s);

    // Clip ya seleccionado: bordes = recortar, cuerpo = mover
    const sel = selectedClip ? track.clips.find((c) => c.id === selectedClip) : undefined;
    if (sel) {
      const xs = (sel.position - props.current.viewStart) / samplesPerPx;
      const xe = (clipEnd(sel) - props.current.viewStart) / samplesPerPx;
      const srcLen = getSource(sel.sourceId)?.channels[0].length ?? sel.srcEnd;
      if (Math.abs(pt.x - xs) <= EDGE_PX && pt.x <= xs + (xe - xs) / 2) {
        gesture.current = { kind: 'trim', clip: sel, edge: 'start', base: props.current.project, srcLen };
        return;
      }
      if (Math.abs(pt.x - xe) <= EDGE_PX) {
        gesture.current = { kind: 'trim', clip: sel, edge: 'end', base: props.current.project, srcLen };
        return;
      }
      if (clip?.id === sel.id) {
        startMove(sel, pt.x);
        return;
      }
    }

    // Mantener presionado un clip lo selecciona
    const timer = window.setTimeout(() => {
      const g = gesture.current;
      if (g?.kind !== 'pending' || !g.clip) return;
      navigator.vibrate?.(10);
      props.current.onSelectClip(g.clip.id);
      startMove(g.clip, g.x0);
    }, LONG_PRESS_MS);
    gesture.current = { kind: 'pending', x0: pt.x, y0: pt.y, lane, clip, timer };
  };

  /** Valor de la curva según la altura del dedo dentro de la pista. */
  const valueAtY = (lane: number, y: number, t: Track) => {
    const info = targetInfo(t, props.current.auto!.target)!;
    const top = RULER_H + lane * LH() + AUTO_PAD;
    const u = 1 - (y - top) / (LH() - 1 - 2 * AUTO_PAD);
    return fromUnit(u, info);
  };

  const startPointGesture = (track: Track, lane: number, pt: { x: number; y: number }) => {
    const P = props.current;
    const target = P.auto!.target;
    const info = targetInfo(track, target);
    if (!info) return;
    const pts = laneFor(track, target)?.points ?? [];
    const top = RULER_H + lane * LH() + AUTO_PAD;
    const h = LH() - 1 - 2 * AUTO_PAD;
    // ¿Tocó un punto existente?
    let index = -1;
    let best = POINT_HIT_PX;
    pts.forEach((q, i) => {
      const d = Math.hypot((q.pos - P.viewStart) / P.samplesPerPx - pt.x, top + (1 - toUnit(q.value, info)) * h - pt.y);
      if (d < best) {
        best = d;
        index = i;
      }
    });
    let base = P.project;
    let added = false;
    if (index < 0) {
      // Punto nuevo donde tocó
      const pos = sampleAtX(pt.x);
      const next = editLane(base, track.id, target, (l) => addPoint(l, { pos, value: valueAtY(lane, pt.y, track) }, info));
      P.onPreview(next);
      base = next;
      added = true;
      index = (laneFor(next.tracks.find((t) => t.id === track.id)!, target)?.points ?? []).findIndex((q) => q.pos === pos);
    }
    // Mantener presionado un punto (sin moverlo) lo borra
    const timer = added
      ? 0
      : window.setTimeout(() => {
          const g = gesture.current;
          if (g?.kind !== 'point' || g.moved) return;
          navigator.vibrate?.(10);
          gesture.current = null;
          props.current.onPreview(editLane(g.base, track.id, target, (l) => removePoint(l, g.index)));
          props.current.onCommit('Borrar punto');
        }, LONG_PRESS_MS);
    gesture.current = { kind: 'point', base, index, x0: pt.x, y0: pt.y, moved: false, added, timer };
  };

  const onMove = (e: React.PointerEvent) => {
    const pt = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, pt);
    const g = gesture.current;
    if (!g) return;
    const P = props.current;

    switch (g.kind) {
      case 'pinch': {
        const [a, b] = [...pointers.current.values()];
        if (!a || !b) return;
        const d = Math.abs(a.x - b.x) || 1;
        const mid = (a.x + b.x) / 2;
        const target = (g.spp0 * g.d0) / d;
        P.onZoom(target / P.samplesPerPx, sampleAtX(mid));
        return;
      }
      case 'pan':
        P.onScroll((g.x0 - pt.x) * P.samplesPerPx - (P.viewStart - g.view0));
        return;
      case 'point': {
        if (!g.moved && Math.hypot(pt.x - g.x0, pt.y - g.y0) < MOVE_TOL) return;
        g.moved = true;
        window.clearTimeout(g.timer);
        const lane = vis().findIndex((t) => t.id === P.auto?.trackId);
        const t = g.base.tracks.find((x) => x.id === P.auto?.trackId);
        const info = t && P.auto && targetInfo(t, P.auto.target);
        if (!info || !P.auto) return;
        const pos = sampleAtX(pt.x);
        const value = valueAtY(lane, pt.y, t);
        P.onPreview(editLane(g.base, t.id, P.auto.target, (l) => movePoint(l, g.index, { pos, value }, info)));
        return;
      }
      case 'pending': {
        if (Math.hypot(pt.x - g.x0, pt.y - g.y0) < MOVE_TOL) return;
        window.clearTimeout(g.timer);
        const track = vis()[g.lane];
        if (!track) return;
        gesture.current = { kind: 'select', trackId: track.id, s0: sampleAtX(g.x0) };
        onMove(e);
        return;
      }
      case 'select': {
        const s = sampleAtX(pt.x);
        P.onSelect({ trackId: g.trackId, range: [Math.min(g.s0, s), Math.max(g.s0, s)] });
        return;
      }
      case 'move': {
        if (!g.moved && Math.abs(pt.x - g.x0) < MOVE_TOL && laneAt(pt.y) === laneOf(visOf(g.base), g.clip)) return;
        g.moved = true;
        const raw = g.clip.position + (pt.x - g.x0) * P.samplesPerPx;
        const th = snapThreshold();
        const pos = th
          ? snapClipPosition(raw, clipLength(g.clip), snapCandidates(g.base, g.clip.id, P.cursor, [raw, raw + clipLength(g.clip)]), th)
          : raw;
        const vb = visOf(g.base);
        const lane = Math.max(0, Math.min(vb.length - 1, laneAt(pt.y)));
        P.onPreview(moveClip(g.base, g.clip.id, pos, vb[lane].id));
        return;
      }
      case 'trim': {
        let pos = sampleAtX(pt.x);
        const th = snapThreshold();
        if (th) pos = snap(pos, snapCandidates(g.base, g.clip.id, P.cursor, [pos]), th);
        P.onPreview(updateClip(g.base, g.clip.id, () => trimClip(g.clip, g.edge, pos, g.srcLen)));
        return;
      }
    }
  };

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    const P = props.current;
    if (g.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    const pt = local(e);
    switch (g.kind) {
      case 'pending': {
        window.clearTimeout(g.timer);
        // Toque: cursor + pista. Toca el clip seleccionado: lo mantiene; otro lugar: lo suelta.
        const track = vis()[g.lane];
        if (!g.clip || g.clip.id !== P.selectedClip) P.onSelectClip(null);
        P.onSelect(null);
        P.onCursor(sampleAtX(pt.x), track?.id ?? null);
        return;
      }
      case 'pan':
        if (Math.abs(pt.x - g.x0) < MOVE_TOL) P.onCursor(sampleAtX(pt.x), null);
        return;
      case 'point':
        window.clearTimeout(g.timer);
        if (g.added || g.moved) P.onCommit(g.added ? 'Agregar punto' : 'Mover punto');
        return;
      case 'select': {
        const s = sampleAtX(pt.x);
        P.onCursor(Math.min(g.s0, s), g.trackId);
        return;
      }
      case 'move':
        P.onCommit('Mover clip');
        return;
      case 'trim':
        P.onCommit('Recortar clip');
        return;
    }
  };

  const onCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    cancelPending();
    const g = gesture.current;
    gesture.current = null;
    if (g?.kind === 'point') window.clearTimeout(g.timer);
    if (g?.kind === 'move' || g?.kind === 'trim' || g?.kind === 'point') props.current.onCommit('Editar');
  };

  // Rueda: desplazar; Ctrl/⌘ + rueda (o pellizco en trackpad): zoom
  useEffect(() => {
    const el = wrap.current!;
    const onWheel = (e: WheelEvent) => {
      const P = props.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        P.onZoom(Math.exp(e.deltaY * 0.01), sampleAtX(e.clientX - r.left));
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        e.preventDefault();
        P.onScroll((e.shiftKey ? e.deltaY : e.deltaX) * P.samplesPerPx);
      }
      // Rueda vertical sin modificadores: deja desplazar la página
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div className="timeline">
      <div className="tl-heads" style={{ height }}>
        <div className="tl-corner" style={{ height: RULER_H }} />
        {vis().map((t) => (
          <div
            key={t.id}
            className={`tl-head${t.id === p.selectedTrack ? ' on' : ''}`}
            style={{ height: LH(), ...(t.group ? { borderLeft: `4px solid ${groupColor(t.group)}` } : {}) }}
            onClick={() => p.onSelectTrack(t.id)}
          >
            {t.group && (
              <span className="tl-group" style={{ color: groupColor(t.group) }} title={t.group}>
                {t.group}
              </span>
            )}
            <span className="tl-name" title={t.name}>
              {t.name}
            </span>
            <span className="tl-ms">
              <button
                className={t.mute ? 'm on' : 'm'}
                aria-label={`Silenciar ${t.name}`}
                aria-pressed={t.mute}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onTrackPatch(t.id, { mute: !t.mute }, t.mute ? 'Activar pista' : 'Silenciar pista');
                }}
              >
                M
              </button>
              <button
                className={p.auto?.trackId === t.id ? 'a on' : 'a'}
                aria-label={`Automatización ${t.name}`}
                aria-pressed={p.auto?.trackId === t.id}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onToggleAuto(t.id);
                }}
              >
                〽
              </button>
              <button
                className={t.solo ? 's on' : 's'}
                aria-label={`Solo ${t.name}`}
                aria-pressed={t.solo}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onTrackPatch(t.id, { solo: !t.solo }, t.solo ? 'Quitar solo' : 'Solo');
                }}
              >
                S
              </button>
            </span>
          </div>
        ))}
      </div>
      <div
        ref={wrap}
        className="tl-lanes"
        style={{ height }}
        data-testid="timeline"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        <canvas ref={canvas} />
        <canvas ref={overlay} className="overlay" />
      </div>
    </div>
  );
}

const laneOf = (tracks: Track[], clip: Clip) => tracks.findIndex((t) => t.clips.some((c) => c.id === clip.id));
