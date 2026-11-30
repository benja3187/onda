import { describe, expect, it } from 'vitest';
import { decodeErrorMessage } from './formats';

describe('decodeErrorMessage', () => {
  it('WebM y Opus en iPhone dan un mensaje específico', () => {
    expect(decodeErrorMessage('clip.webm', 'video/webm', true)).toMatch(/iPhone no puede leer.*WEBM/);
    expect(decodeErrorMessage('nota.opus', '', true)).toMatch(/OPUS/);
  });
  it('en PC, WebM no se culpa al iPhone', () => {
    expect(decodeErrorMessage('clip.webm', 'video/webm', false)).not.toMatch(/iPhone/);
  });
  it('video sin audio', () => {
    expect(decodeErrorMessage('a.MOV', 'video/quicktime', true)).toMatch(/sacar el audio/);
  });
  it('genérico lista formatos', () => {
    expect(decodeErrorMessage('x.xyz', '', false)).toMatch(/MP3, WAV, M4A/);
  });
});
