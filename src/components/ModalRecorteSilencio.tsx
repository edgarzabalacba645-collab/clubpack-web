import { useEffect, useState } from "react";
import { ApiError, calcularPeaksTrack, obtenerUrlDescarga, recortarSilencioTrack } from "../lib/api";
import { mensajeErrorAmigable } from "../lib/format";
import EditorRecorteSilencio, { type ValorRecorte } from "./EditorRecorteSilencio";

/**
 * Modal de Admin para recortar el silencio final de un track que YA
 * está en el catálogo — a pedido de Edgar (ver CatalogoCompletoTab en
 * AdminPage.tsx, que abre esto desde el botón "Recortar silencio" de
 * cada fila). Usa el mismo EditorRecorteSilencio que SubirTrackPage,
 * alimentado con los peaks que el track ya tiene guardados (ver
 * audio.py::calcular_peaks) en vez de decodificar el audio entero —
 * así funciona igual de liviano sea cual sea la duración del track.
 */
export default function ModalRecorteSilencio({
  trackId,
  titulo,
  onCerrar,
  onRecortado,
}: {
  trackId: string;
  titulo: string;
  onCerrar: () => void;
  onRecortado: () => void;
}) {
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [datos, setDatos] = useState<{ url: string; duracionSeg: number | null; peaks: number[] | null } | null>(
    null,
  );
  const [calculandoPeaks, setCalculandoPeaks] = useState(false);
  const [valor, setValor] = useState<ValorRecorte | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  useEffect(() => {
    void cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId]);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      // registrar=false: esto es Admin mirando la onda, no una descarga
      // real — no tiene que contar para el Top 50 ni para nada más.
      const resp = await obtenerUrlDescarga(trackId, false);
      setDatos({ url: resp.url, duracionSeg: resp.duracion_seg, peaks: resp.peaks });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function calcularVistaPrevia() {
    setCalculandoPeaks(true);
    setError(null);
    try {
      await calcularPeaksTrack(trackId);
      await cargar();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCalculandoPeaks(false);
    }
  }

  async function confirmar() {
    if (!valor) return;
    setConfirmando(true);
    setError(null);
    try {
      await recortarSilencioTrack(trackId, valor.finSeg);
      onRecortado();
      onCerrar();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
      setConfirmando(false);
    }
  }

  // No habilita "Confirmar" sin un recorte real — evita un viaje al
  // servidor que el propio backend igual va a rechazar (ver
  // /tracks/{id}/recortar-silencio: "no hay nada para recortar").
  const hayRecorteReal =
    valor != null && (datos?.duracionSeg == null || valor.finSeg < datos.duracionSeg - 0.5);

  return (
    <div className="fixed inset-0 bg-overlay flex items-center justify-center z-50 px-4">
      <div className="bg-card rounded-2xl p-6 max-w-lg w-full flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display font-bold text-lg m-0">Recortar silencio final</h2>
          <button
            type="button"
            onClick={onCerrar}
            className="text-sm font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer shrink-0"
          >
            Cerrar
          </button>
        </div>
        <p className="text-sm text-muted m-0 truncate">{titulo}</p>

        {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
        {cargando && <p className="text-sm text-muted m-0">Cargando…</p>}

        {!cargando && datos && (
          <div className="flex flex-col gap-2">
            <EditorRecorteSilencio
              url={datos.url}
              peaksConocidos={datos.peaks}
              duracionConocidaSeg={datos.duracionSeg}
              onCambiar={setValor}
            />
            {!datos.peaks && (
              <button
                type="button"
                onClick={calcularVistaPrevia}
                disabled={calculandoPeaks}
                className="self-start text-xs font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
              >
                {calculandoPeaks
                  ? "Generando…"
                  : "Generar vista previa con la onda (puede tardar unos segundos)"}
              </button>
            )}
          </div>
        )}

        <div className="flex gap-3">
          <button
            type="button"
            onClick={confirmar}
            disabled={!hayRecorteReal || confirmando}
            className="text-sm font-semibold bg-accent text-white px-5 py-2.5 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
          >
            {confirmando ? "Recortando…" : "Confirmar recorte"}
          </button>
          <button
            type="button"
            onClick={onCerrar}
            disabled={confirmando}
            className="text-sm font-semibold text-muted hover:text-ink px-3 py-2.5 appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
