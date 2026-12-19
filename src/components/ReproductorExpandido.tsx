import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { usePlayer } from "../lib/player";
import { formatearBpm, formatearDuracion } from "../lib/format";
import { useBpmKey } from "../lib/bpmKey";
import { esLicenciaDj, useAuth } from "../lib/auth";
import { abrirDescargaDirecta, ApiError, obtenerUrlDescarga } from "../lib/api";
import { useFavoritos } from "../lib/favoritos";
import BotonCorazon from "./BotonCorazon";
import MenuContextualTrack from "./MenuContextualTrack";
import Portada from "./Portada";
import {
  IconAnteriorMini,
  IconDescargar,
  IconPauseMini,
  IconPlayMini,
  IconRepetir,
  IconSiguienteMini,
} from "./AppShell";

function IconChevronDown() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/**
 * Vista "ahora suena" a pantalla completa — a pedido de Edgar, el mismo
 * gesto que Spotify: tocar la barra fija de abajo (ver BarraReproductor en
 * AppShell.tsx) despliega la carátula grande y los controles a pantalla
 * completa, en vez de solo la línea angosta de siempre.
 *
 * Esto NO reemplaza a <BarraReproductor>: esa sigue montada de fondo todo
 * el tiempo (nunca se desmonta — es la dueña del <div> donde vive la
 * instancia real de wavesurfer, ver contenedorRef en player.tsx) y esto es
 * apenas un overlay encima, puramente de presentación. Por eso la barra de
 * progreso de acá NO es la onda de wavesurfer (que sigue dibujada, oculta,
 * en la barra de abajo) sino una barra simple propia, alimentada por
 * suscribirseProgreso/buscarPosicion (ver el comentario grande sobre
 * progresoListenersRef en player.tsx para el porqué de ese mecanismo
 * aparte en vez de un state común del contexto).
 */
export default function ReproductorExpandido({ onCerrar }: { onCerrar: () => void }) {
  const {
    trackActual,
    estado,
    togglePlay,
    siguiente,
    anterior,
    modoContinuo,
    toggleModoContinuo,
    duracionRealSeg,
    suscribirseProgreso,
    obtenerProgresoActual,
    buscarPosicion,
  } = usePlayer();
  const bpmKey = useBpmKey(trackActual);
  const { perfil } = useAuth();
  const { esFavorito, metricasDe, toggleFavorito } = useFavoritos();

  // Animación de entrada (desliza desde abajo) — se monta ya trasladado
  // fuera de pantalla y en el próximo frame se saca la clase, para que la
  // transición de Tailwind corra de verdad (si arrancara ya en su
  // posición final no habría nada que animar).
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const [progresoSeg, setProgresoSeg] = useState(obtenerProgresoActual);
  useEffect(() => suscribirseProgreso(setProgresoSeg), [suscribirseProgreso]);
  // Al cambiar de tema (Siguiente/Anterior tocados con esto abierto) se
  // arranca de 0 en vez de arrastrar la posición del tema anterior — sin
  // esto, la barra mostraría por un instante el final del tema que acaba
  // de terminar hasta que llegue el primer "timeupdate" del nuevo. Ajustado
  // durante el render mismo (no en un efecto aparte) — mismo patrón
  // recomendado por React para "resetear estado cuando cambia una prop".
  const [idTrackPrevio, setIdTrackPrevio] = useState(trackActual?.id ?? null);
  if ((trackActual?.id ?? null) !== idTrackPrevio) {
    setIdTrackPrevio(trackActual?.id ?? null);
    setProgresoSeg(0);
  }

  // Mientras se arrastra el punto de la barra, se "congela" la posición
  // mostrada en el valor arrastrado (no en lo que reporte timeupdate, que
  // seguiría yendo detrás del audio real todavía no saltado) — null
  // cuando no se está arrastrando, momento en que vuelve a mandar progresoSeg.
  const [arrastreSeg, setArrastreSeg] = useState<number | null>(null);
  const barraRef = useRef<HTMLDivElement | null>(null);

  const [descargando, setDescargando] = useState(false);
  const [errorDescarga, setErrorDescarga] = useState<string | null>(null);

  if (!trackActual) return null;

  const duracionSeg = duracionRealSeg ?? trackActual.duracion_seg ?? 0;
  const posicionMostrada = arrastreSeg ?? progresoSeg;
  const proporcion = duracionSeg > 0 ? Math.min(1, Math.max(0, posicionMostrada / duracionSeg)) : 0;

  function cerrar() {
    setVisible(false);
    // Deja terminar la animación de salida (ver duration-300 más abajo)
    // antes de desmontar de verdad — si no, el cierre se ve como un corte
    // seco en vez de un deslizamiento hacia abajo.
    setTimeout(onCerrar, 300);
  }

  function segDesdeClientX(clientX: number): number {
    const el = barraRef.current;
    if (!el || duracionSeg <= 0) return 0;
    const rect = el.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return p * duracionSeg;
  }
  function alPresionarBarra(e: ReactPointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    setArrastreSeg(segDesdeClientX(e.clientX));
  }
  function alMoverBarra(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.buttons !== 1) return;
    setArrastreSeg(segDesdeClientX(e.clientX));
  }
  function alSoltarBarra(e: ReactPointerEvent<HTMLDivElement>) {
    const seg = arrastreSeg ?? segDesdeClientX(e.clientX);
    buscarPosicion(seg);
    setArrastreSeg(null);
  }

  async function descargarActual() {
    if (!trackActual) return;
    setDescargando(true);
    setErrorDescarga(null);
    try {
      const { url } = await obtenerUrlDescarga(trackActual.id, true);
      abrirDescargaDirecta(url);
    } catch (e) {
      setErrorDescarga(e instanceof ApiError ? e.message : "No se pudo descargar el track.");
    } finally {
      setDescargando(false);
    }
  }

  // Cada dato en su propio renglón y completo, aunque ocupe varias líneas
  // (Edgar, 14/12/2026: los nombres largos se cortaban con "…").
  const subtitulos = [
    trackActual.artista_original ? `Original: ${trackActual.artista_original}` : null,
    trackActual.remixer ? `Remix: ${trackActual.remixer}` : null,
  ].filter((x): x is string => !!x);

  return (
    <div
      className={`fixed inset-0 z-40 bg-card flex flex-col transition-transform duration-300 ease-out ${
        visible ? "translate-y-0" : "translate-y-full"
      }`}
    >
      <div className="shrink-0 flex items-center justify-between px-4 sm:px-6 py-4">
        <button
          type="button"
          onClick={cerrar}
          aria-label="Minimizar reproductor"
          className="w-9 h-9 rounded-full flex items-center justify-center appearance-none bg-transparent border-none cursor-pointer text-muted hover:text-ink"
        >
          <IconChevronDown />
        </button>
        <span className="text-xs font-semibold text-muted uppercase tracking-wide">Reproduciendo</span>
        {/* Mismo menú "⋮" que usan las filas del catálogo/listas (ver
            MenuContextualTrack) — acá sin "Agregar a la cola" (no tiene
            sentido para el tema que ya está sonando): enCola solo esconde
            esa opción, y al no pasar onQuitarDeCola tampoco aparece
            "Sacar de la cola". Queda "Agregar a playlist"/"Crear playlist
            desde este tema", que es justo lo que pidió Edgar. */}
        <MenuContextualTrack track={trackActual} enCola />
      </div>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-6 px-6 sm:px-10 pb-8 overflow-y-auto">
        <div className="relative w-full max-w-[320px] shrink-0">
          <Portada
            path={trackActual.portada_url}
            alt={trackActual.titulo}
            className="w-full aspect-square rounded-2xl object-cover shadow-lg"
          />
          <span className="absolute top-2.5 right-2.5">
            <BotonCorazon
              variante="portada"
              activo={esFavorito(trackActual.id)}
              cantidad={metricasDe(trackActual.id).favoritos}
              onClick={() => void toggleFavorito(trackActual.id)}
            />
          </span>
        </div>

        <div className="w-full max-w-[320px] flex flex-col gap-1 text-center">
          <h2 className="font-display font-bold text-xl leading-snug m-0 break-words">{trackActual.titulo}</h2>
          {subtitulos.map((linea) => (
            <p key={linea} className="text-sm text-muted leading-snug m-0 break-words">
              {linea}
            </p>
          ))}
        </div>

        {/* BPM y tonalidad (pedido de Edgar, 19/12/2026). */}
        {(bpmKey.bpm != null || bpmKey.key) && (
          <div className="flex items-center justify-center gap-4 text-sm tabular-nums -mt-2">
            {bpmKey.bpm != null && (
              <span>
                <span className="text-muted text-xs tracking-wider mr-1.5">BPM</span>
                <span className="font-semibold text-base">{formatearBpm(bpmKey.bpm)}</span>
              </span>
            )}
            {bpmKey.bpm != null && bpmKey.key && <span className="w-px h-4 bg-border" aria-hidden="true" />}
            {bpmKey.key && (
              <span>
                <span className="text-muted text-xs tracking-wider mr-1.5">KEY</span>
                <span className="font-semibold text-base">{bpmKey.key}</span>
              </span>
            )}
          </div>
        )}

        <div className="w-full max-w-[320px] flex flex-col gap-1.5">
          <div
            ref={barraRef}
            onPointerDown={alPresionarBarra}
            onPointerMove={alMoverBarra}
            onPointerUp={alSoltarBarra}
            className="relative h-2 rounded-full bg-cream-soft cursor-pointer touch-none"
          >
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-accent pointer-events-none"
              style={{ width: `${proporcion * 100}%` }}
            />
            <div
              className="absolute top-1/2 w-3.5 h-3.5 rounded-full bg-accent shadow pointer-events-none"
              style={{ left: `${proporcion * 100}%`, transform: "translate(-50%, -50%)" }}
            />
          </div>
          <div className="flex justify-between text-xs text-muted tabular-nums">
            <span>{formatearDuracion(Math.round(posicionMostrada))}</span>
            <span>{duracionSeg > 0 ? formatearDuracion(Math.round(duracionSeg)) : "--:--"}</span>
          </div>
        </div>

        <div className="flex items-center gap-8 shrink-0">
          <button
            type="button"
            onClick={anterior}
            aria-label="Tema anterior"
            className="shrink-0 w-10 h-10 rounded-full flex items-center justify-center appearance-none bg-transparent border-none cursor-pointer text-ink [&>svg]:w-6 [&>svg]:h-6"
          >
            <IconAnteriorMini />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={estado === "sonando" ? "Pausar" : "Reproducir"}
            className="shrink-0 w-16 h-16 rounded-full bg-ink text-cream flex items-center justify-center appearance-none border-none cursor-pointer [&>svg]:w-6 [&>svg]:h-6"
          >
            {estado === "cargando" ? (
              <span className="text-sm">…</span>
            ) : estado === "sonando" ? (
              <IconPauseMini />
            ) : (
              <IconPlayMini />
            )}
          </button>

          <button
            type="button"
            onClick={siguiente}
            aria-label="Tema siguiente"
            className="shrink-0 w-10 h-10 rounded-full flex items-center justify-center appearance-none bg-transparent border-none cursor-pointer text-ink [&>svg]:w-6 [&>svg]:h-6"
          >
            <IconSiguienteMini />
          </button>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={toggleModoContinuo}
            aria-pressed={modoContinuo}
            aria-label={modoContinuo ? "Desactivar reproducción continua" : "Activar reproducción continua"}
            title={modoContinuo ? "Reproducción continua: activada" : "Reproducción continua: desactivada"}
            className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center appearance-none border-none cursor-pointer transition-colors [&>svg]:w-5 [&>svg]:h-5 ${
              modoContinuo ? "bg-accent/15 text-accent" : "bg-transparent text-muted hover:text-ink"
            }`}
          >
            <IconRepetir />
          </button>

          {esLicenciaDj(perfil) && (
            <button
              type="button"
              onClick={() => void descargarActual()}
              disabled={descargando}
              aria-label={`Bajar ${trackActual.titulo}`}
              title="Bajar"
              className="shrink-0 w-10 h-10 rounded-full flex items-center justify-center appearance-none bg-transparent border-none cursor-pointer text-muted hover:text-ink disabled:opacity-50 [&>svg]:w-5 [&>svg]:h-5"
            >
              {descargando ? <span className="text-xs">…</span> : <IconDescargar />}
            </button>
          )}
        </div>

        {errorDescarga && <p className="text-xs text-accent m-0 text-center break-words">{errorDescarga}</p>}
      </div>
    </div>
  );
}
