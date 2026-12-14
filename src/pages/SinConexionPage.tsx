import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { formatearTamano, mensajeErrorAmigable } from "../lib/format";
import {
  borrarOfflineDelTodo,
  espacioUsadoBytes,
  listarGuardados,
  obtenerUrlReproduccion,
  onCambioOffline,
  type ItemOffline,
} from "../lib/offline";
import { mezclar, type TrackResumen } from "../lib/tracks";
import { useAccionesLista } from "../lib/escucha";
import { useAuth, esLicenciaDj } from "../lib/auth";
import { usePlayer } from "../lib/player";
import { ApiError } from "../lib/api";
import ListaTracks, { type AccionesFila } from "../components/ListaTracks";
import CaratulaPlaylist from "../components/CaratulaPlaylist";
import AvisoSuscripcionModal from "../components/AvisoSuscripcionModal";

function IconoPlay() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6 4 L20 12 L6 20 Z" />
    </svg>
  );
}

const PREFIJO_PLAYLIST = "playlist:";
/** Clave reservada para el grupo de temas guardados a mano (ícono suelto
 * en Catálogo/Favoritos/etc.), que no vienen de ninguna playlist — no
 * puede chocar con un id real de playlist porque esos son UUIDs. */
const CLAVE_SUELTOS = "__sueltos__";

/** Convierte la metadata guardada en IndexedDB a la forma que espera
 * <ListaTracks> — los campos que no se guardaron (género/fecha/subido
 * por) quedan en null, se ven igual con el "—" de siempre. */
function comoTrackResumen(item: ItemOffline): TrackResumen {
  const m = item.meta;
  return {
    id: m.id,
    titulo: m.titulo,
    artista_original: m.artista_original,
    remixer: m.remixer,
    bpm: m.bpm,
    key_armonica: null,
    duracion_seg: m.duracion_seg,
    genero_id: null,
    generos: m.genero_nombre ? { nombre: m.genero_nombre } : null,
    portada_url: m.portada_url,
    fecha_subida: null,
    perfiles: null,
  };
}

interface GrupoOffline {
  clave: string;
  nombre: string;
  tracks: TrackResumen[];
}

/**
 * Gestión de lo guardado para escuchar sin conexión (cifrado, en este
 * celular/navegador — ver lib/offline.ts). A diferencia de "Descargas"
 * (historial de descargas REALES, solo DJ), esto es para cualquier
 * usuario: temas guardados a mano desde cualquier lista, o bajados en
 * bloque desde una playlist completa.
 *
 * Agrupado por playlist (mismo estilo "acordeón" que PlaylistsPage: se
 * ve el nombre y la cantidad, y al tocarlo se despliega la lista
 * completa con su propio botón de "Reproducir" + cada tema con su play
 * individual) — a pedido de Edgar, que lo tenía como una sola lista
 * plana de todos los temas mezclados. Cada tema guardado ya trae en
 * `origenes` de qué playlist vino (si vino de alguna, ver lib/offline.ts:
 * "playlist:<id>"), así que no hace falta inventar nada nuevo, solo
 * agrupar por eso. Los guardados "a mano" (ícono suelto, sin playlist
 * detrás) van a un grupo aparte, "Guardados sueltos".
 *
 * Un mismo tema puede aparecer en MÁS DE UN grupo a la vez (si se
 * guardó por más de un motivo — p.ej. de una playlist Y también a
 * mano): es un reflejo fiel de cómo ya funciona el guardado offline,
 * no una rareza nueva de esta pantalla.
 *
 * El ícono de cada fila acá SIEMPRE se ve "guardado" (todo lo que se
 * lista ya está offline, venga de donde venga) y tocarlo lo saca DEL
 * TODO — a diferencia del mismo ícono en el Catálogo/Favoritos/etc.,
 * donde solo maneja el guardado "a mano" (ver comentario en
 * useAccionesLista). Acá no hay ambigüedad posible: todo lo que se ve es
 * justamente lo guardado, así que "sacarlo" borra lo que sea (de
 * CUALQUIER grupo en el que apareciera).
 */
export default function SinConexionPage() {
  const { perfil } = useAuth();
  const player = usePlayer();
  const [items, setItems] = useState<ItemOffline[]>([]);
  const [bytesTotal, setBytesTotal] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quitandoId, setQuitandoId] = useState<string | null>(null);
  const [nombresPlaylist, setNombresPlaylist] = useState<Record<string, string>>({});

  // Qué grupo está desplegado ahora mismo — solo uno a la vez, igual que
  // en PlaylistsPage.
  const [expandidoClave, setExpandidoClave] = useState<string | null>(null);
  const [reproduciendoClave, setReproduciendoClave] = useState<string | null>(null);
  const [modoReproduccion, setModoReproduccion] = useState<"orden" | "azar">("orden");
  const [avisoReproducir, setAvisoReproducir] = useState<string | null>(null);
  const [cargandoTemaId, setCargandoTemaId] = useState<string | null>(null);

  useEffect(() => {
    let cancelado = false;
    const cargar = async () => {
      try {
        const [lista, bytes] = await Promise.all([listarGuardados(), espacioUsadoBytes()]);
        if (cancelado) return;
        setItems(lista);
        setBytesTotal(bytes);
      } catch (e) {
        if (!cancelado) setError(mensajeErrorAmigable(e));
      } finally {
        if (!cancelado) setCargando(false);
      }
    };
    void cargar();
    const quitarListener = onCambioOffline(() => void cargar());
    return () => {
      cancelado = true;
      quitarListener();
    };
  }, []);

  // Agrupa por origen: cada id de playlist referenciado en "origenes"
  // junta sus temas; lo guardado "a mano" que no está en ninguna lista
  // va aparte.
  const { porPlaylistId, idsPlaylist, sueltos } = useMemo(() => {
    const porPlaylistId: Record<string, TrackResumen[]> = {};
    const sueltos: TrackResumen[] = [];
    for (const item of items) {
      const track = comoTrackResumen(item);
      for (const origen of item.origenes) {
        if (origen.startsWith(PREFIJO_PLAYLIST)) {
          const id = origen.slice(PREFIJO_PLAYLIST.length);
          (porPlaylistId[id] ??= []).push(track);
        }
      }
      // Un tema que ya está dentro de alguna lista guardada se ve solo en
      // esa lista, aunque también se haya guardado a mano (pedido de
      // Edgar, 14/12/2026): "sueltos" son los que no tienen otra lista
      // que los muestre. No se borra nada: el origen "manual" sigue, y si
      // se quita la lista el tema vuelve a aparecer acá.
      const enAlgunaLista = item.origenes.some((o) => o.startsWith(PREFIJO_PLAYLIST));
      if (item.origenes.includes("manual") && !enAlgunaLista) sueltos.push(track);
    }
    return { porPlaylistId, idsPlaylist: Object.keys(porPlaylistId), sueltos };
  }, [items]);

  // Nombres reales de esas playlists — se buscan solo cuando cambia el
  // CONJUNTO de ids referenciados (no en cada render ni con cada cambio
  // de bytes/orden), comparando contra lo que ya se tiene para no pedirle
  // de más a Supabase.
  useEffect(() => {
    const faltantes = idsPlaylist.filter((id) => !(id in nombresPlaylist));
    if (faltantes.length === 0) return;
    let cancelado = false;
    (async () => {
      const { data } = await supabase.from("playlists").select("id, nombre").in("id", faltantes);
      if (cancelado) return;
      setNombresPlaylist((prev) => {
        const siguiente = { ...prev };
        for (const id of faltantes) siguiente[id] = "Playlist (no encontrada)";
        for (const fila of data ?? []) siguiente[fila.id as string] = fila.nombre as string;
        return siguiente;
      });
    })();
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsPlaylist.join(",")]);

  const grupos: GrupoOffline[] = useMemo(() => {
    const deLasPlaylists: GrupoOffline[] = idsPlaylist
      .map((id) => ({
        clave: id,
        // Si la playlist ya no existe (se borró sin pasar por el botón
        // de la propia app, p.ej. a mano en Supabase) nombresPlaylist[id]
        // queda en "Playlist (no encontrada)" — no se pierde el tema,
        // solo se ve sin nombre real.
        nombre: nombresPlaylist[id] ?? "Cargando…",
        tracks: porPlaylistId[id],
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
    const grupoSueltos: GrupoOffline[] =
      sueltos.length > 0 ? [{ clave: CLAVE_SUELTOS, nombre: "Guardados sueltos", tracks: sueltos }] : [];
    return [...deLasPlaylists, ...grupoSueltos];
  }, [idsPlaylist, porPlaylistId, sueltos, nombresPlaylist]);

  const grupoExpandido = grupos.find((g) => g.clave === expandidoClave) ?? null;
  const tracksDelGrupoExpandido = grupoExpandido?.tracks ?? [];
  const { acciones: accionesBase, escucha } = useAccionesLista(tracksDelGrupoExpandido);

  async function quitar(id: string) {
    setQuitandoId(id);
    try {
      await borrarOfflineDelTodo(id);
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setQuitandoId(null);
    }
  }

  // Mismo paquete de acciones (play/favorito funcionan igual), pero el
  // ícono de "sin conexión" se repisa: acá siempre está guardado, y
  // tocarlo lo quita del todo en vez de alternar el origen "manual".
  //
  // Play de cada tema: todo lo que se lista acá ya está guardado, así que
  // suena siempre (igual que el botón "Reproducir" del grupo), sin pasar
  // por el chequeo de suscripción/muestra gratis de las otras listas —
  // ese chequeo necesita conexión (el perfil y la muestra vienen de
  // Supabase), y sin señal bloqueaba cada tema uno por uno. Sigue con el
  // resto del grupo desde ese tema.
  const acciones: AccionesFila = {
    ...accionesBase,
    puedeEscuchar: () => true,
    onReproducir: (track, filaEl) => {
      filaEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      if (player.trackActual?.id === track.id) {
        player.togglePlay();
        return;
      }
      if (grupoExpandido) void reproducirGrupo(grupoExpandido, false, track.id);
    },
    estaCargando: (id) => cargandoTemaId === id || accionesBase.estaCargando(id),
    esOffline: () => true,
    guardandoOfflineId: quitandoId,
    onToggleOffline: (track) => void quitar(track.id),
  };

  // Arranca el grupo entero en el reproductor global, en orden, con
  // reproducción continua — mismo mecanismo que "Reproducir" en
  // PlaylistsPage, pero resolviendo con obtenerUrlReproduccion (la
  // misma que ya usa cada play individual acá): como todo esto YA está
  // guardado offline, nunca pega contra la red, tal cual promete el
  // nombre de la pantalla.
  // `aleatorio`: mismo mecanismo que en PlaylistsPage — se mezcla
  // (Fisher-Yates, ver lib/tracks) una sola vez acá, así que la cola
  // queda fija en ese orden mezclado para toda la escucha.
  // `desdeId`: arrancar desde ese tema (el play de una fila) en vez del
  // primero; la cola sigue siendo el grupo entero, en su orden.
  async function reproducirGrupo(grupo: GrupoOffline, aleatorio = false, desdeId?: string) {
    if (grupo.tracks.length === 0) return;
    const tracks = aleatorio ? mezclar(grupo.tracks) : grupo.tracks;
    const primero = (desdeId && tracks.find((t) => t.id === desdeId)) || tracks[0];
    setAvisoReproducir(null);
    if (desdeId) {
      setCargandoTemaId(primero.id);
    } else {
      setModoReproduccion(aleatorio ? "azar" : "orden");
      setReproduciendoClave(grupo.clave);
    }
    try {
      const { url, duracion_seg, peaks } = await obtenerUrlReproduccion(primero.id);
      if (!desdeId && !player.modoContinuo) player.toggleModoContinuo();
      player.reproducir(
        {
          id: primero.id,
          titulo: primero.titulo,
          artista_original: primero.artista_original,
          remixer: primero.remixer,
          duracion_seg: duracion_seg ?? primero.duracion_seg,
          portada_url: primero.portada_url,
          url,
          peaks,
        },
        {
          cola: tracks.map((t) => ({
            id: t.id,
            titulo: t.titulo,
            artista_original: t.artista_original,
            remixer: t.remixer,
            duracion_seg: t.duracion_seg,
            portada_url: t.portada_url,
          })),
          resolverUrl: async (id) => {
            const r = await obtenerUrlReproduccion(id);
            return { url: r.url, duracion_seg: r.duracion_seg, peaks: r.peaks };
          },
        },
      );
    } catch (e) {
      setAvisoReproducir(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setReproduciendoClave(null);
      setCargandoTemaId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display font-extrabold text-3xl tracking-[-0.5px] m-0">Sin conexión</h1>
        <p className="text-muted text-sm mt-1 m-0">
          Temas guardados en este celular/navegador para escuchar sin gastar datos — cifrados, no son
          archivos sueltos que se puedan copiar. Se guardan tocando el ícono en cualquier tema, o
          "Guardar sin conexión" en una playlist completa.
        </p>
        {!cargando && items.length > 0 && (
          <p className="text-xs text-muted-2 mt-1 m-0">
            {items.length} tema{items.length === 1 ? "" : "s"} · {formatearTamano(bytesTotal)} ocupados
          </p>
        )}
      </div>

      {avisoReproducir && (
        <p className="text-sm bg-card border border-border-soft rounded-xl px-4 py-3 m-0">{avisoReproducir}</p>
      )}
      {escucha.avisoAccion && (
        <p className="text-sm bg-card border border-border-soft rounded-xl px-4 py-3 m-0">{escucha.avisoAccion}</p>
      )}
      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {cargando && <p className="text-sm text-muted m-0">Cargando…</p>}

      {!cargando && grupos.length === 0 && (
        <div className="bg-card rounded-2xl border border-border-soft p-8 text-center text-muted text-sm">
          Todavía no guardaste nada para escuchar sin conexión.
        </div>
      )}

      {!cargando && grupos.length > 0 && (
        <div className="flex flex-col gap-2.5">
          {grupos.map((g) => {
            const abierto = expandidoClave === g.clave;
            return (
              <div key={g.clave} className="bg-card rounded-2xl border border-border-soft overflow-hidden">
                <div className="w-full flex flex-wrap items-center gap-2 p-3">
                  <button
                    type="button"
                    onClick={() => setExpandidoClave((actual) => (actual === g.clave ? null : g.clave))}
                    aria-expanded={abierto}
                    className="flex items-center gap-3 text-left appearance-none bg-transparent border-none cursor-pointer min-w-0 flex-1 basis-[180px]"
                  >
                    <CaratulaPlaylist tracks={g.tracks} nombre={g.nombre} className="w-12 h-12 rounded-lg shrink-0" />
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display font-bold text-base m-0 truncate">{g.nombre}</h2>
                      <p className="text-xs text-muted mt-0.5 m-0 truncate">
                        {g.tracks.length} track{g.tracks.length === 1 ? "" : "s"}
                      </p>
                    </div>
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={`shrink-0 text-muted transition-transform ${abierto ? "rotate-180" : ""}`}
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    onClick={() => reproducirGrupo(g)}
                    disabled={(reproduciendoClave === g.clave && modoReproduccion === "orden") || g.tracks.length === 0}
                    aria-label={`Reproducir ${g.nombre}`}
                    title="Reproducir"
                    className="shrink-0 p-2 flex items-center justify-center rounded-lg border border-border hover:border-ink transition-colors appearance-none bg-transparent cursor-pointer disabled:opacity-50"
                  >
                    {reproduciendoClave === g.clave && modoReproduccion === "orden" ? (
                      <span className="text-xs px-0.5">…</span>
                    ) : (
                      <IconoPlay />
                    )}
                  </button>
                </div>

                {abierto && (
                  <div className="px-4 pb-4 pt-3 flex flex-col gap-3 border-t border-border-soft">
                    <ListaTracks
                      tracks={g.tracks}
                      acciones={acciones}
                      puedeDescargar={esLicenciaDj(perfil)}
                      vacio="Este grupo todavía no tiene temas."
                      conTarjeta={false}
                    />
                    <div className="flex items-center gap-3 pt-1 flex-wrap">
                      <button
                        type="button"
                        onClick={() => reproducirGrupo(g)}
                        disabled={(reproduciendoClave === g.clave && modoReproduccion === "orden") || g.tracks.length === 0}
                        className="text-sm font-semibold bg-accent text-white px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-50"
                      >
                        {reproduciendoClave === g.clave && modoReproduccion === "orden" ? "Cargando…" : "Reproducir"}
                      </button>
                      <button
                        type="button"
                        onClick={() => reproducirGrupo(g, true)}
                        disabled={(reproduciendoClave === g.clave && modoReproduccion === "azar") || g.tracks.length === 0}
                        className="text-sm font-semibold bg-transparent text-ink border border-border px-4 py-2 rounded-full appearance-none cursor-pointer disabled:opacity-50"
                      >
                        {reproduciendoClave === g.clave && modoReproduccion === "azar" ? "Cargando…" : "Reproducir al azar"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <AvisoSuscripcionModal mensaje={escucha.avisoSuscripcion} onCerrar={() => escucha.setAvisoSuscripcion(null)} />
    </div>
  );
}
