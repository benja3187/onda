import { useState } from 'react';
import { Effect, Project, Track } from '../project/model';
import { EFFECTS, EFFECT_TYPES, EffectType, ParamDef, matchingPreset, newEffect, param } from '../project/effects';
import { laneFor, pruneLanes } from '../project/automation';
import { updateTrack } from '../project/ops';

/**
 * Efectos de la pista elegida: agregar (con preset), activar/omitir, ordenar,
 * quitar y ajustar parámetros. Los deslizadores suenan en vivo y entran al
 * historial al soltarlos.
 */
interface Props {
  project: Project;
  track: Track;
  onPreview: (p: Project) => void;
  onCommit: (label: string) => void;
  onEdit: (p: Project, label: string) => void;
  /** Abre la automatización de un parámetro en la línea de tiempo. */
  onAutomate: (effectId: string, param: string) => void;
}

const fmt = (d: ParamDef, v: number) => {
  if (d.key === 'formant') return v >= 0.5 ? 'Sí' : 'No';
  if (d.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`;
  const dec = d.step < 1 ? 1 : 0;
  return `${v > 0 && d.unit === 'dB' ? '+' : ''}${v.toFixed(dec)}${d.unit && d.unit !== ':1' ? ` ${d.unit}` : d.unit}`;
};

/** Deslizador lineal o logarítmico (frecuencias) de 0..1000. */
const toSlider = (d: ParamDef, v: number) =>
  d.log ? (Math.log(v / d.min) / Math.log(d.max / d.min)) * 1000 : ((v - d.min) / (d.max - d.min)) * 1000;
const fromSlider = (d: ParamDef, x: number) => {
  const u = x / 1000;
  const v = d.log ? d.min * Math.pow(d.max / d.min, u) : d.min + (d.max - d.min) * u;
  return Math.round(v / d.step) * d.step;
};

export function EffectsPanel({ project, track, onPreview, onCommit, onEdit, onAutomate }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const setEffects = (effects: Effect[]) => updateTrack(project, track.id, (t) => pruneLanes({ ...t, effects }));
  const patch = (e: Effect, p: Partial<Effect>) => setEffects(track.effects.map((x) => (x.id === e.id ? { ...x, ...p } : x)));
  const commitOn = (label: string) => ({
    onPointerUp: () => onCommit(label),
    onKeyUp: () => onCommit(label),
    onBlur: () => onCommit(label),
  });

  const move = (i: number, d: -1 | 1) => {
    const list = [...track.effects];
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    onEdit(setEffects(list), 'Reordenar efectos');
  };

  return (
    <div className="fx">
      {track.effects.length === 0 && <p className="muted hint">Sin efectos. Se aplican en orden, de arriba hacia abajo.</p>}
      {track.effects.map((e, i) => {
        const def = EFFECTS[e.type as EffectType];
        if (!def) return null;
        const preset = matchingPreset(e);
        const isOpen = open === e.id;
        return (
          <div key={e.id} className={`fx-card${e.bypass ? ' off' : ''}`}>
            <div className="fx-top">
              <button
                className={`fx-power${e.bypass ? '' : ' on'}`}
                aria-pressed={!e.bypass}
                aria-label={`${e.bypass ? 'Activar' : 'Omitir'} ${def.name}`}
                onClick={() => onEdit(patch(e, { bypass: !e.bypass }), e.bypass ? 'Activar efecto' : 'Omitir efecto')}
              >
                ⏻
              </button>
              <button className="fx-name" onClick={() => setOpen(isOpen ? null : e.id)} aria-expanded={isOpen}>
                {def.name}
                <span className="muted"> · {preset ?? 'Personalizado'}</span>
              </button>
              <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir efecto">↑</button>
              <button onClick={() => move(i, 1)} disabled={i === track.effects.length - 1} aria-label="Bajar efecto">↓</button>
              <button
                aria-label={`Quitar ${def.name}`}
                onClick={() => onEdit(setEffects(track.effects.filter((x) => x.id !== e.id)), 'Quitar efecto')}
              >
                🗑
              </button>
            </div>
            {isOpen && (
              <div className="fx-body">
                <label className="mx-ctl">
                  <span>Preset</span>
                  <select
                    value={preset ?? ''}
                    aria-label={`Preset de ${def.name}`}
                    onChange={(ev) => {
                      const values = def.presets[ev.target.value];
                      if (values) onEdit(patch(e, { params: { ...e.params, ...values } }), `Preset ${ev.target.value}`);
                    }}
                  >
                    {!preset && <option value="">Personalizado</option>}
                    {Object.keys(def.presets).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <b />
                </label>
                {def.params.map((d) => {
                  const v = param(e, d.key);
                  const lane = d.auto ? laneFor(track, { kind: 'fx', effectId: e.id, param: d.key }) : undefined;
                  const automated = !!lane?.enabled && lane.points.length > 0;
                  return (
                    <label key={d.key} className="mx-ctl fx-param">
                      <span>{d.label}</span>
                      <input
                        type="range"
                        min={0}
                        max={1000}
                        step={d.log ? 1 : Math.max(1, (d.step / (d.max - d.min)) * 1000)}
                        value={toSlider(d, v)}
                        disabled={automated}
                        aria-label={`${def.name} ${d.label}`}
                        onChange={(ev) => onPreview(patch(e, { params: { ...e.params, [d.key]: fromSlider(d, Number(ev.target.value)) } }))}
                        {...commitOn(`${def.name}: ${d.label}`)}
                      />
                      <b>
                        {automated ? 'Autom.' : fmt(d, v)}
                        {d.auto && (
                          <button
                            className={`fx-auto${automated ? ' on' : ''}`}
                            title="Automatizar en la línea de tiempo"
                            aria-label={`Automatizar ${d.label}`}
                            onClick={(ev) => {
                              ev.preventDefault();
                              onAutomate(e.id, d.key);
                            }}
                          >
                            〽
                          </button>
                        )}
                      </b>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      <label className="fx-add">
        <span>+ Efecto</span>
        <select
          value=""
          aria-label="Agregar efecto"
          onChange={(ev) => {
            const type = ev.target.value as EffectType;
            if (!type) return;
            const firstPreset = Object.keys(EFFECTS[type].presets)[0];
            const fx = newEffect(type, type === 'eq3' || type === 'eq5' ? undefined : firstPreset);
            onEdit(setEffects([...track.effects, fx]), `Agregar ${EFFECTS[type].name}`);
            setOpen(fx.id);
          }}
        >
          <option value="">Elegir…</option>
          {EFFECT_TYPES.map((t) => (
            <option key={t} value={t}>
              {EFFECTS[t].name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
