import { useEffect, useRef, useState } from 'react';
import { engine } from '../audio/engine';
import { loadVideo } from '../state/persist';
import { VideoRef } from '../project/model';

/**
 * Video de referencia: silenciado y sincronizado con el transporte (play,
 * pausa, saltos y cursor). El audio del video va como una pista normal.
 */
interface Props {
  video: VideoRef;
  sampleRate: number;
  playing: boolean;
  cursor: number;
  onRemove: () => void;
}

export function VideoView({ video, sampleRate, playing, cursor, onRemove }: Props) {
  const el = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const seconds = video.length / sampleRate;

  // Cargar el archivo guardado (Blob) como URL local
  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    loadVideo(video.id).then((blob) => {
      if (!alive) return;
      if (!blob) return setMissing(true);
      u = URL.createObjectURL(blob);
      setUrl(u);
      setMissing(false);
    });
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [video.id]);

  // Reproducir y mantener sincronizado (corrige si se desvía más de 80 ms)
  useEffect(() => {
    const v = el.current;
    if (!v || !url) return;
    if (!playing) {
      v.pause();
      return;
    }
    const sync = () => {
      const t = engine.position() / sampleRate;
      if (t >= seconds) {
        v.pause();
        return;
      }
      if (Math.abs(v.currentTime - t) > 0.08) v.currentTime = t;
      if (v.paused) v.play().catch(() => {});
    };
    sync();
    const id = window.setInterval(sync, 250);
    return () => window.clearInterval(id);
  }, [playing, url, sampleRate, seconds]);

  // Detenido: el video muestra el cuadro del cursor
  useEffect(() => {
    const v = el.current;
    if (!v || !url || playing) return;
    const t = Math.min(cursor / sampleRate, Math.max(0, seconds - 0.01));
    if (Math.abs(v.currentTime - t) > 0.02) v.currentTime = t;
  }, [cursor, playing, url, sampleRate, seconds]);

  return (
    <div className="video">
      {missing ? (
        <p className="muted hint">No se encontró el archivo del video en este dispositivo.</p>
      ) : (
        <video ref={el} src={url ?? undefined} muted playsInline preload="auto" data-testid="video" />
      )}
      <div className="video-bar">
        <span className="muted">
          🎬 {video.name} · {seconds.toFixed(1)} s
        </span>
        <button onClick={onRemove} aria-label="Quitar video">
          Quitar
        </button>
      </div>
    </div>
  );
}
