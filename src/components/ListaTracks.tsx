import type { ReactNode } from "react";
import { formatearBpm, formatearDuracion } from "../lib/format";
import type { TrackResumen } from "../lib/tracks";
import { usePlayer } from "../lib/player";
import { AVISO_OFFLINE_POR_LISTA } from "../lib/offline";
import { usePrecargaUrls } from "../lib/precargaUrls";
import MenuContextualTrack, { subtituloTrack } from "./MenuContextualTrack";
import PortadaReproducir, { MarcasFila } from "./PortadaReproducir";

export function IconoBajar() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4v11.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M7.5 11.5 12 16l4.5-4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 19.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** Fila del tema que está sonando (pedido de Edgar, 13/12/2026, para
 * encontrarlo al desplazarse): fondo con el color de la app y una franja
 * a la izquierda. También la usa la lista del Catálogo. */
export const FONDO_FILA_ACTUAL = "bg-accent/15 shadow-[inset_4px_0_0_var(--color-accent)]";

export interface AccionesFila {
  puedeEscuchar: (id: string) => boolean;
  estaSonando: (id: string) => boolean;
  estaCargando: (id: string) => boolean;
  onReproducir: (track: TrackResumen, filaEl: HTMLElement | null) => void;
  onDescargar: (track: TrackResumen) => void;
  descargandoId: string | null;
  esFavorito: (id: string) => boolean;
  conteoFavoritos: (id: string) => number;
  onToggleFavorito: (id: string) => void;
  /** Escuchar sin conexión (cifrado, para TODOS — ver lib/offline.ts),
   * distinto de onDescargar que es la descarga real y solo DJ. */
  esOffline: (id: string) => boolean;
  /** Guardado a mano (lo único que el botón de cada tema puede sacar). Si
   * falta, se toma todo lo offline como sacable. */
  esOfflineManual?: (id: string) => boolean;
  guardandoOfflineId: string | null;
  onToggleOffline: (track: TrackResumen) => void;
}

/**
 * Lista de temas con la misma fila en todas las páginas secundarias,
 * estilo Spotify (pedido de Edgar, 13/12/2026): portada (tocar la fila
 * reproduce), título arriba y artista/remix abajo, y todas las acciones
 * (favorito, sin conexión, bajar, cola, playlist) en el menú "⋮", que
 * abre una hoja desde abajo. En pantalla ancha se suman género, BPM y
 * duración.
 * `extra(track)` permite sumar algo a la derecha (p. ej. el puesto en un
 * ranking, o la fecha de descarga). Si `titulo` viene, se dibuja como
 * encabezado de grupo (p. ej. "Hoy").
 */
export default function ListaTracks({
  tracks,
  acciones,
  extra,
  titulo,
  vacio = "No hay temas para mostrar.",
  puedeDescargar = true,
  conTarjeta = true,
}: {
  tracks: TrackResumen[];
  acciones: AccionesFila;
  extra?: (track: TrackResumen, indice: number) => ReactNode;
  titulo?: ReactNode;
  vacio?: string;
  /** Licencia Simple no descarga (sql/019_tipo_licencia.sql) — en false,
   * el botón de bajar ni se dibuja (no solo se deshabilita). Default true
   * para no romper a nadie que todavía no pasa este prop. */
  puedeDescargar?: boolean;
  /** false cuando esta lista ya vive adentro de otra tarjeta (p.ej. el
   * contenido desplegado de una playlist en PlaylistsPage) — sin esto se
   * veía una tarjeta (mismo fondo, mismo borde) metida dentro de otra.
   * Default true: ninguna página existente pasa este prop, así que su
   * aspecto no cambia. */
  conTarjeta?: boolean;
}) {
  const player = usePlayer();
  // URLs de escucha de antemano para los temas de la lista (ver lib/precargaUrls.ts).
  usePrecargaUrls(tracks.filter((t) => acciones.puedeEscuchar(t.id) && !acciones.esOffline(t.id)).map((t) => t.id));
  return (
    <div className="flex flex-col gap-2.5">
      {titulo && <h2 className="font-display font-bold text-base m-0 text-muted">{titulo}</h2>}
      <div className={conTarjeta ? "bg-card rounded-2xl border border-border-soft overflow-hidden" : ""}>
        {tracks.length === 0 && (
          <div className={conTarjeta ? "p-8 text-center text-muted text-sm" : "py-6 text-center text-muted text-sm"}>
            {vacio}
          </div>
        )}
        {tracks.map((t, i) => {
          const esActual = player.trackActual?.id === t.id;
          const sonando = acciones.estaSonando(t.id);
          const favorito = acciones.esFavorito(t.id);
          const offline = acciones.esOffline(t.id);
          const detalle = [
            t.generos?.nombre,
            t.bpm != null ? `${formatearBpm(t.bpm)} bpm` : null,
            t.key_armonica,
            formatearDuracion(t.duracion_seg),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <div
              key={`${t.id}-${i}`}
              data-fila-track
              data-id={t.id}
              aria-current={esActual ? "true" : undefined}
              className={`flex items-center gap-2 pl-3 pr-1.5 sm:pl-5 sm:pr-3 py-2 border-b border-border-soft last:border-b-0 scroll-mb-20 ${
                esActual ? FONDO_FILA_ACTUAL : ""
              }`}
            >
              <button
                type="button"
                onClick={(e) => acciones.onReproducir(t, e.currentTarget.closest<HTMLElement>("[data-fila-track]"))}
                aria-label={
                  !acciones.puedeEscuchar(t.id)
                    ? `${t.titulo}: necesitás una suscripción activa para escucharlo`
                    : sonando
                      ? `Pausar ${t.titulo}`
                      : `Reproducir ${t.titulo}`
                }
                className="flex-1 min-w-0 flex items-center gap-3 text-left appearance-none bg-transparent border-none p-0 cursor-pointer text-ink"
              >
                <PortadaReproducir
                  path={t.portada_url}
                  puede={acciones.puedeEscuchar(t.id)}
                  esActual={esActual}
                  sonando={sonando}
                  cargando={acciones.estaCargando(t.id)}
                />
                <span className="min-w-0 flex-1">
                  <span className={`block font-semibold text-[15px] truncate ${esActual ? "text-accent" : ""}`}>
                    {t.titulo}
                  </span>
                  <span className="block text-[13px] text-muted truncate">
                    <MarcasFila
                      favorito={favorito}
                      offline={offline}
                      trabajando={acciones.guardandoOfflineId === t.id || acciones.descargandoId === t.id}
                    />
                    {subtituloTrack(t)}
                  </span>
                </span>
                <span className="hidden sm:flex items-center gap-3 text-xs text-muted shrink-0">
                  {t.generos?.nombre && (
                    <span className="inline-block max-w-[110px] truncate font-semibold px-2.5 py-1 rounded-full bg-accent/12 text-accent">
                      {t.generos.nombre}
                    </span>
                  )}
                  <span className="w-16 text-center">{formatearBpm(t.bpm)} bpm</span>
                  <span className="w-12 text-center">{formatearDuracion(t.duracion_seg)}</span>
                </span>
              </button>

              {extra && <div className="shrink-0 text-xs text-muted-2">{extra(t, i)}</div>}

              <MenuContextualTrack
                track={t}
                detalle={detalle}
                acciones={[
                  {
                    clave: "favorito",
                    etiqueta: favorito
                      ? `Quitar de favoritos (${acciones.conteoFavoritos(t.id)})`
                      : `Marcar como favorito (${acciones.conteoFavoritos(t.id)})`,
                    icono: favorito ? "corazonLleno" : "corazon",
                    resaltado: favorito,
                    onClick: () => acciones.onToggleFavorito(t.id),
                  },
                  offline && acciones.esOfflineManual && !acciones.esOfflineManual(t.id)
                    ? {
                        clave: "offline",
                        etiqueta: "Guardado sin conexión por una lista",
                        icono: "offlineListo" as const,
                        onClick: () => {},
                        aviso: AVISO_OFFLINE_POR_LISTA,
                      }
                    : {
                        clave: "offline",
                        etiqueta: offline ? "Quitar de sin conexión" : "Guardar para escuchar sin conexión",
                        icono: offline ? ("offlineListo" as const) : ("offline" as const),
                        onClick: () => acciones.onToggleOffline(t),
                      },
                  ...(puedeDescargar
                    ? [
                        {
                          clave: "bajar",
                          etiqueta: "Bajar el tema",
                          icono: "bajar" as const,
                          onClick: () => acciones.onDescargar(t),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
