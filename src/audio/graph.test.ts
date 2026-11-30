import { describe, expect, it } from 'vitest';
import { limiterMakeup } from './graph';

describe('limitador', () => {
  it('compensa la ganancia automática del compresor (umbral -1 dB, ratio 20 → +0,57 dB)', () => {
    expect(limiterMakeup(false)).toBe(1);
    expect(20 * Math.log10(limiterMakeup(true))).toBeCloseTo(0.57, 2);
  });
});
