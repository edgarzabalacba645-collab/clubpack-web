import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePlayer, type TrackCola } from "../lib/player";
import { useGuardarPlaylist, ModalGuardarPlaylist } from "../lib/guardarPlaylist";
import { cerrarConAtras } from "./AvisoSalirConAtras";
import Portada from "./Portada";
import { compartirEnlace, enlaceTema } from "../lib/compartir";

function IconoPuntos() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="1.9" />
      <circle cx="12" cy="12" r="1.9" />
      <circle cx="12" cy="19" r="1.9" />
    </svg>
  );
}

export type IconoAccion =
  | "corazon"
  | "corazonLleno"
  | "offline"
  | "offlineListo"
  | "bajar"
  | "editar"
  | "borrar"
  | "cola"
  | "playlist"
  | "crear"
  | "quitar"
  | "compartir";

function IconoHoja({ icono }: { icono: IconoAccion }) {
  const p = {
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };
  let cuerpo: React.ReactNode;
  switch (icono) {
    case "corazon":
    case "corazonLleno":
      cuerpo = (
        <path
          d="M12 21s-6.7-4.3-9.3-8.1C.6 9.8 1.6 5.6 5 4.3c2.1-.8 4.4 0 5.7 1.7l1.3 1.7 1.3-1.7c1.3-1.7 3.6-2.5 5.7-1.7 3.4 1.3 4.4 5.5 2.3 8.6C18.7 16.7 12 21 12 21Z"
          {...p}
          fill={icono === "corazonLleno" ? "currentColor" : "none"}
        />
      );
      break;
    case "offline":
    case "offlineListo":
      cuerpo = (
        <>
          <path d="M7 17a4.5 4.5 0 0 1-.6-8.96A5.5 5.5 0 0 1 17.3 9.2 4 4 0 0 1 17 17H7Z" {...p} />
          {icono === "offlineListo" ? (
            <path d="m9.5 13 2 2 3.5-3.5" {...p} />
          ) : (
            <path d="M12 10.5v5M9.8 13.3l2.2 2.2 2.2-2.2" {...p} />
          )}
        </>
      );
      break;
    case "bajar":
      cuerpo = (
        <>
          <path d="M12 4v11.5" {...p} />
          <path d="M7.5 11.5 12 16l4.5-4.5" {...p} />
          <path d="M5 19.5h14" {...p} />
        </>
      );
      break;
    case "editar":
      cuerpo = <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z M14 7l3 3" {...p} />;
      break;
    case "borrar":
      cuerpo = <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" {...p} />;
      break;
    case "cola":
      cuerpo = <path d="M4 6h12M4 12h12M4 18h7M17 15v6M14 18h6" {...p} />;
      break;
    case "playlist":
      cuerpo = <path d="M4 6h11M4 11h11M4 16h6M17 19V9l3-1M17 19a2 2 0 1 1-2-2 2 2 0 0 1 2 2" {...p} />;
      break;
    case "crear":
      cuerpo = <path d="M12 5v14M5 12h14" {...p} />;
      break;
    case "quitar":
      cuerpo = <path d="M6 6l12 12M18 6 6 18" {...p} />;
      break;
    case "compartir":
      cuerpo = (
        <>
          <circle cx="18" cy="5" r="2.6" {...p} />
          <circle cx="6" cy="12" r="2.6" {...p} />
          <circle cx="18" cy="19" r="2.6" {...p} />
          <path d="M8.3 13.3l7.4 4.4M15.7 6.3l-7.4 4.4" {...p} />
        </>
      );
      break;
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      {cuerpo}
    </svg>
  );
}

/** Una opción de la hoja. `confirmar` (p.ej. "Sí, borrar") pide un
 * segundo toque antes de ejecutarla. */
export interface AccionHoja {
  clave: string;
  etiqueta: string;
  icono: IconoAccion;
  onClick: () => void;
  destructivo?: boolean;
  resaltado?: boolean;
  confirmar?: string;
  /** Si está, tocarla no hace nada más que mostrar este aviso al lado de
   * los tres puntos (p.ej. un tema que está sin conexión por una lista:
   * no se puede sacar suelto). */
  aviso?: string;
}

/** Segunda línea de una fila de tema: artista original y remixer. */
export function subtituloTrack(t: {
  artista_original: string | null;
  remixer: string | null;
  perfiles?: { nombre_dj: string | null } | null;
}): string {
  const partes = [t.artista_original, t.remixer ? `Remix ${t.remixer}` : null].filter(Boolean);
  if (partes.length > 0) return partes.join(" · ");
  return t.perfiles?.nombre_dj ?? "—";
}

/**
 * Botón "⋮" de cada tema. Al tocarlo se abre una hoja desde abajo (como
 * en Spotify, a pedido de Edgar el 13/12/2026) con la portada, el título
 * y el artista arriba, y debajo todas las opciones: las que pasa quien
 * lo usa en `acciones` (favorito, sin conexión, bajar…), las de
 * cola/playlist que son iguales en todos lados, y al final
 * `accionesAlFinal` (editar, borrar).
 *
 * Se dibuja en un portal a document.body para que ningún contenedor con
 * overflow-hidden la recorte, y el "atrás" del celular la cierra (ver
 * cerrarConAtras en AvisoSalirConAtras) en vez de preguntar si salir.
 */
export default function MenuContextualTrack({
  track,
  enCola = false,
  onQuitarDeCola,
  acciones = [],
  accionesAlFinal = [],
  detalle,
}: {
  track: TrackCola & { perfiles?: { nombre_dj: string | null } | null };
  /** true cuando esta fila es parte del panel "A continuación" (o del
   * reproductor expandido) — ahí no se ofrece "agregar a la cola". */
  enCola?: boolean;
  onQuitarDeCola?: () => void;
  acciones?: AccionHoja[];
  accionesAlFinal?: AccionHoja[];
  /** Línea chica bajo el artista (género · BPM · tonalidad · duración). */
  detalle?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const player = usePlayer();
  const guardarPlaylist = useGuardarPlaylist();
  // Aviso chico al lado del ⋮ cuando, en vez del menú de compartir del
  // celular, se copió el enlace del tema.
  const [avisoCompartir, setAvisoCompartir] = useState<string | null>(null);
  const [avisoHoja, setAvisoHoja] = useState<string | null>(null);

  async function compartirTema() {
    const url = enlaceTema(track.id);
    const r = await compartirEnlace(track.titulo, `Escuchá "${track.titulo}" en PLAYLIST`, url);
    if (r === "copiado") setAvisoCompartir("Copié el enlace del tema. Pegalo donde quieras compartirlo.");
    else if (r === "sinCopiar") setAvisoCompartir(`Copiá este enlace: ${url}`);
  }

  // Cuánto se arrastró la hoja hacia abajo con el dedo (px), y si está
  // en la animación de salida.
  const [arrastre, setArrastre] = useState(0);
  const [saliendo, setSaliendo] = useState(false);
  const [entro, setEntro] = useState(false);
  const hojaRef = useRef<HTMLDivElement>(null);

  function cerrarAnimado() {
    setSaliendo(true);
    window.setTimeout(() => setAbierto(false), 180);
  }

  useEffect(() => {
    if (!abierto) return;
    const marco = requestAnimationFrame(() => setEntro(true));

    // Que la página quede donde estaba al cerrar la hoja (Edgar,
    // 13/12/2026: cerrarla con atrás lo mandaba arriba de todo). El
    // "atrás" vuelve a la entrada de resguardo de AvisoSalirConAtras, y
    // el navegador le ponía el scroll que tenía cuando se creó (arriba).
    // Mientras la hoja está abierta, el navegador no toca el scroll; al
    // cerrarla con atrás se vuelve a la posición de antes por las dudas.
    const yAntes = window.scrollY;
    const restauracionAntes = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    // La página de atrás no se mueve mientras la hoja está abierta.
    const overflowAntes = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const cierre = { conAtras: false };
    const sacar = cerrarConAtras(() => {
      cierre.conAtras = true;
      setAbierto(false);
    });
    function alApretarTecla(e: KeyboardEvent) {
      if (e.key === "Escape") setAbierto(false);
    }
    document.addEventListener("keydown", alApretarTecla);
    return () => {
      cancelAnimationFrame(marco);
      sacar();
      document.removeEventListener("keydown", alApretarTecla);
      document.body.style.overflow = overflowAntes;
      window.setTimeout(() => {
        if (cierre.conAtras && Math.abs(window.scrollY - yAntes) > 2) window.scrollTo(0, yAntes);
        window.history.scrollRestoration = restauracionAntes;
      }, 50);
    };
  }, [abierto]);

  // Deslizar hacia abajo para cerrar (como en Spotify). Listeners a mano
  // con passive:false para poder frenar el scroll de la página mientras
  // se arrastra. Solo arrastra si la lista de opciones está arriba de
  // todo; si no, el dedo hace scroll adentro de la hoja.
  useEffect(() => {
    const hoja = hojaRef.current;
    if (!abierto || !hoja) return;
    let yInicio: number | null = null;
    let tInicio = 0;
    let dy = 0;
    function inicio(e: TouchEvent) {
      if (hoja!.scrollTop > 0) {
        yInicio = null;
        return;
      }
      yInicio = e.touches[0].clientY;
      tInicio = performance.now();
      dy = 0;
    }
    function mover(e: TouchEvent) {
      if (yInicio == null) return;
      dy = e.touches[0].clientY - yInicio;
      if (dy > 0) {
        e.preventDefault();
        setArrastre(dy);
      } else {
        setArrastre(0);
      }
    }
    function fin() {
      if (yInicio == null) return;
      const rapido = dy > 40 && dy / Math.max(1, performance.now() - tInicio) > 0.5;
      yInicio = null;
      if (dy > Math.min(140, hoja!.offsetHeight * 0.3) || rapido) {
        cerrarAnimado();
      } else {
        setArrastre(0);
      }
    }
    hoja.addEventListener("touchstart", inicio, { passive: true });
    hoja.addEventListener("touchmove", mover, { passive: false });
    hoja.addEventListener("touchend", fin);
    hoja.addEventListener("touchcancel", fin);
    return () => {
      hoja.removeEventListener("touchstart", inicio);
      hoja.removeEventListener("touchmove", mover);
      hoja.removeEventListener("touchend", fin);
      hoja.removeEventListener("touchcancel", fin);
    };
  }, [abierto]);

  const desplazamiento = saliendo || !entro ? "100%" : `${arrastre}px`;

  const comunes: AccionHoja[] = [
    ...(!enCola
      ? [
          {
            clave: "cola",
            etiqueta: "Agregar a la cola",
            icono: "cola" as const,
            onClick: () => player.agregarACola([track]),
          },
        ]
      : []),
    {
      clave: "playlist",
      etiqueta: "Agregar a playlist",
      icono: "playlist",
      onClick: () => void guardarPlaylist.abrir([track.id]),
    },
    {
      clave: "crearPlaylist",
      etiqueta: "Crear playlist desde este tema",
      icono: "crear",
      onClick: () => void guardarPlaylist.abrir([track.id], track.titulo),
    },
    {
      clave: "compartir",
      etiqueta: "Compartir",
      icono: "compartir",
      onClick: () => void compartirTema(),
    },
    ...(enCola && onQuitarDeCola
      ? [
          {
            clave: "quitarCola",
            etiqueta: "Sacar de la cola",
            icono: "quitar" as const,
            onClick: onQuitarDeCola,
            destructivo: true,
          },
        ]
      : []),
  ];
  const todas = [...acciones, ...comunes, ...accionesAlFinal];

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setConfirmando(null);
          setArrastre(0);
          setSaliendo(false);
          setEntro(false);
          setAbierto(true);
        }}
        aria-label={`Más opciones para ${track.titulo}`}
        title="Más opciones"
        className="w-9 h-9 flex items-center justify-center rounded-lg appearance-none bg-transparent border-none cursor-pointer text-muted hover:text-ink"
      >
        <IconoPuntos />
      </button>

      {abierto &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex flex-col justify-end sm:justify-center sm:items-center"
            // El portal sigue siendo hijo de esta fila para React: sin
            // esto, un toque en la hoja llegaría a los clicks de la fila.
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="absolute inset-0 bg-black/55 transition-opacity duration-200"
              style={{ opacity: saliendo || !entro ? 0 : 1 }}
              onClick={cerrarAnimado}
              aria-hidden="true"
            />
            <div
              ref={hojaRef}
              role="dialog"
              aria-modal="true"
              aria-label={`Opciones de ${track.titulo}`}
              style={{
                transform: `translateY(${desplazamiento})`,
                transition: arrastre > 0 && !saliendo ? "none" : "transform 200ms ease-out",
              }}
              className="relative w-full sm:max-w-md bg-card text-ink rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[85vh] overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              <button
                type="button"
                onClick={cerrarAnimado}
                aria-label="Cerrar opciones"
                className="w-full flex justify-center pt-2.5 pb-1 sm:hidden appearance-none bg-transparent border-none cursor-pointer"
              >
                <span className="w-10 h-1 rounded-full bg-border" />
              </button>
              <div className="flex items-center gap-3 px-5 pt-3 pb-4 border-b border-border-soft">
                <Portada
                  path={track.portada_url}
                  alt=""
                  className="w-14 h-14 rounded-lg object-cover shrink-0 border border-border-soft"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-base truncate">{track.titulo}</div>
                  <div className="text-sm text-muted truncate">{subtituloTrack(track)}</div>
                  {detalle && <div className="text-xs text-muted-2 truncate mt-0.5">{detalle}</div>}
                </div>
              </div>
              <div className="py-1.5">
                {todas.map((a) =>
                  confirmando === a.clave ? (
                    <div key={a.clave} className="flex items-center gap-3 px-5 py-3">
                      <span className="flex-1 text-sm text-muted">¿Seguro?</span>
                      <button
                        type="button"
                        onClick={() => {
                          setAbierto(false);
                          a.onClick();
                        }}
                        className="text-sm font-semibold px-3.5 py-2 rounded-lg bg-accent text-white appearance-none border-none cursor-pointer"
                      >
                        {a.confirmar}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmando(null)}
                        className="text-sm text-muted px-2 py-2 appearance-none bg-transparent border-none cursor-pointer"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      key={a.clave}
                      type="button"
                      onClick={() => {
                        if (a.confirmar) {
                          setConfirmando(a.clave);
                          return;
                        }
                        setAbierto(false);
                        if (a.aviso) {
                          setAvisoHoja(a.aviso);
                          return;
                        }
                        a.onClick();
                      }}
                      className={`w-full flex items-center gap-4 px-5 py-3 text-left text-[15px] font-medium appearance-none bg-transparent border-none cursor-pointer hover:bg-cream active:bg-cream ${
                        a.destructivo ? "text-accent" : a.resaltado ? "text-accent-pink" : "text-ink"
                      }`}
                    >
                      <span className={a.destructivo || a.resaltado ? "" : "text-muted"}>
                        <IconoHoja icono={a.icono} />
                      </span>
                      <span className="flex-1">{a.etiqueta}</span>
                    </button>
                  ),
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {avisoCompartir && (
        <div className="absolute right-0 top-full mt-1 z-30 bg-ink text-cream text-xs font-medium rounded-lg px-3 py-2 max-w-[260px] break-all shadow-lg">
          {avisoCompartir}
          <button
            type="button"
            onClick={() => setAvisoCompartir(null)}
            className="ml-2 underline appearance-none bg-transparent border-none cursor-pointer text-cream"
          >
            Ok
          </button>
        </div>
      )}
      {avisoHoja && (
        <div className="absolute right-0 top-full mt-1 z-30 bg-ink text-cream text-xs font-medium rounded-lg px-3 py-2 max-w-[260px] break-words shadow-lg">
          {avisoHoja}
          <button
            type="button"
            onClick={() => setAvisoHoja(null)}
            className="ml-2 underline appearance-none bg-transparent border-none cursor-pointer text-cream"
          >
            Ok
          </button>
        </div>
      )}
      {guardarPlaylist.aviso && !guardarPlaylist.abierto && (
        <div className="absolute right-0 top-full mt-1 z-30 bg-ink text-cream text-xs font-medium rounded-lg px-3 py-2 max-w-[220px] shadow-lg">
          {guardarPlaylist.aviso}
          <button
            type="button"
            onClick={() => guardarPlaylist.setAviso(null)}
            className="ml-2 underline appearance-none bg-transparent border-none cursor-pointer text-cream"
          >
            Ok
          </button>
        </div>
      )}

      <ModalGuardarPlaylist estado={guardarPlaylist} />
    </div>
  );
}
