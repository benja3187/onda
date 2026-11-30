/**
 * Carga de Signalsmith Stretch (WASM en AudioWorklet).
 *
 * OJO: la librería arma el código de su worklet con `toString()` de sus propias
 * funciones. Si Vite la empaqueta y minifica, ese código queda roto y el worklet
 * nunca responde (la app se queda "Cambiando tempo…"). Por eso se carga el archivo
 * ORIGINAL tal cual, como recurso aparte (`?url`), con una etiqueta <script>.
 */
import type SignalsmithStretchFn from 'signalsmith-stretch';
import ssUrl from '../../node_modules/signalsmith-stretch/SignalsmithStretch.js?url';

type Factory = typeof SignalsmithStretchFn;
let loading: Promise<Factory> | null = null;

export function loadStretch(): Promise<Factory> {
  if (!loading) {
    loading = new Promise<Factory>((resolve, reject) => {
      const w = window as unknown as { SignalsmithStretch?: Factory };
      if (w.SignalsmithStretch) return resolve(w.SignalsmithStretch);
      const s = document.createElement('script');
      s.src = ssUrl;
      s.onload = () => (w.SignalsmithStretch ? resolve(w.SignalsmithStretch) : reject(new Error('Signalsmith no cargó')));
      s.onerror = () => reject(new Error('No se pudo cargar Signalsmith Stretch'));
      document.head.appendChild(s);
    });
    loading.catch(() => (loading = null));
  }
  return loading;
}
