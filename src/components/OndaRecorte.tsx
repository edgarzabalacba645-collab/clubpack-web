import { useEffect, useRef } from "react";
import { formatearDuracion } from "../lib/format";

// Mismo gris que usa la onda del reproductor global (ver player.tsx) —
// para que esto se sienta parte del mismo sistema visual.
const COLOR_BARRA = "#c7c3b8";

/**
 * Dibuja la onda del audio (a partir de `peaks`, picos 0..1 — ver
 * lib/silencio.ts) con la parte que se va a descartar (después de
 * `finSeg`) tapada por una máscara de color, y deja arrastrar en
 * cualquier punto para mover el corte. Pensado para vivir dentro de
 * EditorRecorteSilencio, que decide CUÁNDO mostrar esto (un archivo
 * muy largo usa un modo manual en vez de esto — ver ahí el porqué).
 *
 * La onda en sí se dibuja en un <canvas> UNA sola vez (y de nuevo si
 * cambian los peaks o el tamaño disponible) — separado a propósito del
 * punto de corte: arrastrar no tiene que volver a dibujar hasta 1200
 * barras en cada movimiento del dedo/mouse, alcanza con mover la
 * máscara semitransparente de encima, que es muchísimo más liviano.
 */
export default function OndaRecorte({
  peaks,
  duracionSeg,
  finSeg,
  onCambiarFin,
  posicionSeg,
}: {
  peaks: number[];
  duracionSeg: number;
  finSeg: number;
  onCambiarFin: (seg: number) => void;
  /** Dónde va la escucha de prueba (línea fina), o null si no suena. */
  posicionSeg?: number | null;
}) {
  const contenedorRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const contenedor = contenedorRef.current;
    const canvas = canvasRef.current;
    if (!contenedor || !canvas) return;

    function dibujar() {
      if (!contenedor || !canvas) return;
      const ancho = contenedor.clientWidth;
      const alto = contenedor.clientHeight;
      if (ancho === 0 || alto === 0) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = ancho * dpr;
      canvas.height = alto * dpr;
      canvas.style.width = `${ancho}px`;
      canvas.style.height = `${alto}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, ancho, alto);
      ctx.fillStyle = COLOR_BARRA;
      const anchoBarra = ancho / peaks.length;
      for (let i = 0; i < peaks.length; i++) {
        const h = Math.max(2, peaks[i] * alto);
        ctx.fillRect(i * anchoBarra, (alto - h) / 2, Math.max(1, anchoBarra - 1), h);
      }
    }

    dibujar();
    const obs = new ResizeObserver(dibujar);
    obs.observe(contenedor);
    return () => obs.disconnect();
  }, [peaks]);

  function segDesdeClientX(clientX: number): number | null {
    const el = contenedorRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0) return null;
    const proporcion = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return proporcion * duracionSeg;
  }

  function alPresionar(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const seg = segDesdeClientX(e.clientX);
    if (seg != null) onCambiarFin(seg);
  }

  function alMover(e: React.PointerEvent<HTMLDivElement>) {
    if (e.buttons !== 1) return;
    const seg = segDesdeClientX(e.clientX);
    if (seg != null) onCambiarFin(seg);
  }

  const proporcionCorte = duracionSeg > 0 ? Math.min(1, Math.max(0, finSeg / duracionSeg)) : 1;

  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={contenedorRef}
        onPointerDown={alPresionar}
        onPointerMove={alMover}
        className="relative h-16 rounded-lg bg-cream-soft overflow-hidden cursor-ew-resize touch-none select-none"
      >
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
        {/* Zona que se va a descartar — se mueve sola (solo left/width),
            sin tener que volver a dibujar la onda del canvas de arriba. */}
        <div
          className="absolute top-0 bottom-0 right-0 bg-accent/25 pointer-events-none"
          style={{ left: `${proporcionCorte * 100}%` }}
        />
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-accent pointer-events-none"
          style={{ left: `${proporcionCorte * 100}%` }}
        />
        {posicionSeg != null && duracionSeg > 0 && (
          <div
            className="absolute top-0 bottom-0 w-px bg-ink pointer-events-none"
            style={{ left: `${Math.min(100, Math.max(0, (posicionSeg / duracionSeg) * 100))}%` }}
          />
        )}
      </div>
      <div className="flex justify-between text-xs text-muted">
        <span>0:00</span>
        <span>{formatearDuracion(Math.round(duracionSeg))}</span>
      </div>
    </div>
  );
}
