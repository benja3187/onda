/**
 * Automatización: curvas de puntos (posición en muestras, valor) para el
 * volumen, el paneo o un parámetro de efecto de una pista. PURO y con tests.
 */
import { newId } from '../audio/timeline';
import { EFFECTS, EffectType, paramDef } from './effects';
import { Project, Track } from './model';

export type AutoTarget = { kind: 'volume' } | { kind: 'pan' } | { kind: 'fx'; effectId: string; param: string };

export interface AutoPoint {
  pos: number;
  value: number;
}

export interface AutoLane {
  id: string;
  target: AutoTarget;
  /** Ordenados por posición. */
  points: AutoPoint[];
  enabled: boolean;
}

export const targetKey = (t: AutoTarget) => (t.kind === 'fx' ? `fx:${t.effectId}:${t.param}` : t.kind);

export interface TargetInfo {
  label: string;
  min: number;
  max: number;
  def: number;
  unit: string;
  log: boolean;
}

/** Rango y nombre de lo que se automatiza (null si el efecto ya no existe). */
export function targetInfo(track: Track, t: AutoTarget): TargetInfo | null {
  if (t.kind === 'volume') return { label: 'Volumen', min: -60, max: 6, def: 0, unit: 'dB', log: false };
  if (t.kind === 'pan') return { label: 'Paneo', min: -1, max: 1, def: 0, unit: '', log: false };
  const fx = track.effects.find((e) => e.id === t.effectId);
  const d = fx && paramDef(fx.type, t.param);
  if (!fx || !d) return null;
  return {
    label: `${EFFECTS[fx.type as EffectType].name} · ${d.label}`,
    min: d.min,
    max: d.max,
    def: fx.params[t.param] ?? d.def,
    unit: d.unit,
    log: !!d.log,
  };
}

/** Todo lo que se puede automatizar en una pista. */
export function automatableTargets(track: Track): AutoTarget[] {
  const out: AutoTarget[] = [{ kind: 'volume' }, { kind: 'pan' }];
  for (const e of track.effects) {
    for (const p of EFFECTS[e.type as EffectType]?.params ?? []) {
      if (p.auto) out.push({ kind: 'fx', effectId: e.id, param: p.key });
    }
  }
  return out;
}

/** Valor de la curva en `pos` (interpolación lineal; fuera de los puntos, el valor del extremo). */
export function valueAt(points: AutoPoint[], pos: number, def: number): number {
  if (!points.length) return def;
  if (pos <= points[0].pos) return points[0].value;
  const last = points[points.length - 1];
  if (pos >= last.pos) return last.value;
  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    if (pos <= b.pos) {
      const a = points[i - 1];
      const x = b.pos === a.pos ? 1 : (pos - a.pos) / (b.pos - a.pos);
      return a.value + (b.value - a.value) * x;
    }
  }
  return last.value;
}

/** Evento a programar en un AudioParam: en `at` (muestras desde `from`) llegar a `value`. */
export interface AutoEvent {
  at: number;
  value: number;
  /** false = fijar el valor (primer evento); true = rampa lineal desde el anterior. */
  ramp: boolean;
}

/** Eventos para reproducir [from, to): valor inicial y rampas a cada punto dentro del rango. */
export function autoEvents(points: AutoPoint[], from: number, to: number, def: number): AutoEvent[] {
  const ev: AutoEvent[] = [{ at: 0, value: valueAt(points, from, def), ramp: false }];
  for (const p of points) {
    if (p.pos <= from) continue;
    if (p.pos >= to) {
      // Llegar al valor que corresponde en el final (la rampa sigue hacia el próximo punto)
      ev.push({ at: to - from, value: valueAt(points, to, def), ramp: true });
      break;
    }
    ev.push({ at: p.pos - from, value: p.value, ramp: true });
  }
  return ev;
}

/* ---------- Edición ---------- */

const sortPts = (pts: AutoPoint[]) => [...pts].sort((a, b) => a.pos - b.pos);
const clampV = (v: number, info: TargetInfo) => Math.max(info.min, Math.min(info.max, v));

export const laneFor = (t: Track, target: AutoTarget) =>
  (t.automation ?? []).find((l) => targetKey(l.target) === targetKey(target));

/** Aplica `fn` a la curva de `target` en la pista (la crea si no existe). */
export function editLane(p: Project, trackId: string, target: AutoTarget, fn: (l: AutoLane) => AutoLane): Project {
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (t.id !== trackId) return t;
      const lanes = t.automation ?? [];
      const cur = laneFor(t, target) ?? { id: newId('auto'), target, points: [], enabled: true };
      const next = fn(cur);
      const rest = lanes.filter((l) => l.id !== cur.id);
      return { ...t, automation: next.points.length || next.enabled !== cur.enabled ? [...rest, next] : rest };
    }),
  };
}

export const addPoint = (l: AutoLane, pt: AutoPoint, info: TargetInfo): AutoLane => ({
  ...l,
  points: sortPts([...l.points, { pos: Math.max(0, Math.round(pt.pos)), value: clampV(pt.value, info) }]),
});

export const movePoint = (l: AutoLane, index: number, pt: AutoPoint, info: TargetInfo): AutoLane => ({
  ...l,
  points: sortPts(
    l.points.map((q, i) => (i === index ? { pos: Math.max(0, Math.round(pt.pos)), value: clampV(pt.value, info) } : q)),
  ),
});

export const removePoint = (l: AutoLane, index: number): AutoLane => ({ ...l, points: l.points.filter((_, i) => i !== index) });

/** Curvas activas y con puntos (las que de verdad mandan sobre el valor fijo). */
export function activeLanes(t: Track): AutoLane[] {
  return (t.automation ?? []).filter((l) => l.enabled && l.points.length > 0 && targetInfo(t, l.target));
}

/** Quita curvas de efectos que ya no existen (al borrar un efecto). */
export function pruneLanes(t: Track): Track {
  const lanes = t.automation ?? [];
  const keep = lanes.filter((l) => l.target.kind !== 'fx' || t.effects.some((e) => e.id === (l.target as { effectId: string }).effectId));
  return keep.length === lanes.length ? t : { ...t, automation: keep };
}

/**
 * Valor en el dominio de la curva ↔ posición vertical 0..1 (para dibujar/editar).
 * Frecuencias en escala log; volumen en dB tal cual.
 */
export function toUnit(v: number, info: TargetInfo): number {
  if (info.log) return Math.log(v / info.min) / Math.log(info.max / info.min);
  return (v - info.min) / (info.max - info.min);
}
export function fromUnit(u: number, info: TargetInfo): number {
  const x = Math.max(0, Math.min(1, u));
  if (info.log) return info.min * Math.pow(info.max / info.min, x);
  return info.min + (info.max - info.min) * x;
}
