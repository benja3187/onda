import { describe, expect, it } from 'vitest';
import { Project, emptyProject, newClip, newTrack } from '../project/model';
import { EditorState, historyOverBudget, initialState, liveSourceIds, reducer } from './history';

const withSources = (...ids: string[]): Project => ({
  ...emptyProject('p', 48000),
  tracks: [newTrack('t', ids.map((id, i) => newClip(id, 0, 10, i * 10)))],
});

const edit = (s: EditorState, p: Project, label = 'x') => reducer(s, { type: 'edit', label, project: p });

describe('historial', () => {
  it('deshacer y rehacer', () => {
    let s = reducer(initialState(), { type: 'load', project: withSources('A') });
    s = edit(s, withSources('A', 'B'), 'Agregar');
    expect(s.past).toHaveLength(1);
    s = reducer(s, { type: 'undo' });
    expect([...liveSourceIds({ ...s, future: [] })]).toEqual(['A']);
    s = reducer(s, { type: 'redo' });
    expect(s.project.tracks[0].clips).toHaveLength(2);
  });

  it('preview + commit crea UN solo paso de historial', () => {
    let s = reducer(initialState(), { type: 'load', project: withSources('A') });
    const base = s.project;
    s = reducer(s, { type: 'preview', project: withSources('B') });
    s = reducer(s, { type: 'preview', project: withSources('C') });
    expect(s.past).toHaveLength(0);
    s = reducer(s, { type: 'commit', label: 'Mover' });
    expect(s.past).toHaveLength(1);
    expect(s.past[0].project).toBe(base);
    s = reducer(s, { type: 'undo' });
    expect(s.project).toBe(base);
  });

  it('commit sin cambios no ensucia el historial', () => {
    let s = reducer(initialState(), { type: 'load', project: withSources('A') });
    s = reducer(s, { type: 'preview', project: s.project });
    s = reducer(s, { type: 'commit', label: 'Nada' });
    expect(s.past).toHaveLength(0);
  });

  it('selecciona la primera pista al cargar y limpia selección de clips borrados', () => {
    let s = reducer(initialState(), { type: 'load', project: withSources('A') });
    expect(s.selectedTrack).toBe(s.project.tracks[0].id);
    const clipId = s.project.tracks[0].clips[0].id;
    s = reducer(s, { type: 'selectClip', id: clipId });
    s = edit(s, { ...s.project, tracks: [{ ...s.project.tracks[0], clips: [] }] });
    expect(s.selectedClip).toBeNull();
  });
});

describe('límite de memoria del historial', () => {
  // Cada source pesa 100 bytes
  const sizeOf = () => 100;

  it('no descarta nada si cabe', () => {
    let s = reducer(initialState(), { type: 'load', project: withSources('A') });
    s = edit(s, withSources('B'));
    expect(historyOverBudget(s, sizeOf, 1000)).toBe(0);
  });

  it('descarta los pasos más antiguos hasta caber', () => {
    let s = reducer(initialState(), { type: 'load', project: withSources('A') });
    s = edit(s, withSources('B'));
    s = edit(s, withSources('C'));
    s = edit(s, withSources('D'));
    // vivos: A, B, C (historial) + D (actual) = 400 bytes
    expect(historyOverBudget(s, sizeOf, 250)).toBe(2); // queda C + D
    expect(historyOverBudget(s, sizeOf, 50)).toBe(3); // lo actual nunca se descarta
  });
});
