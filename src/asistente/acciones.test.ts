import { describe, expect, it } from 'vitest';
import { Deps, aplicarAcciones, buscarPistas, contextoProyecto } from './acciones';
import { Project, emptyProject, newClip, newTrack } from '../project/model';

const SR = 1000;

function proyecto(): Project {
  const p = emptyProject('prueba', SR);
  return {
    ...p,
    tracks: [
      newTrack('Tema de fondo', [newClip('s1', 0, 10_000, 0)]),
      newTrack('Voz', [newClip('s2', 0, 4000, 1000), newClip('s3', 0, 2000, 6000)]),
      newTrack('SFX', [], 'sfx'),
    ],
  };
}

const deps = (extra: Partial<Deps> = {}): Deps => ({
  selectedTrackId: null,
  ducking: (p) => ({ ...p, name: 'con ducking' }),
  procesar: async (p, id, proceso) => ({
    ...p,
    tracks: p.tracks.map((t) => (t.id === id ? { ...t, name: `${t.name} (${proceso})` } : t)),
  }),
  ...extra,
});

describe('buscarPistas', () => {
  const p = proyecto();
  it('por nombre sin tildes, parcial, sinónimo, todas y elegida', () => {
    expect(buscarPistas(p, 'voz', null).map((t) => t.name)).toEqual(['Voz']);
    expect(buscarPistas(p, 'la pista de VOZ', null).map((t) => t.name)).toEqual(['Voz']);
    expect(buscarPistas(p, 'tema', null).map((t) => t.name)).toEqual(['Tema de fondo']);
    expect(buscarPistas(p, 'la música', null).map((t) => t.name)).toEqual(['Tema de fondo']);
    expect(buscarPistas(p, 'todas', null)).toHaveLength(3);
    expect(buscarPistas(p, 'elegida', p.tracks[1].id).map((t) => t.name)).toEqual(['Voz']);
    expect(buscarPistas(p, 'guitarra', null)).toEqual([]);
  });
});

describe('aplicarAcciones', () => {
  it('volumen relativo y absoluto, paneo, mute y solo', async () => {
    const r = await aplicarAcciones(
      proyecto(),
      [
        { tipo: 'volumen', pista: 'música', valor: -6, relativo: true },
        { tipo: 'volumen', pista: 'Voz', valor: 2, relativo: false },
        { tipo: 'paneo', pista: 'Voz', valor: -30 },
        { tipo: 'silenciar', pista: 'SFX', activo: true },
        { tipo: 'solo', pista: 'Voz' },
      ],
      deps(),
    );
    const [m, v, s] = r.project.tracks;
    expect(m.gain).toBe(-6);
    expect(v.gain).toBe(2);
    expect(v.pan).toBeCloseTo(-0.3);
    expect(s.mute).toBe(true);
    expect(v.solo).toBe(true);
    expect(r.hechos).toHaveLength(5);
    expect(r.errores).toEqual([]);
  });

  it('efecto con preset (sin duplicar) y quitar efectos', async () => {
    const r1 = await aplicarAcciones(
      proyecto(),
      [
        { tipo: 'efecto', pista: 'Voz', efecto: 'eq3', preset: 'voz clara' },
        { tipo: 'efecto', pista: 'Voz', efecto: 'comp', preset: 'Voz' },
        { tipo: 'efecto', pista: 'Voz', efecto: 'eq3', preset: 'Radio' },
      ],
      deps(),
    );
    const voz = r1.project.tracks[1];
    expect(voz.effects.map((e) => e.type)).toEqual(['eq3', 'comp']);
    expect(voz.effects[0].params).toMatchObject({ low: -12, mid: 4, high: -8 });
    const r2 = await aplicarAcciones(r1.project, [{ tipo: 'quitar_efectos', pista: 'Voz', efecto: 'comp' }], deps());
    expect(r2.project.tracks[1].effects.map((e) => e.type)).toEqual(['eq3']);
  });

  it('fades en el primer y último clip, destino, maestro y marcador', async () => {
    const r = await aplicarAcciones(
      proyecto(),
      [
        { tipo: 'fade', pista: 'Voz', entrada_s: 0.5, salida_s: 1 },
        { tipo: 'destino', red: 'TikTok' },
        { tipo: 'maestro', valor: -2, activo: true },
        { tipo: 'marcador', valor: 3, nombre: 'Gancho' },
      ],
      deps(),
    );
    const voz = r.project.tracks[1];
    expect(voz.clips[0].fadeIn).toBe(500);
    expect(voz.clips[1].fadeOut).toBe(1000);
    expect(r.project.social).toBe('tiktok');
    expect(r.project.master).toEqual({ gain: -2, limiter: true });
    expect(r.project.markers.map((m) => [m.name, m.position])).toEqual([['Gancho', 3000]]);
  });

  it('ducking y procesos se delegan a la app; errores claros sin cortar las demás acciones', async () => {
    const llamadas: string[] = [];
    const r = await aplicarAcciones(
      proyecto(),
      [
        { tipo: 'ducking', pista: 'voz', valor: 12 },
        { tipo: 'procesar', pista: 'Voz', proceso: 'normalizar' },
        { tipo: 'volumen', pista: 'guitarra', valor: 3 },
        { tipo: 'efecto', pista: 'Voz', efecto: 'autotune' },
        { tipo: 'bailar' },
        { tipo: 'volumen', pista: 'Voz', valor: -2 },
      ],
      deps({
        ducking: (p, _id, d) => {
          llamadas.push(`ducking ${d}`);
          return p;
        },
      }),
    );
    expect(llamadas).toEqual(['ducking 12']);
    expect(r.project.tracks[1].name).toBe('Voz (normalizar)');
    expect(r.project.tracks[1].gain).toBe(-2);
    expect(r.errores).toEqual([
      'No encontré la pista "guitarra"',
      'No conozco el efecto "autotune"',
      'No sé hacer "bailar"',
    ]);
  });

  it('no muta el proyecto original', async () => {
    const p = proyecto();
    const copia = JSON.stringify(p);
    await aplicarAcciones(
      p,
      [
        { tipo: 'volumen', pista: 'todas', valor: -3 },
        { tipo: 'fade', pista: 'Voz', entrada_s: 1 },
      ],
      deps(),
    );
    expect(JSON.stringify(p)).toBe(copia);
  });
});

describe('contextoProyecto', () => {
  it('resume pistas, duración y destino sin audio', () => {
    const c = contextoProyecto(proyecto(), null);
    expect(c.pistas.map((t) => t.nombre)).toEqual(['Tema de fondo', 'Voz', 'SFX']);
    expect(c.duracion_s).toBe(10);
    expect(c.destino).toBe('none');
  });
});
