import { useEffect, useRef, useState } from 'react';
import { Clip, Track, newClip, newTrack } from '../project/model';
import { Source, addSource, getSource } from '../audio/sources';
import { decodeFile } from '../audio/engine';
import { interleave, wavFloatHeader } from '../project/backup';
import * as st from '../station/client';

/**
 * Panel "Estación PC": descargar desde un link (yt-dlp) y separar el clip
 * elegido en stems (GPU del PC). En el iPhone, importa los stems que la
 * Estación dejó en la carpeta de OneDrive.
 */

export interface BusyInfo {
  label: string;
  progress?: number;
  cancel?: () => void;
}

interface Props {
  sampleRate: number;
  cursor: number;
  /** Clip elegido (y su pista) para separar. */
  clipSel: { clip: Clip; track: Track } | null;
  /** Agrega pistas nuevas; `muteTrackId`: silenciar la pista original (al separar). */
  onAddTracks: (tracks: Track[], label: string, opts?: { muteTrackId?: string; name?: string }) => void;
  say: (msg: string, ms?: number) => void;
  setBusy: (b: BusyInfo | null) => void;
  isIOS: boolean;
}

/** WAV de 32 bits flotante (sin pérdida) de un rango de un source, armado por partes. */
function wavDe(src: Source, a: number, b: number): Blob {
  const parts: BlobPart[] = [wavFloatHeader(b - a, src.sampleRate, 2) as BlobPart];
  const ch = [src.channels[0], src.channels[1] ?? src.channels[0]];
  for (let i = a; i < b; i += 1 << 16) parts.push(interleave(ch, i, Math.min(b, i + (1 << 16))) as BlobPart);
  return new Blob(parts, { type: 'audio/wav' });
}

export function StationPanel({ sampleRate, cursor, clipSel, onAddTracks, say, setBusy, isIOS }: Props) {
  const [salud, setSalud] = useState<st.Salud | null>(null);
  const [estado, setEstado] = useState<'buscando' | 'conectada' | 'no'>('buscando');
  const [url, setUrl] = useState('');
  const [modo, setModo] = useState('rapido4');
  const cancelar = useRef(false);
  const stemsIn = useRef<HTMLInputElement>(null);

  const probar = async () => {
    try {
      setSalud(await st.salud());
      setEstado('conectada');
    } catch {
      setEstado('no');
    }
  };

  useEffect(() => {
    if (isIOS) {
      setEstado('no');
      return;
    }
    probar();
    const id = window.setInterval(probar, 5000);
    return () => window.clearInterval(id);
  }, [isIOS]);

  /** Corre un trabajo mostrando su progreso; devuelve el resultado o null. */
  const correr = async <R,>(inicio: Promise<st.Trabajo<R>>, titulo: string): Promise<R | null> => {
    cancelar.current = false;
    const cancel = () => {
      cancelar.current = true;
    };
    setBusy({ label: titulo, progress: 0, cancel });
    try {
      const t0 = await inicio;
      const fin = await st.esperar<R>(
        t0.id,
        (t) =>
          setBusy({
            label: t.estado === 'en_cola' ? `En cola (${(t.posicion ?? 0) + 1})…` : t.mensaje,
            progress: t.progreso,
            cancel,
          }),
        () => cancelar.current,
      );
      if (fin.estado === 'error') {
        say(fin.error ?? 'La Estación falló', 6000);
        return null;
      }
      if (fin.estado === 'cancelado') {
        say('Cancelado');
        return null;
      }
      return fin.resultado;
    } catch (e) {
      console.error(e);
      say(e instanceof Error && e.message ? `Estación: ${e.message}` : 'Se perdió la conexión con la Estación', 6000);
      probar();
      return null;
    } finally {
      setBusy(null);
    }
  };

  /** Baja un archivo de la Estación y lo registra como audio de Onda. */
  const traer = async (fid: string, nombre: string): Promise<Source> => {
    const buf = await st.archivo(fid);
    const ch = await decodeFile(new File([buf], `${nombre}.wav`, { type: 'audio/wav' }));
    return addSource(nombre, sampleRate, ch);
  };

  const doDescargar = async () => {
    const res = await correr(st.descargar(url.trim()), 'Descargando…');
    if (!res) return;
    setBusy({ label: 'Agregando a Onda…' });
    try {
      const src = await traer(res.archivo, res.titulo);
      onAddTracks([newTrack(res.titulo, [newClip(src.id, 0, src.channels[0].length, cursor)])], 'Descargar', { name: res.titulo });
      setUrl('');
      say(`"${res.titulo}" en una pista nueva`, 3500);
    } catch (e) {
      console.error(e);
      say('No pude abrir el audio descargado');
    } finally {
      setBusy(null);
    }
  };

  const doSeparar = async () => {
    if (!clipSel) return;
    const { clip, track } = clipSel;
    const src = getSource(clip.sourceId);
    if (!src) return;
    const nombre = src.name.replace(/\.[^.]+$/, '');
    const res = await correr(st.separar(wavDe(src, clip.srcStart, clip.srcEnd), modo, nombre), 'Enviando a la Estación…');
    if (!res) return;
    setBusy({ label: 'Trayendo los stems…' });
    try {
      const tracks: Track[] = [];
      for (const [i, s] of res.stems.entries()) {
        setBusy({ label: `Trayendo ${s.nombre}…`, progress: i / res.stems.length });
        const a = await traer(s.archivo, `${nombre} - ${s.nombre}`);
        tracks.push({ ...newTrack(s.nombre, [newClip(a.id, 0, a.channels[0].length, clip.position)], 'stem'), group: nombre });
      }
      onAddTracks(tracks, 'Separar en stems', { muteTrackId: track.id });
      say(`${tracks.length} stems${res.desde_cache ? ' (ya estaban separados)' : ''}. La pista original quedó silenciada.`, 4500);
    } catch (e) {
      console.error(e);
      say('No pude traer los stems');
    } finally {
      setBusy(null);
    }
  };

  /** iPhone (o cualquier equipo): importar los stems que la Estación dejó en la carpeta sincronizada. */
  const importarStems = async (files: FileList | null) => {
    const list = files ? Array.from(files) : [];
    if (!list.length) return;
    const grupos = st.agruparStems(list.map((f) => f.name));
    const tracks: Track[] = [];
    let fallas = 0;
    for (const g of grupos) {
      setBusy({ label: `Importando ${g.indice + 1} de ${list.length}…`, progress: g.indice / list.length });
      try {
        const ch = await decodeFile(list[g.indice]);
        const s = addSource(list[g.indice].name, sampleRate, ch);
        tracks.push({ ...newTrack(g.stem, [newClip(s.id, 0, s.channels[0].length, cursor)], 'stem'), group: g.grupo });
      } catch {
        fallas++;
      }
    }
    setBusy(null);
    if (tracks.length) onAddTracks(tracks, 'Importar stems', { name: grupos[0]?.grupo });
    say(fallas ? `Se importaron ${tracks.length}; ${fallas} no se pudieron leer` : `${tracks.length} stems importados`, 4000);
  };

  return (
    <div className="station">
      {estado === 'conectada' && salud ? (
        <>
          <p className="st-status ok">
            ● Conectada · {salud.gpu.cuda ? `${salud.gpu.nombre} (${salud.gpu.vram_gb} GB)` : salud.gpu.cuda === false ? 'sin GPU (CPU, lento)' : 'revisando GPU…'} ·
            yt-dlp {salud.ytdlp}
          </p>
          <div className="st-row">
            <input
              type="url"
              inputMode="url"
              placeholder="Pega un link (YouTube, TikTok, Instagram…)"
              value={url}
              aria-label="Link para descargar"
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && url.trim() && doDescargar()}
            />
            <button className="primary-btn" disabled={!/^https?:\/\//.test(url.trim())} onClick={doDescargar}>
              Descargar
            </button>
          </div>
          <div className="st-row">
            <select value={modo} onChange={(e) => setModo(e.target.value)} aria-label="Modo de separación">
              {salud.modos.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nombre}
                </option>
              ))}
            </select>
            <button className="primary-btn" disabled={!clipSel} onClick={doSeparar}>
              Separar clip
            </button>
          </div>
          <p className="muted hint">
            {clipSel
              ? `${salud.modos.find((m) => m.id === modo)?.descripcion}. Los stems entran como pistas nuevas en la misma posición.`
              : 'Para separar, elige un clip (mantén presionado sobre él).'}
          </p>
          <div className="st-row small">
            <button onClick={() => correr(st.actualizar(), 'Actualizando descargador…').then((r) => r && say(`yt-dlp ${r.ytdlp}`))}>
              Actualizar descargador
            </button>
            <button
              onClick={async () => {
                try {
                  const r = await st.vaciarCache();
                  say(`Caché vaciada: ${r.liberado_mb} MB liberados`);
                } catch (e) {
                  say(e instanceof Error ? e.message : 'No se pudo vaciar la caché');
                }
              }}
            >
              Vaciar caché
            </button>
          </div>
          <p className="muted hint">Copia para el iPhone en: {salud.salida}</p>
        </>
      ) : (
        <>
          <p className={`st-status ${estado === 'buscando' ? '' : 'off'}`}>
            {estado === 'buscando' ? 'Buscando la Estación…' : isIOS ? '○ En el iPhone no hay conexión directa con el PC' : '○ Estación no conectada'}
          </p>
          {!isIOS && estado === 'no' && (
            <p className="muted hint">
              En el PC, abre <b>estacion\iniciar_estacion.bat</b> y deja la ventana abierta. La primera vez, Chrome pide permiso para
              acceder a la red local: acéptalo. <button onClick={probar}>Reintentar</button>
            </p>
          )}
        </>
      )}
      <div className="st-row">
        <button onClick={() => stemsIn.current?.click()}>+ Stems desde Archivos</button>
        <input
          ref={stemsIn}
          type="file"
          accept="audio/*"
          multiple
          hidden
          data-testid="stems-in"
          onChange={(e) => {
            importarStems(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      <p className="muted hint">
        {isIOS
          ? 'Separa en el PC y abre aquí los archivos de la carpeta "Onda Estación" de OneDrive (puedes elegir varios a la vez).'
          : 'Para el iPhone: la Estación copia cada resultado a la carpeta "Onda Estación" de OneDrive.'}
      </p>
    </div>
  );
}
