/**
 * Presets para redes y plantillas de proyecto.
 * Las redes normalizan alrededor de −14 LUFS: entregar ahí evita que bajen o
 * compriman tu audio, y el pico real ≤ −1 dBTP evita distorsión al recodificar.
 */
import { newId } from '../audio/timeline';
import { Project, SocialPreset, emptyProject, newTrack } from '../project/model';

export const SOCIAL: Record<SocialPreset, { label: string; lufs: number; ceiling: number; maxSec: number }> = {
  none: { label: 'Sin ajuste', lufs: -14, ceiling: -1, maxSec: Infinity },
  tiktok: { label: 'TikTok', lufs: -14, ceiling: -1, maxSec: 600 },
  reels: { label: 'Instagram Reels', lufs: -14, ceiling: -1, maxSec: 180 },
  shorts: { label: 'YouTube Shorts', lufs: -14, ceiling: -1, maxSec: 180 },
  youtube: { label: 'YouTube', lufs: -14, ceiling: -1, maxSec: Infinity },
};

/**
 * Rango a exportar con un preset: recorta a la duración del video (si hay) o a
 * la duración objetivo, y al máximo de la red.
 */
export function socialRange(p: Project, preset: SocialPreset, total: number): [number, number] {
  let end = total;
  if (preset !== 'none') {
    if (p.video) end = Math.min(end, p.video.length);
    else if (p.targetLength) end = Math.min(end, p.targetLength);
    end = Math.min(end, SOCIAL[preset].maxSec * p.sampleRate);
  }
  return [0, Math.max(1, Math.round(end))];
}

export interface Template {
  id: string;
  name: string;
  description: string;
  make: (sr: number) => Project;
}

const mk = (name: string, pos: number) => ({ id: newId('mk'), name, position: Math.round(pos) });

export const TEMPLATES: Template[] = [
  {
    id: 'reel30',
    name: 'Reel 30 s',
    description: 'Música + voz + SFX, 30 s, marcadores de gancho y cierre, listo para Reels',
    make: (sr) => ({
      ...emptyProject('Reel 30 s', sr),
      tracks: [newTrack('Música'), newTrack('Voz'), newTrack('SFX', [], 'sfx')],
      markers: [mk('Gancho', 0), mk('Desarrollo', 3 * sr), mk('Cierre', 25 * sr)],
      targetLength: 30 * sr,
      social: 'reels',
    }),
  },
  {
    id: 'tiktok60',
    name: 'TikTok 60 s',
    description: 'Voz + música + SFX, 60 s, gancho en los primeros 3 s y llamado a la acción al final',
    make: (sr) => ({
      ...emptyProject('TikTok 60 s', sr),
      tracks: [newTrack('Voz'), newTrack('Música'), newTrack('SFX', [], 'sfx')],
      markers: [mk('Gancho', 0), mk('Contenido', 3 * sr), mk('Llamado a la acción', 52 * sr)],
      targetLength: 60 * sr,
      social: 'tiktok',
    }),
  },
  {
    id: 'short',
    name: 'Short 45 s',
    description: 'Voz + música + SFX, 45 s, para YouTube Shorts',
    make: (sr) => ({
      ...emptyProject('Short 45 s', sr),
      tracks: [newTrack('Voz'), newTrack('Música'), newTrack('SFX', [], 'sfx')],
      markers: [mk('Gancho', 0), mk('Contenido', 3 * sr), mk('Cierre', 40 * sr)],
      targetLength: 45 * sr,
      social: 'shorts',
    }),
  },
];
