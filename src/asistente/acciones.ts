/**
 * Acciones del asistente de IA: el modelo (en la Estación) devuelve una lista de
 * acciones en JSON y aquí se validan y aplican sobre el proyecto, sin tocar los
 * audios originales. Todo junto queda como UN paso de deshacer.
 *
 * Las acciones que procesan audio (normalizar, ducking…) se delegan a la app con
 * `deps`, así este módulo sigue siendo puro y se puede probar.
 */
import { Project, SocialPreset, Track, clipLength } from '../project/model';
import { EFFECTS, EffectType, newEffect } from '../project/effects';
import { addMarker } from '../project/ops';

export interface Accion {
  tipo: string;
  pista?: string;
  valor?: number;
  relativo?: boolean;
  activo?: boolean;
  efecto?: string;
  preset?: string;
  red?: string;
  proceso?: string;
  nombre?: string;
  entrada_s?: number;
  salida_s?: number;
}

export type Proceso = 'normalizar' | 'quitar_ruido' | 'quitar_silencios' | 'invertir' | 'silenciar_audio';

export interface Deps {
  /** Pista elegida en la app (para "elegida"). */
  selectedTrackId: string | null;
  /** Ducking: devuelve el proyecto con la música bajando cuando suena la voz, o null si no hay voz. */
  ducking: (p: Project, voiceTrackId: string, depthDb: number) => Project | null;
  /** Procesa una pista entera (crea audio nuevo). */
  procesar: (p: Project, trackId: string, proceso: Proceso) => Promise<Project>;
}

export interface Resultado {
  project: Project;
  hechos: string[];
  errores: string[];
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/** Sinónimos para encontrar pistas por lo que son, no solo por su nombre. */
const SINONIMOS: Record<string, string[]> = {
  voz: ['voz', 'voces', 'vocal', 'vocals', 'narracion', 'locucion', 'habla'],
  musica: ['musica', 'cancion', 'tema', 'instrumental', 'fondo', 'beat'],
  sfx: ['sfx', 'efectos de sonido', 'sonidos'],
  bateria: ['bateria', 'drums', 'percusion'],
  bajo: ['bajo', 'bass'],
};

/**
 * Pistas a las que se refiere el texto: nombre exacto, "todas", "elegida",
 * nombre parecido (sin tildes) o un sinónimo ("la música" → pista "Tema").
 */
export function buscarPistas(p: Project, ref: string | undefined, selectedId: string | null): Track[] {
  const tracks = p.tracks;
  const r = norm(ref ?? '').replace(/^(la|el|las|los) (pista )?(de )?/, '');
  if (!r || ['elegida', 'seleccionada', 'esta', 'actual'].includes(r)) {
    const t = tracks.find((x) => x.id === selectedId);
    return t ? [t] : tracks.length === 1 ? [tracks[0]] : [];
  }
  if (['todas', 'todo', 'todas las pistas', 'mezcla'].includes(r)) return tracks;
  const exacta = tracks.filter((t) => norm(t.name) === r);
  if (exacta.length) return exacta;
  const parcial = tracks.filter((t) => norm(t.name).includes(r) || r.includes(norm(t.name)));
  if (parcial.length) return parcial;
  for (const lista of Object.values(SINONIMOS)) {
    if (!lista.some((w) => r.includes(w))) continue;
    const porNombre = tracks.filter((t) => lista.some((w) => norm(t.name).includes(w)));
    if (porNombre.length) return porNombre;
    if (lista === SINONIMOS.sfx) return tracks.filter((t) => t.kind === 'sfx');
  }
  return [];
}

const PRESET_EFECTO = (tipo: EffectType, preset?: string) => {
  if (!preset) return undefined;
  const nombres = Object.keys(EFFECTS[tipo].presets);
  return nombres.find((n) => norm(n) === norm(preset)) ?? nombres.find((n) => norm(n).includes(norm(preset)));
};

const REDES: SocialPreset[] = ['tiktok', 'reels', 'shorts', 'youtube', 'none'];
const PROCESOS: Proceso[] = ['normalizar', 'quitar_ruido', 'quitar_silencios', 'invertir', 'silenciar_audio'];

const editTracks = (p: Project, ids: string[], f: (t: Track) => Track): Project => ({
  ...p,
  tracks: p.tracks.map((t) => (ids.includes(t.id) ? f(t) : t)),
});

/** Aplica las acciones en orden. Las que no se entienden se informan en `errores` y no detienen las demás. */
export async function aplicarAcciones(project: Project, acciones: Accion[], deps: Deps): Promise<Resultado> {
  let p = project;
  const hechos: string[] = [];
  const errores: string[] = [];
  const sr = p.sampleRate;

  for (const a of acciones) {
    const pistas = () => {
      const ts = buscarPistas(p, a.pista, deps.selectedTrackId);
      if (!ts.length)
        errores.push(a.pista ? `No encontré la pista "${a.pista}"` : 'No sé a qué pista te refieres: elige una');
      return ts;
    };
    const nombres = (ts: Track[]) => ts.map((t) => t.name).join(', ');
    const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);

    switch (a.tipo) {
      case 'volumen': {
        const ts = pistas();
        if (!ts.length) break;
        const v = num(a.valor, a.relativo === false ? 0 : 3);
        p = editTracks(
          p,
          ts.map((t) => t.id),
          (t) => ({ ...t, gain: Math.round(clamp(a.relativo === false ? v : t.gain + v, -60, 12) * 10) / 10 }),
        );
        hechos.push(
          a.relativo === false
            ? `Volumen de ${nombres(ts)} en ${v} dB`
            : `Volumen de ${nombres(ts)} ${v >= 0 ? '+' : ''}${v} dB`,
        );
        break;
      }
      case 'paneo': {
        const ts = pistas();
        if (!ts.length) break;
        const v = clamp(num(a.valor, 0), -100, 100) / 100;
        p = editTracks(
          p,
          ts.map((t) => t.id),
          (t) => ({ ...t, pan: v }),
        );
        hechos.push(
          `Paneo de ${nombres(ts)}: ${v === 0 ? 'centro' : v < 0 ? `${Math.round(-v * 100)} % izquierda` : `${Math.round(v * 100)} % derecha`}`,
        );
        break;
      }
      case 'silenciar':
      case 'solo': {
        const ts = pistas();
        if (!ts.length) break;
        const on = a.activo !== false;
        p = editTracks(
          p,
          ts.map((t) => t.id),
          (t) => (a.tipo === 'silenciar' ? { ...t, mute: on } : { ...t, solo: on }),
        );
        hechos.push(
          `${a.tipo === 'silenciar' ? (on ? 'Silencio' : 'Activo') : on ? 'Solo' : 'Quito el solo de'} ${nombres(ts)}`,
        );
        break;
      }
      case 'efecto': {
        const tipo = a.efecto as EffectType;
        if (!EFFECTS[tipo]) {
          errores.push(`No conozco el efecto "${a.efecto ?? ''}"`);
          break;
        }
        const ts = pistas();
        if (!ts.length) break;
        const preset = PRESET_EFECTO(tipo, a.preset);
        p = editTracks(
          p,
          ts.map((t) => t.id),
          (t) => {
            // Si ya tiene ese efecto, se cambia su preset en vez de duplicarlo
            const i = t.effects.findIndex((e) => e.type === tipo);
            const nuevo = newEffect(tipo, preset);
            if (i < 0) return { ...t, effects: [...t.effects, nuevo] };
            return {
              ...t,
              effects: t.effects.map((e, k) => (k === i ? { ...e, params: nuevo.params, bypass: false } : e)),
            };
          },
        );
        hechos.push(`${EFFECTS[tipo].name}${preset ? ` "${preset}"` : ''} en ${nombres(ts)}`);
        break;
      }
      case 'quitar_efectos': {
        const ts = pistas();
        if (!ts.length) break;
        p = editTracks(
          p,
          ts.map((t) => t.id),
          (t) => ({ ...t, effects: a.efecto ? t.effects.filter((e) => e.type !== a.efecto) : [] }),
        );
        hechos.push(
          `Quito ${a.efecto && EFFECTS[a.efecto as EffectType] ? EFFECTS[a.efecto as EffectType].name : 'los efectos'} de ${nombres(ts)}`,
        );
        break;
      }
      case 'fade': {
        const ts = pistas().filter((t) => t.clips.length);
        if (!ts.length) break;
        const fin = Math.max(0, num(a.entrada_s, 0)) * sr;
        const fout = Math.max(0, num(a.salida_s, 0)) * sr;
        if (!fin && !fout) {
          errores.push('¿De cuántos segundos el fade?');
          break;
        }
        p = editTracks(
          p,
          ts.map((t) => t.id),
          (t) => {
            // Fade de entrada en el primer clip y de salida en el último (pueden ser el mismo)
            const clips = [...t.clips];
            if (fin) {
              const c = clips[0];
              clips[0] = { ...c, fadeIn: Math.round(Math.min(fin, clipLength(c) - c.fadeOut)) };
            }
            if (fout) {
              const c = clips[clips.length - 1];
              clips[clips.length - 1] = { ...c, fadeOut: Math.round(Math.min(fout, clipLength(c) - c.fadeIn)) };
            }
            return { ...t, clips };
          },
        );
        hechos.push(
          `Fade${fin ? ` de entrada ${a.entrada_s} s` : ''}${fin && fout ? ' y' : ''}${fout ? ` de salida ${a.salida_s} s` : ''} en ${nombres(ts)}`,
        );
        break;
      }
      case 'ducking': {
        const voz = buscarPistas(p, a.pista ?? 'voz', deps.selectedTrackId)[0];
        if (!voz) {
          errores.push('Para el ducking necesito una pista de voz');
          break;
        }
        const depth = clamp(Math.abs(num(a.valor, 10)), 3, 24);
        const next = deps.ducking(p, voz.id, depth);
        if (!next) errores.push(`No detecté voz en "${voz.name}"`);
        else {
          p = next;
          hechos.push(`Ducking: la música baja ${depth} dB cuando habla "${voz.name}"`);
        }
        break;
      }
      case 'destino': {
        const red = REDES.find((r) => r === norm(a.red ?? ''));
        if (!red) {
          errores.push(`No conozco el destino "${a.red ?? ''}"`);
          break;
        }
        p = { ...p, social: red };
        hechos.push(
          red === 'none' ? 'Sin destino de exportación' : `Destino: ${red} (se ajusta a −14 LUFS al exportar)`,
        );
        break;
      }
      case 'procesar': {
        const proceso = PROCESOS.find((x) => x === a.proceso);
        if (!proceso) {
          errores.push(`No conozco el proceso "${a.proceso ?? ''}"`);
          break;
        }
        const ts = pistas().filter((t) => t.clips.length);
        for (const t of ts) p = await deps.procesar(p, t.id, proceso);
        if (ts.length)
          hechos.push(`${proceso.replace('_', ' ')} en ${nombres(ts)}`.replace(/^./, (c) => c.toUpperCase()));
        break;
      }
      case 'renombrar': {
        const ts = pistas();
        if (!ts.length || !a.nombre?.trim()) break;
        p = editTracks(p, [ts[0].id], (t) => ({ ...t, name: a.nombre!.trim().slice(0, 40) }));
        hechos.push(`"${ts[0].name}" ahora se llama "${a.nombre.trim()}"`);
        break;
      }
      case 'marcador': {
        const pos = Math.round(Math.max(0, num(a.valor, 0)) * sr);
        p = addMarker(p, pos, a.nombre ? a.nombre.slice(0, 30) : undefined);
        hechos.push(`Marcador${a.nombre ? ` "${a.nombre}"` : ''} en ${num(a.valor, 0)} s`);
        break;
      }
      case 'maestro': {
        const gain = typeof a.valor === 'number' ? clamp(a.valor, -24, 6) : p.master.gain;
        const limiter = typeof a.activo === 'boolean' ? a.activo : p.master.limiter;
        p = { ...p, master: { ...p.master, gain, limiter } };
        hechos.push(`Maestro: ${gain} dB, limitador ${limiter ? 'activo' : 'apagado'}`);
        break;
      }
      default:
        errores.push(`No sé hacer "${a.tipo}"`);
    }
  }
  return { project: p, hechos, errores };
}

/** Resumen del proyecto que se le manda al modelo (sin audio). */
export function contextoProyecto(p: Project, selectedTrackId: string | null) {
  const sr = p.sampleRate;
  return {
    pistas: p.tracks.map((t) => ({
      nombre: t.name,
      tipo: t.kind,
      ...(t.group ? { grupo: t.group } : {}),
      volumen_db: t.gain,
      paneo: Math.round(t.pan * 100),
      silenciada: t.mute,
      solo: t.solo,
      efectos: t.effects.map((e) => EFFECTS[e.type as EffectType]?.name ?? e.type),
      clips: t.clips.length,
      elegida: t.id === selectedTrackId,
    })),
    duracion_s: Math.round(
      p.tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.position + clipLength(c))), 0) / sr,
    ),
    destino: p.social ?? 'none',
    marcadores: p.markers.map((m) => ({ nombre: m.name, segundo: Math.round((m.position / sr) * 10) / 10 })),
    maestro: p.master,
  };
}
