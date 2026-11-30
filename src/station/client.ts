/**
 * Cliente de la Estación PC (FastAPI en http://127.0.0.1:8765).
 *
 * Chrome (142+) pide permiso de "red local" la primera vez que una página
 * pública llama a localhost; se declara con `targetAddressSpace: 'loopback'`.
 * En el iPhone no hay conexión directa: los resultados llegan por la carpeta
 * de OneDrive y se importan con "+ Stems desde Archivos".
 */

import { interleave, wavFloatHeader } from '../project/backup';

export const ESTACION = 'http://127.0.0.1:8765';

export interface Salud {
  app: 'onda-estacion';
  version: string;
  gpu: { cuda: boolean | null; nombre?: string | null; vram_gb?: number; error?: string };
  modelos: string[];
  modos: { id: string; nombre: string; descripcion: string }[];
  salida: string;
  ytdlp: string;
  ocupada: boolean;
  /** Asistente de IA (Ollama); falta en Estaciones antiguas. */
  asistente?: { disponible: boolean; modelo: string; motivo?: string };
}

export interface Trabajo<R = unknown> {
  id: string;
  tipo: 'descargar' | 'separar' | 'actualizar';
  descripcion: string;
  estado: 'en_cola' | 'trabajando' | 'listo' | 'error' | 'cancelado';
  progreso: number;
  mensaje: string;
  resultado: R | null;
  error: string | null;
  posicion: number | null;
}

export interface ResultadoDescarga {
  titulo: string;
  duracion: number;
  miniatura: string | null;
  archivo: string;
  carpeta: string | null;
}

export interface ResultadoSeparacion {
  nombre: string;
  modo: string;
  desde_cache: boolean;
  stems: { nombre: string; archivo: string }[];
  carpeta: string | null;
}

async function pedir<T>(path: string, init: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${ESTACION}${path}`, {
      ...init,
      signal: ctrl.signal,
      // Chrome: permiso de red local para hablar con este PC (los demás navegadores lo ignoran)
      ...({ targetAddressSpace: 'loopback' } as object),
    });
    if (!r.ok) {
      let msg = `${r.status}`;
      try {
        msg = (await r.json()).detail ?? msg;
      } catch {
        /* sin detalle */
      }
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return (await (r.headers.get('content-type')?.includes('json') ? r.json() : r.arrayBuffer())) as T;
  } finally {
    window.clearTimeout(t);
  }
}

export const salud = () => pedir<Salud>('/salud', {}, 4000);

export const descargar = (url: string) =>
  pedir<Trabajo<ResultadoDescarga>>('/trabajos/descargar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });

export function separar(wav: Blob, modo: string, nombre: string) {
  const f = new FormData();
  f.append('archivo', wav, 'clip.wav');
  f.append('modo', modo);
  f.append('nombre', nombre);
  return pedir<Trabajo<ResultadoSeparacion>>('/trabajos/separar', { method: 'POST', body: f }, 120000);
}

/** Orden en lenguaje natural → respuesta y acciones (el modelo puede tardar unos segundos la primera vez). */
export const asistente = (texto: string, contexto: unknown, historial: { role: string; content: string }[]) =>
  pedir<{ respuesta: string; acciones: import('../asistente/acciones').Accion[] }>(
    '/asistente',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, contexto, historial }) },
    180000,
  );

export const actualizar = () => pedir<Trabajo<{ ytdlp: string }>>('/trabajos/actualizar', { method: 'POST' });
export const trabajo = <R>(id: string) => pedir<Trabajo<R>>(`/trabajos/${id}`);
export const cancelar = (id: string) => pedir<{ cancelado: boolean }>(`/trabajos/${id}`, { method: 'DELETE' });
export const archivo = (id: string) => pedir<ArrayBuffer>(`/archivos/${id}`, {}, 120000);
export const vaciarCache = () => pedir<{ liberado_mb: number }>('/cache', { method: 'DELETE' });

/** Espera a que un trabajo termine, informando el progreso. */
export async function esperar<R>(
  id: string,
  onProgreso: (t: Trabajo<R>) => void,
  cancelado: () => boolean = () => false,
): Promise<Trabajo<R>> {
  for (;;) {
    const t = await trabajo<R>(id);
    onProgreso(t);
    if (t.estado === 'listo' || t.estado === 'error' || t.estado === 'cancelado') return t;
    if (cancelado()) {
      await cancelar(id).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

/**
 * Agrupa archivos de stems importados desde la carpeta de la Estación:
 * "Tema - Voz.wav", "Tema - Bajo.wav" → grupo "Tema", stems "Voz", "Bajo".
 */
export function agruparStems(nombres: string[]): { grupo: string; stem: string; indice: number }[] {
  return nombres.map((n, indice) => {
    const base = n.replace(/\.[^.]+$/, '');
    const i = base.lastIndexOf(' - ');
    return i > 0 ? { grupo: base.slice(0, i), stem: base.slice(i + 3), indice } : { grupo: base, stem: base, indice };
  });
}

/** WAV de 32 bits flotante (sin pérdida) de un rango de canales, armado por partes. */
export function wavDe(channels: Float32Array[], sampleRate: number, a: number, b: number): Blob {
  const parts: BlobPart[] = [wavFloatHeader(b - a, sampleRate, 2) as BlobPart];
  const ch = [channels[0], channels[1] ?? channels[0]];
  for (let i = a; i < b; i += 1 << 16) parts.push(interleave(ch, i, Math.min(b, i + (1 << 16))) as BlobPart);
  return new Blob(parts, { type: 'audio/wav' });
}

/** Separa y espera el resultado; lanza un error con un mensaje claro si falla. */
export async function separarYEsperar(
  wav: Blob,
  modo: string,
  nombre: string,
  onProgreso: (t: Trabajo<ResultadoSeparacion>) => void,
  cancelado: () => boolean = () => false,
): Promise<ResultadoSeparacion> {
  const t0 = await separar(wav, modo, nombre);
  const fin = await esperar<ResultadoSeparacion>(t0.id, onProgreso, cancelado);
  if (fin.estado === 'cancelado') throw new Error('Cancelado');
  if (fin.estado !== 'listo' || !fin.resultado) throw new Error(fin.error ?? 'La Estación falló');
  return fin.resultado;
}
