import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { detectarCorteSilencioFinal } from "../lib/silencio";
import { formatearDuracion } from "../lib/format";

/**
 * Dibujo chiquito de la pista para cada fila de Admin > Catálogo
 * completo (pedido de Edgar, 14/12/2026: "para ver cuál tiene silencio
 * al final"). Usa los `peaks` que ya están guardados en la tabla tracks
 * (1200 puntos por tema), así que no hace falta bajar ningún audio.
 *
 * Los peaks de TODO el catálogo juntos pesan varios MB, así que no se
 * piden de una: cada fila pide los suyos recién cuando aparece en
 * pantalla (IntersectionObserver), y las filas que aparecen juntas se
 * agrupan en un solo pedido a Supabase.
 */

interface DatosOnda {
  peaks: number[] | null;
  duracion: number | null;
}

const BARRAS = 120;
// A partir de cuántos segundos de silencio al final vale la pena
// marcarlo (un fade-out normal dura unos pocos segundos).
const SILENCIO_A_MOSTRAR_SEG = 8;
// A partir de cuántos segundos se pinta como "conviene recortar".
const SILENCIO_LARGO_SEG = 15;

const cache = new Map<string, DatosOnda>();
const esperando = new Map<string, Array<(d: DatosOnda) => void>>();
let tandaProgramada: ReturnType<typeof setTimeout> | null = null;

function pedirOnda(id: string): Promise<DatosOnda> {
  const guardado = cache.get(id);
  if (guardado) return Promise.resolve(guardado);
  return new Promise((resolve) => {
    const lista = esperando.get(id) ?? [];
    lista.push(resolve);
    esperando.set(id, lista);
    if (!tandaProgramada) tandaProgramada = setTimeout(procesarTanda, 60);
  });
}

async function procesarTanda() {
  tandaProgramada = null;
  const ids = Array.from(esperando.keys()).slice(0, 40);
  if (ids.length === 0) return;
  const callbacks = new Map(ids.map((id) => [id, esperando.get(id) ?? []]));
  ids.forEach((id) => esperando.delete(id));
  if (esperando.size > 0) tandaProgramada = setTimeout(procesarTanda, 60);

  let filas: Array<{ id: string; peaks: number[] | null; duracion_seg: number | null }> = [];
  try {
    const { data, error } = await supabase.from("tracks").select("id, peaks, duracion_seg").in("id", ids);
    if (error) throw error;
    filas = (data ?? []) as typeof filas;
  } catch (e) {
    console.error("No se pudieron traer las ondas:", e);
  }
  const porId = new Map(filas.map((f) => [f.id, f]));
  for (const id of ids) {
    const f = porId.get(id);
    const datos: DatosOnda = { peaks: f?.peaks ?? null, duracion: f?.duracion_seg ?? null };
    // Si el pedido falló no se guarda en cache, así la próxima vez que
    // la fila aparezca se vuelve a intentar.
    if (f) cache.set(id, datos);
    callbacks.get(id)?.forEach((cb) => cb(datos));
  }
}

/** Para volver a pedir la onda de un tema después de recortarlo. */
export function olvidarOnda(id: string) {
  cache.delete(id);
}

function reducirABarras(peaks: number[], cantidad: number): number[] {
  const barras: number[] = [];
  const porBarra = peaks.length / cantidad;
  for (let i = 0; i < cantidad; i++) {
    const desde = Math.floor(i * porBarra);
    const hasta = Math.max(desde + 1, Math.floor((i + 1) * porBarra));
    let max = 0;
    for (let j = desde; j < hasta && j < peaks.length; j++) if (peaks[j] > max) max = peaks[j];
    barras.push(max);
  }
  return barras;
}

export default function OndaMiniatura({
  trackId,
  version = 0,
  onClick,
}: {
  trackId: string;
  /** Cambiarlo fuerza a volver a pedir la onda (después de un recorte). */
  version?: number;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [datos, setDatos] = useState<DatosOnda | null>(() => cache.get(trackId) ?? null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let vigente = true;
    pedirOnda(trackId).then((d) => {
      if (vigente) setDatos(d);
    });
    return () => {
      vigente = false;
    };
  }, [visible, trackId, version]);

  const peaks = datos?.peaks && datos.peaks.length > 0 ? datos.peaks : null;
  const duracion = datos?.duracion ?? null;

  let barras: number[] = [];
  let silencioSeg = 0;
  let barraCorte = BARRAS;
  if (peaks) {
    barras = reducirABarras(peaks, BARRAS);
    if (duracion && duracion > 0) {
      const corte = detectarCorteSilencioFinal(peaks, duracion);
      if (corte !== null) {
        silencioSeg = Math.max(0, duracion - corte);
        barraCorte = Math.min(BARRAS, Math.ceil((corte / duracion) * BARRAS));
      }
    }
  }
  const maximo = Math.max(0.05, ...barras);
  const mostrarSilencio = silencioSeg >= SILENCIO_A_MOSTRAR_SEG;
  const silencioLargo = silencioSeg >= SILENCIO_LARGO_SEG;

  const titulo = !datos
    ? "Cargando dibujo de la pista"
    : !peaks
      ? "Este tema todavía no tiene dibujo de la pista"
      : mostrarSilencio
        ? `Silencio al final: ${formatearDuracion(Math.round(silencioSeg))}`
        : "Sin silencio largo al final";

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      title={titulo}
      aria-label={titulo + (onClick ? ". Tocá para recortar." : "")}
      className="mt-1 flex items-center gap-2 w-full max-w-md appearance-none bg-transparent border-none p-0 cursor-pointer text-left"
    >
      <svg
        viewBox={`0 0 ${BARRAS} 20`}
        preserveAspectRatio="none"
        className="h-5 flex-1 min-w-0"
        aria-hidden="true"
      >
        {peaks ? (
          <>
            {mostrarSilencio && (
              <rect
                x={barraCorte}
                y={0}
                width={BARRAS - barraCorte}
                height={20}
                className={silencioLargo ? "fill-accent/15" : "fill-border/60"}
              />
            )}
            {barras.map((v, i) => {
              const alto = Math.max(0.6, (v / maximo) * 18);
              const enSilencio = mostrarSilencio && i >= barraCorte;
              return (
                <rect
                  key={i}
                  x={i + 0.15}
                  y={10 - alto / 2}
                  width={0.7}
                  height={alto}
                  className={enSilencio ? "fill-accent" : "fill-muted"}
                />
              );
            })}
          </>
        ) : (
          <line x1={0} y1={10} x2={BARRAS} y2={10} className="stroke-border" strokeWidth={1} strokeDasharray="2 2" />
        )}
      </svg>
      {mostrarSilencio && (
        <span
          className={`shrink-0 text-[11px] font-semibold whitespace-nowrap ${silencioLargo ? "text-accent" : "text-muted"}`}
        >
          {formatearDuracion(Math.round(silencioSeg))} de silencio
        </span>
      )}
    </button>
  );
}
