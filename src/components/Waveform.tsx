import { useEffect, useRef } from 'react';
import { Segment, boundaries, totalLength } from '../audio/timeline';
import { peaks } from '../audio/sources';
import { engine } from '../audio/engine';

interface Props {
  segments: Segment[];
  viewStart: number;
  samplesPerPx: number;
  cursor: number;
  sel: [number, number] | null;
  playing: boolean;
  onCursor: (pos: number) => void;
  onSelect: (sel: [number, number] | null) => void;
  onWidth: (w: number) => void;
  onScroll: (deltaSamples: number) => void;
  onZoom: (factor: number, anchorSample: number) => void;
}

const COLORS = {
  bg: '#14171d',
  wave: '#5eead4',
  waveSel: '#0f1115',
  sel: '#5eead4',
  cursor: '#fbbf24',
  play: '#f472b6',
  grid: '#232833',
  seam: '#3b4252',
};

export function Waveform(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x0: number; s0: number; moved: boolean } | null>(null);
  const size = useRef({ w: 300, h: 160 });
  const props = useRef(p);
  props.current = p;

  // Tamaño responsivo
  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      size.current = { w: Math.max(50, Math.floor(r.width)), h: Math.max(80, Math.floor(r.height)) };
      p.onWidth(size.current.w);
      draw();
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draw = () => {
    const c = canvas.current;
    if (!c) return;
    const { w, h } = size.current;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = h * dpr;
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { segments, viewStart, samplesPerPx, sel } = props.current;
    g.fillStyle = COLORS.bg;
    g.fillRect(0, 0, w, h);
    const mid = h / 2;
    g.fillStyle = COLORS.grid;
    g.fillRect(0, mid, w, 1);

    const toX = (s: number) => (s - viewStart) / samplesPerPx;

    // Selección
    if (sel) {
      const x0 = Math.max(0, toX(sel[0]));
      const x1 = Math.min(w, toX(sel[1]));
      if (x1 > x0) {
        g.fillStyle = COLORS.sel;
        g.globalAlpha = 0.85;
        g.fillRect(x0, 0, x1 - x0, h);
        g.globalAlpha = 1;
      }
    }

    // Onda
    const total = totalLength(segments);
    const visibleW = Math.min(w, Math.ceil(toX(total)));
    if (visibleW > 0) {
      const { min, max } = peaks(segments, viewStart, samplesPerPx, visibleW);
      for (let x = 0; x < visibleW; x++) {
        const s = viewStart + x * samplesPerPx;
        const inSel = sel && s >= sel[0] && s < sel[1];
        g.fillStyle = inSel ? COLORS.waveSel : COLORS.wave;
        const y0 = mid - max[x] * (mid - 4);
        const y1 = mid - min[x] * (mid - 4);
        g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }

    // Uniones entre segmentos (donde cortaste/pegaste)
    g.fillStyle = COLORS.seam;
    for (const b of boundaries(segments)) {
      const x = toX(b);
      if (x >= 0 && x <= w) g.fillRect(Math.round(x), 0, 1, h);
    }
    // Fin del audio
    const xe = toX(total);
    if (xe < w) {
      g.fillStyle = '#0b0d11';
      g.fillRect(Math.max(0, xe), 0, w - xe, h);
    }
  };

  // Redibujar cuando cambian datos
  useEffect(draw, [p.segments, p.viewStart, p.samplesPerPx, p.sel]);

  // Cursor y cabezal de reproducción (capa aparte, se anima sin redibujar la onda)
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const c = overlay.current;
      if (c) {
        const { w, h } = size.current;
        const dpr = window.devicePixelRatio || 1;
        if (c.width !== w * dpr) {
          c.width = w * dpr;
          c.height = h * dpr;
          c.style.width = `${w}px`;
          c.style.height = `${h}px`;
        }
        const g = c.getContext('2d')!;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const { viewStart, samplesPerPx, cursor, playing } = props.current;
        const cx = (cursor - viewStart) / samplesPerPx;
        g.fillStyle = COLORS.cursor;
        if (cx >= 0 && cx <= w) g.fillRect(Math.round(cx) - 1, 0, 2, h);
        if (playing) {
          const px = (engine.position() - viewStart) / samplesPerPx;
          g.fillStyle = COLORS.play;
          if (px >= 0 && px <= w) g.fillRect(Math.round(px) - 1, 0, 2, h);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const sampleAt = (clientX: number) => {
    const r = wrap.current!.getBoundingClientRect();
    const { viewStart, samplesPerPx, segments } = props.current;
    const s = viewStart + (clientX - r.left) * samplesPerPx;
    return Math.max(0, Math.min(totalLength(segments), Math.round(s)));
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { x0: e.clientX, s0: sampleAt(e.clientX), moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x0) > 4) d.moved = true;
    if (d.moved) {
      const s = sampleAt(e.clientX);
      p.onSelect([Math.min(d.s0, s), Math.max(d.s0, s)]);
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      p.onSelect(null);
      p.onCursor(sampleAt(e.clientX));
    } else {
      const s = sampleAt(e.clientX);
      p.onCursor(Math.min(d.s0, s));
    }
  };

  // Rueda: desplazar; Ctrl/⌘ + rueda (o pellizco en trackpad): zoom
  useEffect(() => {
    const el = wrap.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { samplesPerPx } = props.current;
      if (e.ctrlKey || e.metaKey) {
        props.current.onZoom(Math.exp(e.deltaY * 0.01), sampleAt(e.clientX));
      } else {
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        props.current.onScroll(d * samplesPerPx);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={wrap}
      className="wave"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => (drag.current = null)}
    >
      <canvas ref={canvas} />
      <canvas ref={overlay} className="overlay" />
    </div>
  );
}
