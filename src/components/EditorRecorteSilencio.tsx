import { useEffect, useState } from "react";
import { formatearDuracion } from "../lib/format";
import {
  detectarCorteSilencioFinal,
  generarPeaksDesdeArchivo,
  leerDuracionLiviana,
  UMBRAL_ONDA_COMPLETA_SEG,
} from "../lib/silencio";
import OndaRecorte from "./OndaRecorte";

export interface ValorRecorte {
  /** Segundo (sobre el audio tal como está HOY) donde cortar — todo lo que sigue se descarta. */
  finSeg: number;
  duracionSeg: number;
}

type Modo =
  | { tipo: "cargando" }
  | { tipo: "onda"; peaks: number[]; duracionSeg: number }
  | { tipo: "manual"; duracionSeg: number | null };

/**
 * Editor de "recorte de silencio final" — a pedido de Edgar: hay temas
 * grabados con 1-2 minutos de silencio pegados al final, como parte del
 * mismo archivo. Muestra la onda del audio, sugiere automáticamente
 * dónde empieza ese silencio (ver lib/silencio.ts) y deja ajustar el
 * punto a mano arrastrando antes de confirmar.
 *
 * Se usa en dos lugares, con dos formas de alimentarlo (pasar UNA de
 * las dos, nunca ambas):
 *   - SubirTrackPage: `archivo` (un File local, recién elegido, TODAVÍA
 *     no subido a ningún lado) — acá este componente decodifica el
 *     audio en el navegador para generar la onda.
 *   - AdminPage > Catálogo completo: `url` + `peaksConocidos` +
 *     `duracionConocidaSeg`, el track YA está en el catálogo y ya tiene
 *     los peaks calculados (ver audio.py::calcular_peaks) — no hace
 *     falta decodificar nada, se usan directo.
 *
 * Llama a `onCambiar` cada vez que hay (o deja de haber) un punto de
 * corte válido — null mientras no hay nada que mandar al backend
 * todavía (cargando, o modo manual sin completar).
 */
export default function EditorRecorteSilencio({
  archivo,
  url,
  peaksConocidos,
  duracionConocidaSeg,
  onCambiar,
}: {
  archivo?: File;
  url?: string;
  peaksConocidos?: number[] | null;
  duracionConocidaSeg?: number | null;
  onCambiar: (valor: ValorRecorte | null) => void;
}) {
  const [modo, setModo] = useState<Modo>({ tipo: "cargando" });
  const [finSeg, setFinSeg] = useState<number | null>(null);
  const [errorOnda, setErrorOnda] = useState<string | null>(null);
  // Input manual (modo "manual"): minutos/segundos como texto, para no
  // forzar un número válido mientras el admin todavía está escribiendo.
  const [minutosTexto, setMinutosTexto] = useState("");
  const [segundosTexto, setSegundosTexto] = useState("");
  const [urlLocalArchivo, setUrlLocalArchivo] = useState<string | null>(null);

  // Decide el modo y, si corresponde, genera/usa la onda — ver el
  // docstring de arriba para cuándo se usa cada rama.
  useEffect(() => {
    let cancelado = false;
    setModo({ tipo: "cargando" });
    setFinSeg(null);
    setErrorOnda(null);
    setMinutosTexto("");
    setSegundosTexto("");

    function aplicarOnda(peaks: number[], duracionSeg: number) {
      if (cancelado) return;
      const sugerido = detectarCorteSilencioFinal(peaks, duracionSeg) ?? duracionSeg;
      setModo({ tipo: "onda", peaks, duracionSeg });
      setFinSeg(sugerido);
    }

    async function cargar() {
      // Caso "track ya en el catálogo": viene con peaksConocidos
      // (array, o null si ese track todavía no los tiene calculados) —
      // nunca hace falta descargar/decodificar nada acá.
      if (peaksConocidos !== undefined) {
        if (peaksConocidos && duracionConocidaSeg) {
          aplicarOnda(peaksConocidos, duracionConocidaSeg);
        } else if (!cancelado) {
          setModo({ tipo: "manual", duracionSeg: duracionConocidaSeg ?? null });
        }
        return;
      }

      // Caso "archivo local recién elegido": primero la duración
      // liviana (sin decodificar todo) para decidir si vale la pena
      // generar la onda completa.
      if (!archivo) return;
      const duracion = await leerDuracionLiviana(archivo);
      if (cancelado) return;

      if (duracion == null || duracion > UMBRAL_ONDA_COMPLETA_SEG) {
        setModo({ tipo: "manual", duracionSeg: duracion });
        return;
      }

      const resultado = await generarPeaksDesdeArchivo(archivo);
      if (cancelado) return;
      if (!resultado) {
        setErrorOnda(
          "No se pudo generar la vista previa de este audio — igual podés escribir el punto de corte a mano.",
        );
        setModo({ tipo: "manual", duracionSeg: duracion });
        return;
      }
      aplicarOnda(resultado.peaks, resultado.duracionSeg);
    }

    void cargar();
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archivo, peaksConocidos, duracionConocidaSeg]);

  // URL local para el <audio> de escucha del modo manual con archivo
  // (en el modo "onda" no hace falta: ahí ya se ve/mueve directo en la onda).
  useEffect(() => {
    if (!archivo) {
      setUrlLocalArchivo(null);
      return;
    }
    const u = URL.createObjectURL(archivo);
    setUrlLocalArchivo(u);
    return () => URL.revokeObjectURL(u);
  }, [archivo]);

  // Avisa a quien nos contiene cada vez que cambia el punto de corte —
  // así SubirTrackPage/AdminPage siempre tienen el valor más nuevo para
  // mandar al backend al confirmar. null = todavía no hay nada que mandar.
  useEffect(() => {
    if (modo.tipo === "onda" && finSeg != null) {
      onCambiar({ finSeg, duracionSeg: modo.duracionSeg });
    } else if (modo.tipo === "manual" && finSeg != null) {
      onCambiar({ finSeg, duracionSeg: modo.duracionSeg ?? finSeg });
    } else {
      onCambiar(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo, finSeg]);

  if (modo.tipo === "cargando") {
    return <p className="text-xs text-muted m-0">Generando vista previa del audio…</p>;
  }

  if (modo.tipo === "manual") {
    const duracionTotal = modo.duracionSeg;

    function aplicarManual(minTexto: string, segTexto: string) {
      if (!minTexto && !segTexto) {
        setFinSeg(null);
        return;
      }
      const min = Number(minTexto) || 0;
      const seg = Number(segTexto) || 0;
      const total = min * 60 + seg;
      setFinSeg(duracionTotal != null ? Math.min(total, duracionTotal) : total);
    }

    const recortaAlgo = finSeg != null && duracionTotal != null && finSeg < duracionTotal - 0.5;

    return (
      <div className="flex flex-col gap-2 bg-cream-soft rounded-xl p-3">
        <p className="text-xs text-muted m-0">
          {errorOnda ||
            "Es un archivo largo — no se genera la vista previa automática. Escuchalo para encontrar dónde empieza el silencio y escribilo acá:"}
        </p>
        <audio controls preload="none" src={url ?? urlLocalArchivo ?? undefined} className="w-full h-9" />
        <div className="flex items-center gap-2 flex-wrap">
          <label className="text-xs font-semibold text-body">Recortar desde</label>
          <input
            type="number"
            min={0}
            value={minutosTexto}
            onChange={(e) => {
              setMinutosTexto(e.target.value);
              aplicarManual(e.target.value, segundosTexto);
            }}
            placeholder="min"
            className="w-16 px-2 py-1 rounded-lg border border-border text-sm bg-card"
          />
          <span className="text-sm text-muted">:</span>
          <input
            type="number"
            min={0}
            max={59}
            value={segundosTexto}
            onChange={(e) => {
              setSegundosTexto(e.target.value);
              aplicarManual(minutosTexto, e.target.value);
            }}
            placeholder="seg"
            className="w-16 px-2 py-1 rounded-lg border border-border text-sm bg-card"
          />
          {duracionTotal != null && (
            <span className="text-xs text-muted">de {formatearDuracion(Math.round(duracionTotal))}</span>
          )}
        </div>
        {recortaAlgo && duracionTotal != null && finSeg != null && (
          <p className="text-xs text-muted m-0">
            Se recortarán los últimos {formatearDuracion(Math.round(duracionTotal - finSeg))}.
          </p>
        )}
      </div>
    );
  }

  // modo.tipo === "onda"
  const recortaAlgo = finSeg != null && finSeg < modo.duracionSeg - 0.5;
  return (
    <div className="flex flex-col gap-2">
      <OndaRecorte
        peaks={modo.peaks}
        duracionSeg={modo.duracionSeg}
        finSeg={finSeg ?? modo.duracionSeg}
        onCambiarFin={setFinSeg}
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted m-0">
          {recortaAlgo && finSeg != null
            ? `Se recortarán los últimos ${formatearDuracion(Math.round(modo.duracionSeg - finSeg))} de silencio.`
            : "Sin recorte — arrastrá sobre la onda para marcar dónde empieza el silencio."}
        </p>
        {recortaAlgo && (
          <button
            type="button"
            onClick={() => setFinSeg(modo.duracionSeg)}
            className="text-xs font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer shrink-0"
          >
            Restablecer
          </button>
        )}
      </div>
    </div>
  );
}
