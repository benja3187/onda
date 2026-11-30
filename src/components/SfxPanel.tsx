import { useEffect, useMemo, useRef, useState } from 'react';
import { SFX, SFX_TYPES, SfxParams, SfxType, generateSfx } from '../project/sfx';
import { LibraryItem, addToLibrary, listLibrary, loadLibrarySource, removeFromLibrary, updateLibraryItem } from '../state/persist';
import { addSource, Source } from '../audio/sources';
import { engine, decodeFile, resampleChannels } from '../audio/engine';

/**
 * Efectos de sonido: generador (síntesis) y biblioteca local (importar,
 * etiquetar, buscar). "Agregar" pone el SFX en el cursor, en una pista SFX.
 */
interface Props {
  sampleRate: number;
  /** Agrega el audio como clip en el cursor (en la pista SFX). */
  onInsert: (src: Source, label: string) => void;
  say: (msg: string, ms?: number) => void;
  setBusy: (label: string | null) => void;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function SfxPanel({ sampleRate, onInsert, say, setBusy }: Props) {
  const [tab, setTab] = useState<'gen' | 'lib'>('gen');
  const [type, setType] = useState<SfxType>('whoosh');
  const [params, setParams] = useState<SfxParams>({ ...SFX.whoosh.def, seed: 1 });
  const [lib, setLib] = useState<LibraryItem[]>([]);
  const [query, setQuery] = useState('');
  const fileIn = useRef<HTMLInputElement>(null);

  const refresh = () => listLibrary().then(setLib).catch(() => {});
  useEffect(() => {
    refresh();
  }, []);

  const pick = (t: SfxType) => {
    setType(t);
    setParams({ ...SFX[t].def, seed: params.seed });
  };
  const render = () => generateSfx(type, params, sampleRate);
  const label = `${SFX[type].name}`;

  const filtered = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return lib;
    return lib.filter((i) => norm(`${i.name} ${i.tags.join(' ')}`).includes(q));
  }, [lib, query]);

  const libSource = async (item: LibraryItem) => {
    const src = await loadLibrarySource(item, sampleRate, resampleChannels);
    if (!src) say('No se encontró el audio de ese SFX');
    return src;
  };

  const importToLib = async (files: FileList | null) => {
    const list = files ? Array.from(files) : [];
    if (!list.length) return;
    setBusy('Agregando a la biblioteca…');
    let ok = 0;
    try {
      for (const f of list) {
        try {
          const ch = await decodeFile(f);
          const src = addSource(f.name, sampleRate, ch);
          await addToLibrary(src, f.name.replace(/\.[^.]+$/, ''), []);
          ok++;
        } catch (e) {
          console.error(e);
        }
      }
    } finally {
      setBusy(null);
    }
    await refresh();
    say(ok === list.length ? `${ok} SFX en la biblioteca` : `Se agregaron ${ok} de ${list.length} (algunos no se pudieron leer)`);
  };

  return (
    <div className="sfx">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'gen'} className={tab === 'gen' ? 'on' : ''} onClick={() => setTab('gen')}>
          Generar
        </button>
        <button role="tab" aria-selected={tab === 'lib'} className={tab === 'lib' ? 'on' : ''} onClick={() => setTab('lib')}>
          Biblioteca ({lib.length})
        </button>
      </div>

      {tab === 'gen' ? (
        <div className="sfx-gen">
          <div className="chips">
            {SFX_TYPES.map((t) => (
              <button key={t} className={t === type ? 'chip on' : 'chip'} aria-pressed={t === type} onClick={() => pick(t)}>
                {SFX[t].name}
              </button>
            ))}
          </div>
          <label className="mx-ctl">
            <span>Duración</span>
            <input
              type="range"
              min={SFX[type].min}
              max={SFX[type].max}
              step={0.05}
              value={params.duration}
              aria-label="Duración del SFX"
              onChange={(e) => setParams({ ...params, duration: Number(e.target.value) })}
            />
            <b>{params.duration.toFixed(2)} s</b>
          </label>
          <label className="mx-ctl">
            <span>Tono</span>
            <input
              type="range"
              min={-12}
              max={12}
              step={1}
              value={params.pitch}
              aria-label="Tono del SFX"
              onChange={(e) => setParams({ ...params, pitch: Number(e.target.value) })}
            />
            <b>
              {params.pitch > 0 ? '+' : ''}
              {params.pitch} st
            </b>
          </label>
          <label className="mx-ctl">
            <span>Intensidad</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={params.intensity}
              aria-label="Intensidad del SFX"
              onChange={(e) => setParams({ ...params, intensity: Number(e.target.value) })}
            />
            <b>{params.intensity} %</b>
          </label>
          <div className="grid">
            <button className="tool" onClick={() => engine.preview(render(), sampleRate)}>
              <span className="ico">▶</span>
              <span>Escuchar</span>
            </button>
            <button className="tool" onClick={() => setParams({ ...params, seed: (params.seed ?? 1) + 1 })} title="Otra variación al azar">
              <span className="ico">🎲</span>
              <span>Variar</span>
            </button>
            <button className="tool primary" onClick={() => onInsert(addSource(label, sampleRate, render()), `Agregar ${label}`)}>
              <span className="ico">＋</span>
              <span>Al cursor</span>
            </button>
            <button
              className="tool"
              onClick={async () => {
                await addToLibrary(addSource(label, sampleRate, render()), label, [type, 'generado']);
                await refresh();
                say(`${label} guardado en la biblioteca`);
              }}
            >
              <span className="ico">⭳</span>
              <span>Guardar</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="sfx-lib">
          <div className="lib-top">
            <input
              type="search"
              placeholder="Buscar por nombre o etiqueta…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Buscar en la biblioteca"
            />
            <button onClick={() => fileIn.current?.click()}>Importar</button>
            <input
              ref={fileIn}
              type="file"
              accept="audio/*,video/*"
              multiple
              hidden
              data-testid="lib-import"
              onChange={(e) => {
                importToLib(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
          {filtered.length === 0 && (
            <p className="muted hint">{lib.length ? 'Nada coincide con la búsqueda.' : 'La biblioteca está vacía. Importa SFX o guarda los que generes.'}</p>
          )}
          <ul className="lib-list">
            {filtered.map((item) => (
              <li key={item.id}>
                <div className="lib-row">
                  <button
                    aria-label={`Escuchar ${item.name}`}
                    onClick={async () => {
                      const s = await libSource(item);
                      if (s) engine.preview(s.channels, s.sampleRate);
                    }}
                  >
                    ▶
                  </button>
                  <span className="lib-name" title={item.name}>
                    {item.name}
                    <span className="muted"> · {item.seconds.toFixed(1)} s</span>
                  </span>
                  <button
                    aria-label={`Agregar ${item.name} al cursor`}
                    onClick={async () => {
                      const s = await libSource(item);
                      if (s) onInsert(s, `Agregar ${item.name}`);
                    }}
                  >
                    ＋
                  </button>
                  <button
                    aria-label={`Quitar ${item.name} de la biblioteca`}
                    onClick={async () => {
                      if (!window.confirm(`¿Quitar "${item.name}" de la biblioteca?`)) return;
                      await removeFromLibrary(item.id);
                      await refresh();
                    }}
                  >
                    🗑
                  </button>
                </div>
                <input
                  className="lib-tags"
                  defaultValue={item.tags.join(', ')}
                  placeholder="etiquetas, separadas por comas"
                  aria-label={`Etiquetas de ${item.name}`}
                  onBlur={async (e) => {
                    const tags = e.target.value.split(',').map((t) => t.trim()).filter(Boolean);
                    if (tags.join() === item.tags.join()) return;
                    await updateLibraryItem({ ...item, tags });
                    await refresh();
                  }}
                />
              </li>
            ))}
          </ul>
          <p className="muted hint">
            SFX gratis para descargar:{' '}
            <a href="https://freesound.org" target="_blank" rel="noreferrer">
              Freesound
            </a>{' '}
            ·{' '}
            <a href="https://pixabay.com/sound-effects/" target="_blank" rel="noreferrer">
              Pixabay
            </a>
            . Después usa "Importar".
          </p>
        </div>
      )}
    </div>
  );
}
