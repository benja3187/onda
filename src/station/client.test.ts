import { describe, expect, it } from 'vitest';
import { agruparStems } from './client';

describe('agruparStems', () => {
  it('separa "Tema - Stem.wav" en grupo y stem', () => {
    expect(agruparStems(['Mi tema - Voz.wav', 'Mi tema - Bajo.wav', 'suelto.mp3', 'A - B - Hi-hat.wav'])).toEqual([
      { grupo: 'Mi tema', stem: 'Voz', indice: 0 },
      { grupo: 'Mi tema', stem: 'Bajo', indice: 1 },
      { grupo: 'suelto', stem: 'suelto', indice: 2 },
      { grupo: 'A - B', stem: 'Hi-hat', indice: 3 },
    ]);
  });
});
