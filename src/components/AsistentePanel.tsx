import { useEffect, useRef, useState } from 'react';
import * as st from '../station/client';
import { Accion } from '../asistente/acciones';

/**
 * Asistente de IA: le escribes (o le hablas) en español y ajusta el proyecto.
 * El modelo corre en el PC (Ollama, a través de la Estación); aquí solo se
 * muestran la conversación y el resultado de cada orden.
 */
interface Props {
  /** Resumen del proyecto para el modelo. */
  contexto: () => unknown;
  /** Aplica las acciones (un paso de deshacer); devuelve lo hecho y lo que no se pudo. */
  onRun: (acciones: Accion[]) => Promise<{ hechos: string[]; errores: string[] }>;
  isIOS: boolean;
}

interface Mensaje {
  de: 'tu' | 'ia';
  texto: string;
  hechos?: string[];
  errores?: string[];
}

const EJEMPLOS = [
  'Haz que la voz suene clara y baja la música cuando hablo',
  'Déjalo listo para TikTok',
  'Fade de salida de 3 segundos en la música',
  'Silencia los SFX y sube la voz 2 dB',
];

// Reconocimiento de voz del navegador (Chrome y Safari); no existe en todos
type Reconocedor = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};
const Reconocimiento =
  (window as unknown as { SpeechRecognition?: new () => Reconocedor; webkitSpeechRecognition?: new () => Reconocedor })
    .SpeechRecognition ??
  (window as unknown as { webkitSpeechRecognition?: new () => Reconocedor }).webkitSpeechRecognition;

export function AsistentePanel({ contexto, onRun, isIOS }: Props) {
  const [estado, setEstado] = useState<{ ok: boolean; texto: string } | null>(null);
  const [texto, setTexto] = useState('');
  const [chat, setChat] = useState<Mensaje[]>([]);
  const [pensando, setPensando] = useState(false);
  const [escuchando, setEscuchando] = useState(false);
  const rec = useRef<Reconocedor | null>(null);

  const probar = async () => {
    try {
      const s = await st.salud();
      const a = s.asistente;
      if (!a) setEstado({ ok: false, texto: 'Actualiza la Estación (falta el asistente).' });
      else
        setEstado(
          a.disponible
            ? { ok: true, texto: `Listo · ${a.modelo} en tu PC` }
            : { ok: false, texto: a.motivo ?? 'No disponible' },
        );
    } catch {
      setEstado({
        ok: false,
        texto: isIOS
          ? 'El asistente funciona en el PC, con la Estación abierta.'
          : 'Abre estacion\\iniciar_estacion.bat (y Ollama).',
      });
    }
  };
  useEffect(() => {
    probar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enviar = async (orden: string) => {
    const t = orden.trim();
    if (!t || pensando) return;
    const historial = chat.slice(-6).map((m) => ({ role: m.de === 'tu' ? 'user' : 'assistant', content: m.texto }));
    setChat((c) => [...c, { de: 'tu', texto: t }]);
    setTexto('');
    setPensando(true);
    try {
      const r = await st.asistente(t, contexto(), historial);
      const res = r.acciones.length ? await onRun(r.acciones) : { hechos: [], errores: [] };
      setChat((c) => [
        ...c,
        { de: 'ia', texto: r.respuesta || (r.acciones.length ? 'Listo.' : 'No sé cómo hacer eso.'), ...res },
      ]);
    } catch (e) {
      setChat((c) => [
        ...c,
        {
          de: 'ia',
          texto: e instanceof Error && e.message ? `No pude: ${e.message}` : 'No pude conectar con el asistente.',
        },
      ]);
      probar();
    } finally {
      setPensando(false);
    }
  };

  const hablar = () => {
    if (!Reconocimiento) return;
    if (escuchando) {
      rec.current?.stop();
      return;
    }
    const r = new Reconocimiento();
    r.lang = 'es-CL';
    r.interimResults = false;
    r.onresult = (e) => {
      const dicho = Array.from(e.results)
        .map((x) => x[0].transcript)
        .join(' ');
      setTexto(dicho);
      enviar(dicho);
    };
    r.onend = () => setEscuchando(false);
    r.onerror = () => setEscuchando(false);
    rec.current = r;
    setEscuchando(true);
    r.start();
  };

  const listo = !!estado?.ok;
  return (
    <div className="asistente">
      <p className={`st-status ${listo ? 'ok' : 'off'}`}>
        {listo ? '● ' : '○ '}
        {estado?.texto ?? 'Buscando…'}{' '}
        {!listo && (
          <button className="small" onClick={probar}>
            Reintentar
          </button>
        )}
      </p>

      {chat.length > 0 && (
        <ol className="ia-chat" aria-live="polite">
          {chat.map((m, i) => (
            <li key={i} className={m.de}>
              <p>{m.texto}</p>
              {m.hechos?.map((h) => (
                <p key={h} className="ia-hecho">
                  ✓ {h}
                </p>
              ))}
              {m.errores?.map((h) => (
                <p key={h} className="ia-error">
                  ⚠ {h}
                </p>
              ))}
            </li>
          ))}
          {pensando && <li className="ia muted">Pensando…</li>}
        </ol>
      )}

      <form
        className="ia-form"
        onSubmit={(e) => {
          e.preventDefault();
          enviar(texto);
        }}
      >
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Ej.: baja la música cuando hablo"
          aria-label="Orden para el asistente"
          disabled={!listo || pensando}
          enterKeyHint="send"
        />
        {Reconocimiento && (
          <button
            type="button"
            onClick={hablar}
            disabled={!listo || pensando}
            aria-label="Hablar"
            className={escuchando ? 'on' : ''}
          >
            {escuchando ? '■' : '🎤'}
          </button>
        )}
        <button type="submit" className="primary-btn" disabled={!listo || pensando || !texto.trim()}>
          Enviar
        </button>
      </form>

      {chat.length === 0 && listo && (
        <div className="ia-ejemplos">
          {EJEMPLOS.map((e) => (
            <button key={e} onClick={() => enviar(e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      <p className="muted hint">
        Todo lo que hace el asistente queda como un paso: si no te gusta, toca Deshacer. La IA corre en tu PC y el
        proyecto no sale de él. El dictado 🎤 lo hace el navegador (Chrome usa servidores de Google para entender la
        voz).
      </p>
    </div>
  );
}
