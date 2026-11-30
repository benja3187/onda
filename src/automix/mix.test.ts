import { describe, expect, it } from 'vitest';
import { Analysis } from './analysis';
import { DEFAULT_OPTIONS, Song, autoOrder, buildMixProject, instrumentalFrom, planMix, tempoRate } from './mix';
import { emptyProject } from '../project/model';
import { valueAt } from '../project/automation';

const SR = 1000; // frecuencia de juguete: 1 muestra = 1 ms

function song(id: string, bpm: number, seconds: number, extra: Partial<Analysis> = {}): Song {
  const beatLen = (60 / bpm) * SR;
  return {
    id,
    name: id,
    analysis: {
      v: 1,
      bpm,
      firstBeat: 100,
      firstDownbeat: 100,
      beatLen,
      key: '',
      camelot: '8A',
      lufs: -10,
      energy: Array(Math.floor((seconds * SR) / (beatLen * 4))).fill(0.8),
      introBars: 0,
      outroBars: 0,
      length: seconds * SR,
      sampleRate: SR,
      ...extra,
    },
  };
}

/** Downbeats de la canción i en la línea de tiempo según el plan. */
const downbeats = (s: Song, pos: number, rate: number) => {
  const a = s.analysis;
  const out: number[] = [];
  for (let t = a.firstDownbeat; t < a.length; t += a.beatLen * 4) out.push(pos + t / rate);
  return out;
};

describe('tempo', () => {
  it('contempla doble y mitad de tempo', () => {
    expect(tempoRate(126, 128)).toBeCloseTo(128 / 126);
    expect(tempoRate(64, 128)).toBeCloseTo(1);
    expect(tempoRate(170, 85)).toBeCloseTo(1);
  });
});

describe('planMix', () => {
  const songs = [song('a', 120, 180), song('b', 124, 200), song('c', 118, 150)];

  it('cada transición empieza en un downbeat de A que es inicio de frase, y B entra en su downbeat', () => {
    const plan = planMix(songs, DEFAULT_OPTIONS);
    expect(plan.transitions).toHaveLength(2);
    for (const t of plan.transitions) {
      const pa = plan.placements[t.from];
      const pb = plan.placements[t.to];
      const da = downbeats(songs[t.from], pa.position, pa.rate);
      const db = downbeats(songs[t.to], pb.position, pb.rate);
      // Inicio de frase de A: múltiplo de 8 compases desde su primer downbeat
      const idxA = da.findIndex((x) => Math.abs(x - t.start) < 1);
      expect(idxA).toBeGreaterThan(0);
      expect(idxA % 8).toBe(0);
      // B entra con su primer downbeat en el mismo instante
      expect(Math.abs(db[0] - t.start)).toBeLessThan(1);
      // Durante la transición, los downbeats de A y B coinciden (mismo tempo después del ajuste)
      for (let k = 1; k < t.bars; k++) {
        expect(Math.abs(da[idxA + k] - db[k])).toBeLessThan(1);
      }
      expect(t.end - t.start).toBeCloseTo(t.bars * 4 * (60 / plan.bpm) * SR, 0);
    }
  });

  it('ajusta el tempo al de la primera canción y no corta antes de tiempo', () => {
    const plan = planMix(songs, DEFAULT_OPTIONS);
    expect(plan.placements[1].rate).toBeCloseTo(120 / 124);
    expect(plan.placements[0].rate).toBe(1);
    // A suena hasta el final de la transición
    const t = plan.transitions[0];
    expect(plan.placements[0].position + plan.placements[0].end).toBe(t.end);
  });

  it('tempo muy distinto → corte en el beat; tonalidad incompatible → transición corta', () => {
    const plan = planMix([song('a', 120, 120), song('b', 150, 120, { camelot: '3B' })], DEFAULT_OPTIONS);
    expect(plan.transitions[0].style).toBe('cut');
    expect(plan.placements[1].rate).toBe(1);
    expect(plan.transitions[0].notes.join()).toMatch(/Tempo muy distinto/);
    const plan2 = planMix([song('a', 120, 120), song('b', 121, 120, { camelot: '3B' })], { ...DEFAULT_OPTIONS, bars: 16 });
    expect(plan2.transitions[0].bars).toBe(4);
    expect(plan2.transitions[0].keyOk).toBe(false);
  });

  it('iguala la sonoridad hacia el objetivo', () => {
    const plan = planMix([song('a', 120, 60, { lufs: -8 }), song('b', 120, 60, { lufs: -20 })], DEFAULT_OPTIONS);
    expect(plan.placements.map((p) => p.gainDb)).toEqual([-6, 6]);
  });

  it('estilo por transición (regenerar una sola)', () => {
    const plan = planMix(songs, { ...DEFAULT_OPTIONS, style: 'crossfade', styleOverrides: { 1: 'echo' } });
    expect(plan.transitions.map((t) => t.style)).toEqual(['crossfade', 'echo']);
  });
});

describe('autoOrder', () => {
  it('prefiere tonalidad compatible y tempo cercano', () => {
    const s = [
      song('inicio', 120, 60, { camelot: '8A' }),
      song('lejos', 140, 60, { camelot: '2B' }),
      song('vecina', 122, 60, { camelot: '9A' }),
      song('relativa', 121, 60, { camelot: '9B' }),
    ];
    expect(autoOrder(s).map((x) => x.id)).toEqual(['inicio', 'vecina', 'relativa', 'lejos']);
  });
});

describe('buildMixProject', () => {
  const songs = [song('a', 120, 120), song('b', 120, 120), song('c', 120, 120)];
  const src = (id: string) => ({ sourceId: `src-${id}`, length: 120 * SR });

  it('dos pistas alternadas, marcadores y curvas de volumen coherentes (crossfade)', () => {
    const plan = planMix(songs, { ...DEFAULT_OPTIONS, style: 'crossfade' });
    const p = buildMixProject(emptyProject('mix', SR), songs, plan, src);
    expect(p.tracks.map((t) => t.clips.length)).toEqual([2, 1]);
    expect(p.markers).toHaveLength(2);
    const t = plan.transitions[0];
    const va = p.tracks[0].automation!.find((l) => l.target.kind === 'volume')!.points;
    const vb = p.tracks[1].automation!.find((l) => l.target.kind === 'volume')!.points;
    expect(valueAt(va, t.start - 10, 0)).toBe(0);
    expect(valueAt(va, t.end, 0)).toBe(-60);
    expect(valueAt(vb, t.start - 10, 0)).toBe(-60);
    expect(valueAt(vb, t.end + 10, 0)).toBe(0);
    // La 3.ª canción vuelve a la pista A: entra con volumen
    const t2 = plan.transitions[1];
    expect(valueAt(va, t2.end + 10, 0)).toBe(0);
  });

  it('intercambio de graves: EQ en ambas pistas con la curva de graves', () => {
    const plan = planMix(songs.slice(0, 2), DEFAULT_OPTIONS);
    const p = buildMixProject(emptyProject('mix', SR), songs, plan, src);
    const t = plan.transitions[0];
    const eqB = p.tracks[1].effects.find((e) => e.type === 'eq3')!;
    const lowB = p.tracks[1].automation!.find((l) => l.target.kind === 'fx' && l.target.effectId === eqB.id)!.points;
    expect(valueAt(lowB, t.start + 1, 0)).toBe(-15);
    expect(valueAt(lowB, t.end, 0)).toBe(0);
  });

  it('salida con eco: delay a tempo y A termina en el inicio de la transición', () => {
    const plan = planMix(songs.slice(0, 2), { ...DEFAULT_OPTIONS, style: 'echo' });
    const p = buildMixProject(emptyProject('mix', SR), songs, plan, src);
    const d = p.tracks[0].effects.find((e) => e.type === 'delay')!;
    expect(d.params.time).toBe(500);
    const clipA = p.tracks[0].clips[0];
    expect(clipA.position + (clipA.srcEnd - clipA.srcStart)).toBe(plan.transitions[0].start);
  });

  it('sin voz: A pasa a su instrumental un compás antes, en el mismo punto de la canción', () => {
    const withInst = songs.slice(0, 2).map((x) => ({ ...x, instrumental: `inst-${x.id}` }));
    const plan = planMix(withInst, { ...DEFAULT_OPTIONS, style: 'novoz' });
    expect(plan.transitions[0].style).toBe('novoz');
    expect(plan.transitions[0].notes).toEqual([]);
    const p = buildMixProject(emptyProject('mix', SR), withInst, plan, src);
    const t = plan.transitions[0];
    const bar = 4 * 500;
    const [voz, inst] = p.tracks[0].clips;
    expect(voz.sourceId).toBe('src-a');
    expect(inst.sourceId).toBe('src-inst-a');
    // Corte un compás antes de la transición; el instrumental sigue desde la misma muestra
    expect(voz.position + voz.srcEnd).toBe(t.start - bar);
    expect(inst.position).toBe(t.start - bar);
    expect(inst.srcStart).toBe(voz.srcEnd);
    expect(inst.position + inst.srcEnd - inst.srcStart).toBe(t.end);
    // Fundido cruzado corto entre ambas versiones
    expect(voz.fadeOut).toBe(inst.fadeIn);
    expect(voz.fadeOut).toBeGreaterThan(0);
    // Volumen: A sale y B entra como en el intercambio de graves; no se tocan los medios
    const va = p.tracks[0].automation!.find((l) => l.target.kind === 'volume')!.points;
    expect(valueAt(va, t.end, 0)).toBe(-60);
    expect(p.tracks[0].automation!.some((l) => l.target.kind === 'fx' && l.target.param === 'mid')).toBe(false);
    // B (la última) no se divide
    expect(p.tracks[1].clips).toHaveLength(1);
  });

  it('sin voz sin stems: la voz de A se atenúa con los medios del EQ y se avisa', () => {
    const plan = planMix(songs.slice(0, 2), { ...DEFAULT_OPTIONS, style: 'novoz' });
    expect(plan.transitions[0].notes.join()).toMatch(/Sin stems/);
    const p = buildMixProject(emptyProject('mix', SR), songs, plan, src);
    const t = plan.transitions[0];
    expect(p.tracks[0].clips).toHaveLength(1);
    const mid = p.tracks[0].automation!.find((l) => l.target.kind === 'fx' && l.target.param === 'mid')!.points;
    expect(valueAt(mid, t.start - 3000, 0)).toBe(0);
    expect(valueAt(mid, t.start + 10, 0)).toBe(-12);
  });
});

describe('instrumentalFrom', () => {
  it('suma todos los stems menos la voz, con el largo pedido', () => {
    const st = (nombre: string, v: number, n = 5) => ({ nombre, channels: [new Float32Array(n).fill(v), new Float32Array(n).fill(v * 2)] });
    const out = instrumentalFrom([st('Voz', 9), st('Batería', 0.1), st('Bajo', 0.2, 3), st('Otros', 0.3)], 4);
    expect(out).toHaveLength(2);
    expect(Array.from(out[0]).map((x) => +x.toFixed(3))).toEqual([0.6, 0.6, 0.6, 0.4]);
    expect(out[1][0]).toBeCloseTo(1.2);
  });
});
