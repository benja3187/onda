/**
 * Automix PURO: ordenar canciones, planificar transiciones alineadas a frases y
 * armar el proyecto (clips + efectos + automatización normales, todo editable).
 *
 * Las canciones se alternan en dos pistas ("Automix A" y "Automix B") para que
 * se puedan superponer durante las transiciones.
 */
import { newId } from '../audio/timeline';
import { Analysis, camelotCompatible } from './analysis';
import { Effect, Project, Track, newClip, newTrack } from '../project/model';
import { newEffect } from '../project/effects';
import { AutoLane, AutoPoint } from '../project/automation';

export type Style = 'crossfade' | 'eqswap' | 'cut' | 'echo' | 'novoz';

export const STYLES: Record<Style, string> = {
  crossfade: 'Crossfade',
  eqswap: 'Intercambio de graves (EQ)',
  cut: 'Corte en el beat',
  echo: 'Salida con eco',
  novoz: 'Sin voz (stems)',
};

/** Estilos que necesitan la versión instrumental de la canción que sale. */
export const needsInstrumental = (s: Style) => s === 'novoz';

export interface Song {
  /** Id del source original. */
  id: string;
  name: string;
  analysis: Analysis;
  /** Source con la versión instrumental (stems sin voz, alineada muestra a muestra con el original). */
  instrumental?: string;
}

export interface MixOptions {
  /** Largo de la transición en compases (se alinea a frases de 8). */
  bars: 4 | 8 | 16;
  /** Diferencia máxima de tempo para ajustar (0,08 = 8 %). Más que eso: corte en el beat. */
  maxTempoDiff: number;
  style: Style;
  /** Estilo por transición (índice de la canción que sale), para regenerar una sola. */
  styleOverrides?: Record<number, Style>;
  /** Sonoridad objetivo (LUFS) para igualar las canciones; null = no tocar. */
  targetLufs: number | null;
}

export const DEFAULT_OPTIONS: MixOptions = { bars: 8, maxTempoDiff: 0.08, style: 'eqswap', targetLufs: -14 };

export interface Placement {
  songId: string;
  /** 0 o 1: pista A o B. */
  lane: number;
  /** Inicio del clip en la línea de tiempo (muestras). */
  position: number;
  /** Factor de tempo: la canción ajustada dura length / rate. 1 = sin cambio. */
  rate: number;
  /** Hasta dónde suena (muestras de la canción ya ajustada). */
  end: number;
  gainDb: number;
}

export interface Transition {
  from: number;
  to: number;
  style: Style;
  /** Inicio y fin en la línea de tiempo (muestras). */
  start: number;
  end: number;
  bars: number;
  keyOk: boolean;
  tempoOk: boolean;
  notes: string[];
}

export interface MixPlan {
  bpm: number;
  placements: Placement[];
  transitions: Transition[];
  length: number;
}

/** Factor para llevar `bpm` a `target`, contemplando doble y mitad de tempo. */
export function tempoRate(bpm: number, target: number): number {
  const options = [bpm, bpm * 2, bpm / 2];
  const best = options.reduce((a, b) => (Math.abs(Math.log(target / b)) < Math.abs(Math.log(target / a)) ? b : a));
  return target / best;
}

const meanEnergy = (a: Analysis) => (a.energy.length ? a.energy.reduce((x, y) => x + y, 0) / a.energy.length : 0);

/**
 * Orden automático (editable): empieza por la primera y elige cada vez la que mejor
 * sigue: tonalidad compatible, tempo parecido y energía que no cae.
 */
export function autoOrder(songs: Song[]): Song[] {
  if (songs.length < 3) return [...songs];
  const left = songs.slice(1);
  const out = [songs[0]];
  while (left.length) {
    const cur = out[out.length - 1].analysis;
    let bi = 0;
    let bc = Infinity;
    left.forEach((s, i) => {
      const a = s.analysis;
      const key = camelotCompatible(cur.camelot, a.camelot) ? 0 : 2;
      const tempo = Math.abs(Math.log(tempoRate(a.bpm, cur.bpm))) * 12;
      const energy = meanEnergy(a) < meanEnergy(cur) - 0.05 ? 0.5 : 0;
      const c = key + tempo + energy;
      if (c < bc) {
        bc = c;
        bi = i;
      }
    });
    out.push(left.splice(bi, 1)[0]);
  }
  return out;
}

/** Planifica el mix: tempo común (el de la primera canción), posiciones y transiciones en frases. */
export function planMix(songs: Song[], opt: MixOptions): MixPlan {
  if (!songs.length) return { bpm: 0, placements: [], transitions: [], length: 0 };
  const bpm = songs[0].analysis.bpm;
  const placements: Placement[] = [];
  const transitions: Transition[] = [];

  const rateOf = (a: Analysis) => {
    const r = tempoRate(a.bpm, bpm);
    return Math.abs(r - 1) <= opt.maxTempoDiff ? (Math.abs(r - 1) < 0.002 ? 1 : r) : 1;
  };
  const gainOf = (a: Analysis) =>
    opt.targetLufs == null ? 0 : Math.max(-12, Math.min(6, Math.round((opt.targetLufs - a.lufs) * 10) / 10));

  let position = 0;
  for (let i = 0; i < songs.length; i++) {
    const a = songs[i].analysis;
    const rate = rateOf(a);
    placements.push({ songId: songs[i].id, lane: i % 2, position, rate, end: Math.round(a.length / rate), gainDb: gainOf(a) });
    if (i === songs.length - 1) break;

    // ---- Transición de i a i+1 ----
    const b = songs[i + 1].analysis;
    const rb = rateOf(b);
    const tempoOk = Math.abs(tempoRate(b.bpm, bpm) - 1) <= opt.maxTempoDiff;
    const keyOk = camelotCompatible(a.camelot, b.camelot);
    let style = opt.styleOverrides?.[i] ?? opt.style;
    const notes: string[] = [];
    if (!tempoOk && style !== 'cut' && style !== 'echo') {
      style = 'cut';
      notes.push(`Tempo muy distinto (${a.bpm.toFixed(1)} → ${b.bpm.toFixed(1)} BPM): corte en el beat`);
    }
    let bars: number = style === 'cut' ? 0 : style === 'echo' ? 1 : opt.bars;
    if (!keyOk && (style === 'crossfade' || style === 'eqswap' || style === 'novoz') && bars > 4) {
      bars = 4;
      notes.push(`Tonalidades poco compatibles (${a.camelot} → ${b.camelot}): transición corta`);
    }

    // Compás de la canción A en la línea de tiempo (ya ajustada al tempo común)
    const barA = (a.beatLen * 4) / rate;
    const downA = position + a.firstDownbeat / rate;
    const endA = position + a.length / rate;
    const lenT = bars * barA;
    // Último inicio de frase (cada 8 compases) en el que la transición todavía cabe
    const phrase = 8 * barA;
    let start = downA + Math.floor((endA - lenT - downA) / phrase) * phrase;
    // Si la canción es muy corta para frases de 8, usar el último compás posible
    if (start <= downA + barA) start = downA + Math.max(1, Math.floor((endA - lenT - downA) / barA)) * barA;
    // La transición no puede empezar antes de que termine la anterior de esta canción
    // (en "sin voz", la voz de A se va un compás antes: también tiene que caber)
    const prevEnd = (transitions.length ? transitions[transitions.length - 1].end : 0) + (style === 'novoz' ? barA : 0);
    while (start < prevEnd + barA && start + barA + lenT <= endA) start += barA;
    const end = start + lenT;
    if (style === 'novoz' && !songs[i].instrumental) notes.push('Sin stems de esta canción: la voz se atenúa con EQ en vez de quitarse');
    // B entra con su primer downbeat justo en el inicio de la transición
    const posB = Math.round(start - b.firstDownbeat / rb);
    if (posB < position) notes.push('La canción entrante tiene una intro larga: empieza antes de lo ideal');

    // A suena hasta el final de la transición (en corte y eco, hasta el inicio)
    const cutAt = style === 'cut' || style === 'echo' ? start : end;
    placements[i].end = Math.round(Math.min(placements[i].end, cutAt - position));
    transitions.push({ from: i, to: i + 1, style, start: Math.round(start), end: Math.round(end), bars, keyOk, tempoOk, notes });
    position = Math.max(position, posB);
  }
  const lastP = placements[placements.length - 1];
  return { bpm, placements, transitions, length: lastP.position + lastP.end };
}

/* ---------- Armar el proyecto ---------- */

const vol = (pos: number, value: number): AutoPoint => ({ pos: Math.max(0, Math.round(pos)), value });

/**
 * Proyecto con el mix: dos pistas, clips (con el source ya ajustado de tempo),
 * efectos neutros (EQ y delay) y automatización por transición. Agrega un
 * marcador en cada transición. `sourceFor` da el source a usar por cada source
 * original (canción o su instrumental; el ajustado si rate ≠ 1) y su largo.
 *
 * "Sin voz": un compás antes de la transición, el clip de A sigue con su
 * instrumental (mismo punto de la canción, así que no se nota el corte) y luego
 * sale como en el intercambio de graves. Así nunca suenan dos voces a la vez.
 * Sin instrumental, la voz de A se atenúa con los medios del EQ.
 */
export function buildMixProject(
  base: Project,
  songs: Song[],
  plan: MixPlan,
  sourceFor: (sourceId: string) => { sourceId: string; length: number },
): Project {
  const lanes = [0, 1].map((i) => ({
    track: newTrack(i === 0 ? 'Automix A' : 'Automix B', [], 'audio'),
    vol: [] as AutoPoint[],
    low: [] as AutoPoint[],
    mid: [] as AutoPoint[],
    echo: [] as AutoPoint[],
  }));
  const needEq = plan.transitions.some((t) => t.style === 'eqswap' || t.style === 'novoz');
  const bar = (60 / Math.max(1, plan.bpm)) * 4 * base.sampleRate;
  // Dónde pasa cada canción a su instrumental (posición en la línea de tiempo)
  const instAt = new Map<number, number>();
  for (const t of plan.transitions) if (t.style === 'novoz' && songs[t.from].instrumental) instAt.set(t.from, Math.round(t.start - bar));
  const needEcho = plan.transitions.some((t) => t.style === 'echo');
  const eqs = lanes.map(() => newEffect('eq3'));
  const delays = lanes.map(() => {
    const d = newEffect('delay');
    return { ...d, params: { ...d.params, time: Math.round(60000 / Math.max(1, plan.bpm)), feedback: 45, mix: 0 } } as Effect;
  });

  for (const [i, p] of plan.placements.entries()) {
    const s = sourceFor(p.songId);
    const end = Math.max(1, Math.min(s.length, p.end));
    const pos = Math.max(0, Math.round(p.position));
    const at = instAt.get(i);
    const cut = at == null ? end : Math.max(1, Math.min(end - 1, at - pos));
    const X = 256; // ~5 ms de fundido cruzado entre la versión con voz y la instrumental
    const clip = { ...newClip(s.sourceId, 0, cut, pos), gain: p.gainDb, fadeOut: Math.min(cut, at == null ? 64 : X) };
    lanes[i % 2].track.clips.push(clip);
    if (at != null && cut < end) {
      const inst = sourceFor(songs[i].instrumental!);
      const iend = Math.min(end, inst.length);
      if (iend > cut)
        lanes[i % 2].track.clips.push({ ...newClip(inst.sourceId, cut, iend, pos + cut), gain: p.gainDb, fadeIn: X, fadeOut: Math.min(iend - cut, 64) });
    }
  }

  for (const t of plan.transitions) {
    const A = lanes[t.from % 2];
    const B = lanes[t.to % 2];
    const { start, end } = t;
    const mid = (start + end) / 2;
    switch (t.style) {
      case 'crossfade':
        A.vol.push(vol(start, 0), vol(mid, -3), vol(end, -60));
        B.vol.push(vol(start, -60), vol(mid, -3), vol(end, 0));
        break;
      case 'eqswap':
        // B entra sin graves; a la mitad se intercambian los graves; luego sale A
        B.vol.push(vol(start, -60), vol(mid, 0));
        B.low.push(vol(start - 1, 0), vol(start, -15), vol(mid - 1, -15), vol(mid, 0));
        A.low.push(vol(mid - 1, 0), vol(mid, -15), vol(end, -15), vol(end + 1, 0));
        A.vol.push(vol(mid, 0), vol(end, -60));
        break;
      case 'cut':
        B.vol.push(vol(start - 1, -60), vol(start, 0));
        A.vol.push(vol(start - 1, 0), vol(start, -60));
        break;
      case 'novoz':
        // Como el intercambio de graves; sin instrumental, además bajan los medios (la voz) de A
        B.vol.push(vol(start, -60), vol(mid, 0));
        B.low.push(vol(start - 1, 0), vol(start, -15), vol(mid - 1, -15), vol(mid, 0));
        A.low.push(vol(mid - 1, 0), vol(mid, -15), vol(end, -15), vol(end + 1, 0));
        A.vol.push(vol(mid, 0), vol(end, -60));
        if (!instAt.has(t.from)) A.mid.push(vol(start - bar, 0), vol(start, -12), vol(end, -12), vol(end + 1, 0));
        break;
      case 'echo': {
        // El eco de A sube en el último compás y su cola sigue sonando cuando entra B
        A.echo.push(vol(start - bar, 0), vol(start, 70), vol(start + 4 * bar, 70), vol(start + 4 * bar + 1, 0));
        B.vol.push(vol(start - 1, -60), vol(start, 0));
        break;
      }
    }
  }

  const tracks: Track[] = lanes.map((l, i) => {
    const effects: Effect[] = [];
    const automation: AutoLane[] = [];
    const sorted = (pts: AutoPoint[]) => [...pts].sort((a, b) => a.pos - b.pos);
    if (l.vol.length) automation.push({ id: newId('auto'), target: { kind: 'volume' }, points: sorted(l.vol), enabled: true });
    if (needEq) {
      effects.push(eqs[i]);
      if (l.low.length)
        automation.push({ id: newId('auto'), target: { kind: 'fx', effectId: eqs[i].id, param: 'low' }, points: sorted(l.low), enabled: true });
      if (l.mid.length)
        automation.push({ id: newId('auto'), target: { kind: 'fx', effectId: eqs[i].id, param: 'mid' }, points: sorted(l.mid), enabled: true });
    }
    if (needEcho) {
      effects.push(delays[i]);
      if (l.echo.length)
        automation.push({ id: newId('auto'), target: { kind: 'fx', effectId: delays[i].id, param: 'mix' }, points: sorted(l.echo), enabled: true });
    }
    return { ...l.track, effects, automation };
  });

  const markers = plan.transitions.map((t) => ({
    id: newId('mk'),
    name: `${songs[t.from].name.slice(0, 14)} → ${songs[t.to].name.slice(0, 14)}`,
    position: t.start,
  }));
  // Grilla de beats del mix (para el imán): el primer downbeat de la primera canción
  const a0 = songs[0]?.analysis;
  const first = plan.placements[0];
  const bar0 = a0 ? (a0.beatLen * 4) / first.rate : 0;
  const grid = a0 ? { bpm: plan.bpm, offset: Math.round((((first.position + a0.firstDownbeat / first.rate) % bar0) + bar0) % bar0) } : base.grid;
  return { ...base, tracks, markers, grid };
}

/**
 * Versión instrumental a partir de stems: suma todos menos la voz.
 * Los stems pueden diferir en unas muestras de largo; se usa `length`.
 */
export function instrumentalFrom(stems: { nombre: string; channels: Float32Array[] }[], length: number): Float32Array[] {
  const resto = stems.filter((s) => !/^voz|vocals?$/i.test(s.nombre));
  const nch = Math.max(1, ...resto.map((s) => s.channels.length));
  const out = Array.from({ length: nch }, () => new Float32Array(length));
  for (const s of resto)
    for (let c = 0; c < nch; c++) {
      const src = s.channels[Math.min(c, s.channels.length - 1)];
      const o = out[c];
      const n = Math.min(length, src.length);
      for (let i = 0; i < n; i++) o[i] += src[i];
    }
  return out;
}
