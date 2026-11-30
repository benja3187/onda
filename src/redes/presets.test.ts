import { describe, expect, it } from 'vitest';
import { TEMPLATES, socialRange } from './presets';
import { emptyProject, projectLength } from '../project/model';

describe('presets para redes', () => {
  const sr = 1000;
  it('recorta a la duración del video, a la objetivo y al máximo de la red', () => {
    const p = emptyProject('p', sr);
    expect(socialRange(p, 'none', 500_000)).toEqual([0, 500_000]);
    expect(socialRange(p, 'reels', 500_000)).toEqual([0, 180_000]);
    expect(socialRange({ ...p, video: { id: 'v', name: 'v', length: 42_000 } }, 'tiktok', 60_000)).toEqual([0, 42_000]);
    expect(socialRange({ ...p, targetLength: 30_000 }, 'reels', 31_000)).toEqual([0, 30_000]);
  });

  it('plantillas: pistas, marcadores, duración y destino', () => {
    for (const t of TEMPLATES) {
      const p = t.make(sr);
      expect(p.tracks.length).toBeGreaterThanOrEqual(3);
      expect(p.tracks.some((x) => x.kind === 'sfx')).toBe(true);
      expect(projectLength(p)).toBe(p.targetLength);
      expect(p.markers.every((m) => m.position < p.targetLength!)).toBe(true);
      expect(p.social).toBeDefined();
    }
  });
});
