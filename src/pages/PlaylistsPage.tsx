import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { tomarDestino } from "../lib/destino";
import { compartirEnlace, enlaceLista } from "../lib/compartir";
import { supabase, traerTodasLasFilas } from "../lib/supabase";
import { descargarVariosComoZip, descargarPlaylistZip, ApiError } from "../lib/api";
import { formatearFecha, mensajeErrorAmigable } from "../lib/format";
import { ordenarGenerosAlfabetico, type Genero } from "../lib/types";
import { useAuth, tieneAccesoActivo, esLicenciaDj, MENSAJE_SIN_ACCESO_ACTIVO } from "../lib/auth";
import { usePlayer } from "../lib/player";
import {
  guardarOfflinePlaylist,
  listarIdsConOrigenPlaylist,
  obtenerUrlReproduccion,
  onCambioOffline,
  playlistGuardadaOffline,
  quitarOfflinePlaylist,
} from "../lib/offline";
import { SELECT_TRACK_RESUMEN, mezclar, type TrackResumen } from "../lib/tracks";
import { useAccionesLista } from "../lib/escucha";
import ListaTracks, { IconoBajar, type AccionesFila } from "../components/ListaTracks";
import CaratulaPlaylist from "../components/CaratulaPlaylist";
import BotonOffline from "../components/BotonOffline";
import AvisoSuscripcionModal from "../components/AvisoSuscripcionModal";
import { CasillaPrivada, IconoCandado, LISTA_NUEVA_PRIVADA } from "../lib/listaPrivada";

function IconoPlay() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6 4 L20 12 L6 20 Z" />
    </svg>
  );
}

function IconoCompartir() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
    </svg>
  );
}

function IconoLapiz() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 20h4l10.5-10.5a2 2 0 0 0 0-2.83l-1.17-1.17a2 2 0 0 0-2.83 0L4 16v4Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="m13.5 6.5 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function IconoTacho() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-9 0 1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10 11v6M14 11v6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

interface PlaylistFila {
  id: string;
  nombre: string;
  descripcion: string | null;
  creado_por: string | null;
  fecha_creacion: string;
  /** false = privada (solo la ve quien la creó y el Admin). */
  es_publica: boolean;
  /** Va en el enlace de Compartir: con él se abre aunque sea privada. */
  codigo_compartir: string | null;
  perfiles: { nombre_dj: string | null } | null;
}

export default function PlaylistsPage() {
  const { session, perfil } = useAuth();
  const player = usePlayer();
  // Enlace compartido: /playlists?lista=<id> abre esa lista desplegada.
  const [searchParams] = useSearchParams();
  const listaCompartidaId = searchParams.get("lista");
  const codigoCompartido = searchParams.get("c");
  const listaCompartidaAbiertaRef = useRef<string | null>(null);

  const [playlists, setPlaylists] = useState<PlaylistFila[]>([]);
  const [tracksPorPlaylist, setTracksPorPlaylist] = useState<Record<string, TrackResumen[]>>({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const [descargandoId, setDescargandoId] = useState<string | null>(null);
  const [progresoZip, setProgresoZip] = useState<{ hechos: number; total: number } | null>(null);
  const [reproduciendoId, setReproduciendoId] = useState<string | null>(null);
  const [modoReproduccion, setModoReproduccion] = useState<"orden" | "azar">("orden");
  const [confirmandoBorrarId, setConfirmandoBorrarId] = useState<string | null>(null);
  const [borrandoId, setBorrandoId] = useState<string | null>(null);

  // Renombrar playlist — mismo patrón de toggle que Borrar (ver más abajo).
  const [renombrandoId, setRenombrandoId] = useState<string | null>(null);
  const [nombreEditado, setNombreEditado] = useState("");
  const [guardandoNombreId, setGuardandoNombreId] = useState<string | null>(null);
  // Dónde se muestra la confirmación de Borrar / el campo de Renombrar:
  // "arriba" = pegado a la fila del nombre (desde los íconos, sin
  // desplegar la lista — pedido de Edgar, 18/12/2026, para no tener que
  // bajar hasta el final); "abajo" = en los botones del final de la lista
  // desplegada.
  const [lugarAccion, setLugarAccion] = useState<"arriba" | "abajo">("arriba");

  // Qué playlist está desplegada ahora mismo (menú compacto, estilo
  // Spotify: se ve la lista de nombres y al entrar en uno se despliega su
  // contenido completo — ver el render más abajo). Solo una a la vez.
  const [expandidaId, setExpandidaId] = useState<string | null>(null);

  // Acciones (reproducir, corazón, bajar, sin conexión) para los temas de
  // la playlist desplegada — mismo mecanismo que Favoritos/Novedades/
  // Descargas (ver lib/escucha.ts), así cada tema de la playlist tiene su
  // propio reproductor, no solo el botón "Reproducir" de la playlist
  // entera. La "cola" para reproducción continua es la de ESA playlist
  // nada más (como acá solo una puede estar desplegada a la vez, alcanza
  // con un solo useAccionesLista a nivel de página).
  const tracksDeLaExpandida = expandidaId ? (tracksPorPlaylist[expandidaId] ?? []) : [];
  const { acciones: accionesTracksBase, escucha } = useAccionesLista(tracksDeLaExpandida);

  // El ícono de "sin conexión" de cada tema, DENTRO de la playlist
  // desplegada, se repisa para contar también el origen de ESTA
  // playlist — no solo lo guardado "a mano" (ver el comentario de
  // esGuardadoManual en lib/offline.ts: a propósito el ícono normal del
  // Catálogo/Favoritos/etc. no cuenta el origen de playlist, para no
  // confundir "esto lo elegí yo" con "esto vino de bajar una lista
  // entera" EN ESOS contextos). Acá, mirando justamente el contenido de
  // la playlist que se bajó, pasa lo contrario: si no se pinta, parece
  // que el guardado no funcionó. Edgar lo notó con una playlist
  // bajada entera ("Guardada sin conexión" arriba) cuyos temas seguían
  // con el ícono apagado.
  const [idsConOrigenPorPlaylist, setIdsConOrigenPorPlaylist] = useState<Record<string, Set<string>>>({});
  useEffect(() => {
    if (!expandidaId) return;
    let cancelado = false;
    const cargar = () => {
      void listarIdsConOrigenPlaylist(expandidaId).then((ids) => {
        if (!cancelado) setIdsConOrigenPorPlaylist((prev) => ({ ...prev, [expandidaId]: ids }));
      });
    };
    cargar();
    const quitarListener = onCambioOffline(cargar);
    return () => {
      cancelado = true;
      quitarListener();
    };
  }, [expandidaId]);
  const idsConOrigenExpandida = expandidaId ? (idsConOrigenPorPlaylist[expandidaId] ?? new Set<string>()) : new Set<string>();

  const accionesTracks: AccionesFila = {
    ...accionesTracksBase,
    esOffline: (id) => accionesTracksBase.esOffline(id) || idsConOrigenExpandida.has(id),
  };

  // Qué playlists están guardadas offline (cifrado, para escuchar sin
  // conexión — ver lib/offline.ts): todos sus temas con el origen
  // "playlist:<id>". Se recalcula cada vez que cambia algo offline (en
  // esta pantalla o en otra) o la lista de tracks por playlist.
  const [offlinePorPlaylist, setOfflinePorPlaylist] = useState<Record<string, boolean>>({});
  const [guardandoOfflineId, setGuardandoOfflineId] = useState<string | null>(null);

  const [generos, setGeneros] = useState<Genero[]>([]);
  const [generoGenId, setGeneroGenId] = useState("");
  const [cantidadGen, setCantidadGen] = useState("20");
  const [bpmMinGen, setBpmMinGen] = useState("");
  const [bpmMaxGen, setBpmMaxGen] = useState("");
  const [generando, setGenerando] = useState(false);
  const [generarPrivada, setGenerarPrivada] = useState(LISTA_NUEVA_PRIVADA);
  const [cambiandoPrivacidadId, setCambiandoPrivacidadId] = useState<string | null>(null);

  // Recalcula qué playlists están 100% guardadas offline cada vez que
  // cambia la lista de tracks por playlist, o algo offline en CUALQUIER
  // pantalla (p.ej. se quitó un tema a mano desde el Catálogo).
  useEffect(() => {
    let cancelado = false;
    const recalcular = () => {
      void Promise.all(
        Object.entries(tracksPorPlaylist).map(async ([id, tracks]) => [
          id,
          await playlistGuardadaOffline(id, tracks.map((t) => t.id)),
        ] as const),
      ).then((pares) => {
        if (!cancelado) setOfflinePorPlaylist(Object.fromEntries(pares));
      });
    };
    recalcular();
    const quitarListener = onCambioOffline(recalcular);
    return () => {
      cancelado = true;
      quitarListener();
    };
  }, [tracksPorPlaylist]);

  // Enlace de Compartir con el código de la lista: la base anota que esta
  // cuenta la abrió (abrir_lista_compartida, sql/036) y desde ahí la ve,
  // aunque sea privada. Si el código no corresponde, no pasa nada y la
  // lista no aparece. Corre de nuevo cuando llega otro enlace con la
  // página ya abierta (la app de Android navega sin recargar) o cuando la
  // sesión termina de cargar después de abrir la página.
  const enlaceAbiertoRef = useRef<string | null>(null);
  const cargaInicialHechaRef = useRef(false);
  useEffect(() => {
    void (async () => {
      const usuario = session?.user.id;
      const clave = listaCompartidaId && codigoCompartido && usuario ? `${listaCompartidaId}|${codigoCompartido}|${usuario}` : null;
      if (clave && enlaceAbiertoRef.current !== clave) {
        enlaceAbiertoRef.current = clave;
        cargaInicialHechaRef.current = true;
        try {
          await supabase.rpc("abrir_lista_compartida", {
            p_playlist_id: listaCompartidaId,
            p_codigo: codigoCompartido,
          });
        } catch {
          // sigue igual: si no se pudo, se ve como enlace no disponible
        }
        await cargarPlaylists();
        return;
      }
      if (!cargaInicialHechaRef.current) {
        cargaInicialHechaRef.current = true;
        await cargarPlaylists();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listaCompartidaId, codigoCompartido, session?.user.id]);

  useEffect(() => {
    (async () => {
      try {
        const { data, error } = await supabase
          .from("generos")
          .select("*")
          .eq("activo", true)
          .order("orden");
        if (!error && data) setGeneros(ordenarGenerosAlfabetico(data));
      } catch {
        // el selector de género simplemente queda vacío si esto falla
      }
    })();
  }, []);

  async function generarPlaylist() {
    const cantidad = Number(cantidadGen);
    if (!cantidad || cantidad < 1) {
      setAviso("Poné una cantidad de temas válida.");
      return;
    }
    // Mismo chequeo que en el Catálogo al guardar una playlist — si no,
    // el insert de más abajo lo rechaza igual por RLS, pero con el
    // mensaje crudo de Postgres en vez de uno que diga por qué.
    if (!tieneAccesoActivo(perfil)) {
      setAviso(MENSAJE_SIN_ACCESO_ACTIVO);
      return;
    }

    setGenerando(true);
    setAviso(null);
    setError(null);
    try {
      // Paginado con traerTodasLasFilas (ver lib/supabase.ts) en vez de un
      // solo `.limit(1000)` — con un género/rango de BPM que matchee más
      // de 1000 temas, esa sola consulta se topaba en silencio con el
      // tope de filas por respuesta de Supabase y la playlist generada
      // salía siempre de ese primer puñado de candidatos (ni random de
      // verdad sobre TODO lo que matchea). El `.order("id")` es solo para
      // que la paginación sea estable entre vueltas — el orden en sí no
      // importa, total se mezcla (mezclar) antes de elegir.
      const candidatos = await traerTodasLasFilas<{ id: string }>((desde, hasta) => {
        let query = supabase.from("tracks").select("id").eq("estado", "activo").order("id");
        if (generoGenId) query = query.eq("genero_id", generoGenId);
        if (bpmMinGen) query = query.gte("bpm", Number(bpmMinGen));
        if (bpmMaxGen) query = query.lte("bpm", Number(bpmMaxGen));
        return query.range(desde, hasta);
      });
      if (candidatos.length === 0) {
        setAviso("No hay tracks que coincidan con esos filtros.");
        return;
      }

      const elegidos = mezclar(candidatos).slice(0, cantidad);

      const nombreGenero = generos.find((g) => g.id === generoGenId)?.nombre ?? "Mix";
      let nombre = nombreGenero;
      if (bpmMinGen || bpmMaxGen) {
        nombre += ` ${bpmMinGen || "?"}-${bpmMaxGen || "?"} BPM`;
      }
      nombre += ` (${elegidos.length} temas)`;

      const { data: playlist, error: errPlaylist } = await supabase
        .from("playlists")
        .insert({
          nombre,
          descripcion: "Generada automáticamente por género/BPM.",
          creado_por: session?.user.id,
          es_publica: !generarPrivada,
        })
        .select()
        .single();
      if (errPlaylist || !playlist) throw errPlaylist ?? new Error("No se pudo crear la playlist.");

      const filas = elegidos.map((t, i) => ({
        playlist_id: playlist.id as string,
        track_id: t.id as string,
        orden: i,
      }));
      const { error: errTracks } = await supabase.from("playlist_tracks").insert(filas);
      if (errTracks) throw errTracks;

      setAviso(
        elegidos.length < cantidad
          ? `Solo había ${elegidos.length} track(s) que coincidían — se creó "${nombre}" con esos.`
          : `Playlist "${nombre}" creada.`,
      );
      await cargarPlaylists();
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setGenerando(false);
    }
  }

  // Llegó desde un enlace compartido: ya se usó el destino guardado al
  // entrar (ver lib/destino.ts), y se abre esa lista una vez, apenas
  // carguen las listas.
  const listaCompartidaVisible = !!listaCompartidaId && playlists.some((p) => p.id === listaCompartidaId);
  const listaCompartidaNoVisible = !!listaCompartidaId && !cargando && !error && !listaCompartidaVisible;
  useEffect(() => {
    if (!listaCompartidaId) return;
    tomarDestino();
    if (!listaCompartidaVisible || listaCompartidaAbiertaRef.current === listaCompartidaId) return;
    listaCompartidaAbiertaRef.current = listaCompartidaId;
    setExpandidaId(listaCompartidaId);
    requestAnimationFrame(() => {
      document
        .getElementById(`playlist-${listaCompartidaId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [listaCompartidaId, listaCompartidaVisible]);

  // Comparte el enlace de la lista con el menú del celular (WhatsApp,
  // etc.). Donde no hay menú para compartir (algunas compus), copia el
  // enlace para pegarlo.
  async function compartirPlaylist(playlist: PlaylistFila) {
    const url = enlaceLista(playlist.id, playlist.codigo_compartir);
    const r = await compartirEnlace(playlist.nombre, `Escuchá la lista "${playlist.nombre}" en PLAYLIST`, url);
    if (r === "copiado") setAviso("Copié el enlace de la lista. Pegalo en WhatsApp o donde quieras compartirlo.");
    else if (r === "sinCopiar") setAviso(`Copiá este enlace para compartir la lista: ${url}`);
  }

  async function cargarPlaylists() {
    setCargando(true);
    setError(null);
    try {
      const { data: playlistsData, error: errPlaylists } = await supabase
        .from("playlists")
        .select("id, nombre, descripcion, creado_por, fecha_creacion, es_publica, codigo_compartir, perfiles(nombre_dj)")
        .order("fecha_creacion", { ascending: false });
      if (errPlaylists) throw errPlaylists;

      const lista = (playlistsData ?? []) as unknown as PlaylistFila[];
      setPlaylists(lista);

      if (lista.length > 0) {
        // Paginado con traerTodasLasFilas: esto junta los tracks de TODAS
        // las playlists en una sola consulta (ver el .in() de abajo), así
        // que el total de filas crece con la cantidad de playlists Y de
        // temas por playlist — exactamente el mismo riesgo de toparse en
        // silencio con el tope de filas de Supabase que ya tenía
        // CatalogoPage (ver lib/supabase.ts). El orden compuesto
        // (playlist_id, orden) es solo para que la paginación sea
        // estable entre vueltas.
        const idsPlaylists = lista.map((p) => p.id);
        const itemsData = await traerTodasLasFilas<{
          playlist_id: string;
          tracks: TrackResumen | null;
        }>((desde, hasta) =>
          supabase
            .from("playlist_tracks")
            .select(`playlist_id, orden, tracks!inner(${SELECT_TRACK_RESUMEN}, estado)`)
            .in("playlist_id", idsPlaylists)
            // Un tema borrado (estado 'eliminado') desaparece de las listas.
            .neq("tracks.estado", "eliminado")
            .order("playlist_id")
            .order("orden")
            .range(desde, hasta),
        );

        const agrupado: Record<string, TrackResumen[]> = {};
        for (const fila of itemsData) {
          if (!fila.tracks) continue;
          (agrupado[fila.playlist_id] ??= []).push(fila.tracks);
        }
        setTracksPorPlaylist(agrupado);
      } else {
        setTracksPorPlaylist({});
      }
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  // Arranca la playlist en el reproductor global, y prende la
  // reproducción continua si no estaba prendida ya — "reproducir la
  // playlist" implica que siga sola de un tema al siguiente, no que haya
  // que ir tocando play track por track. La cola queda armada con los
  // tracks de ESTA playlist, no con el catálogo filtrado como en
  // CatalogoPage — mismo mecanismo (ver player.tsx), solo cambia de
  // dónde sale la lista.
  //
  // `aleatorio`: para escuchar en otro orden que no sea el guardado —
  // se mezcla (Fisher-Yates, ver `mezclar` más arriba) una sola vez acá,
  // así que "siguiente"/"anterior" recorren ESE orden mezclado como
  // cualquier otra cola, sin tocar nada del reproductor en sí.
  async function reproducirPlaylist(playlist: PlaylistFila, aleatorio = false) {
    const tracksGuardados = tracksPorPlaylist[playlist.id] ?? [];
    if (tracksGuardados.length === 0) return;
    const tracks = aleatorio ? mezclar(tracksGuardados) : tracksGuardados;

    setAviso(null);
    setModoReproduccion(aleatorio ? "azar" : "orden");
    setReproduciendoId(playlist.id);
    try {
      const primero = tracks[0];
      const { url, duracion_seg, peaks } = await obtenerUrlReproduccion(primero.id, { reusarReciente: true });
      if (!player.modoContinuo) player.toggleModoContinuo();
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
      setAviso(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setReproduciendoId(null);
    }
  }

  // Guarda offline TODOS los temas de la playlist de una — o, si ya
  // estaba, saca ese origen de todos (los que además estén guardados a
  // mano, u otra playlist, quedan igual — ver lib/offline.ts).
  async function toggleOfflinePlaylist(playlist: PlaylistFila) {
    const tracks = tracksPorPlaylist[playlist.id] ?? [];
    if (tracks.length === 0) return;
    setAviso(null);
    setGuardandoOfflineId(playlist.id);
    try {
      if (offlinePorPlaylist[playlist.id]) {
        await quitarOfflinePlaylist(playlist.id);
      } else {
        await guardarOfflinePlaylist(playlist.id, tracks);
      }
    } catch (e) {
      setAviso(e instanceof Error ? e.message : mensajeErrorAmigable(e));
    } finally {
      setGuardandoOfflineId(null);
    }
  }

  async function handleDescargarZip(playlist: PlaylistFila) {
    setDescargandoId(playlist.id);
    setAviso(null);
    setProgresoZip(null);
    try {
      const { archivos } = await descargarPlaylistZip(playlist.id);
      const nombreBase = playlist.nombre.trim().replace(/[\\/:*?"<>|]+/g, "-") || "playlist";
      const { fallidos } = await descargarVariosComoZip(
        archivos,
        `${nombreBase}.zip`,
        (hechos, total) => setProgresoZip({ hechos, total }),
        // 01, 02, 03… adelante de cada tema, en el orden de la lista.
        { numerar: true },
      );
      if (fallidos.length > 0) {
        setAviso(
          `Se descargó el .zip, pero ${fallidos.length} tema(s) no se pudieron incluir: ${fallidos.join(", ")}`,
        );
      }
    } catch (e) {
      setAviso(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setDescargandoId(null);
      setProgresoZip(null);
    }
  }

  // Permitido por RLS para el dueño de la playlist (o admin) — ver
  // "editar_playlist_propia_o_admin" en sql/002_mejoras.sql, ya existía
  // desde el vamos, solo faltaba el botón en la UI.
  async function handleRenombrar(playlist: PlaylistFila) {
    const nuevoNombre = nombreEditado.trim();
    if (!nuevoNombre) {
      setAviso("El nombre no puede quedar vacío.");
      return;
    }
    if (nuevoNombre === playlist.nombre) {
      setRenombrandoId(null);
      return;
    }
    setGuardandoNombreId(playlist.id);
    setAviso(null);
    try {
      const { error } = await supabase.from("playlists").update({ nombre: nuevoNombre }).eq("id", playlist.id);
      if (error) throw error;
      setPlaylists((prev) => prev.map((p) => (p.id === playlist.id ? { ...p, nombre: nuevoNombre } : p)));
      setRenombrandoId(null);
    } catch (e) {
      setAviso(mensajeErrorAmigable(e));
    } finally {
      setGuardandoNombreId(null);
    }
  }

  async function cambiarPrivacidad(playlist: PlaylistFila) {
    const esPublica = playlist.es_publica === false;
    setCambiandoPrivacidadId(playlist.id);
    setAviso(null);
    try {
      const { error } = await supabase.from("playlists").update({ es_publica: esPublica }).eq("id", playlist.id);
      if (error) throw error;
      setPlaylists((prev) => prev.map((p) => (p.id === playlist.id ? { ...p, es_publica: esPublica } : p)));
      setAviso(
        esPublica
          ? `"${playlist.nombre}" ahora es pública: la ven todos.`
          : `"${playlist.nombre}" ahora es privada: no aparece en Listas para los demás, pero la abre quien tenga el enlace de Compartir.`,
      );
    } catch (e) {
      setAviso(mensajeErrorAmigable(e));
    } finally {
      setCambiandoPrivacidadId(null);
    }
  }

  /** Quien abrió una lista privada ajena con el enlace la saca de sus
   * Listas (borra solo su propio acceso; la lista sigue intacta). */
  async function quitarCompartida(playlist: PlaylistFila) {
    setAviso(null);
    try {
      const { error } = await supabase
        .from("playlists_compartidas")
        .delete()
        .eq("playlist_id", playlist.id)
        .eq("usuario_id", session?.user.id ?? "");
      if (error) throw error;
      setPlaylists((prev) => prev.filter((p) => p.id !== playlist.id));
      void quitarOfflinePlaylist(playlist.id);
      setAviso(`Quitaste "${playlist.nombre}" de tus listas. Con el enlace la podés volver a abrir.`);
    } catch (e) {
      setAviso(mensajeErrorAmigable(e));
    }
  }

  async function handleBorrar(playlist: PlaylistFila) {
    setBorrandoId(playlist.id);
    setAviso(null);
    try {
      const { error } = await supabase.from("playlists").delete().eq("id", playlist.id);
      if (error) throw error;
      setPlaylists((prev) => prev.filter((p) => p.id !== playlist.id));
      // Limpia lo guardado offline que dependía SOLO de esta playlist —
      // lo que además esté guardado a mano (u otra playlist) no se toca.
      void quitarOfflinePlaylist(playlist.id);
    } catch (e) {
      setAviso(mensajeErrorAmigable(e));
    } finally {
      setBorrandoId(null);
      setConfirmandoBorrarId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display font-extrabold text-3xl tracking-[-0.5px] m-0">Playlists</h1>
        <p className="text-muted text-sm mt-1">
          Generalas acá por género/BPM, o armalas a mano desde el Catálogo seleccionando tracks.
          Las públicas las ve todo el club; las privadas, solo vos y quien reciba su enlace.
        </p>
      </div>

      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
        <div>
          <h2 className="font-display font-bold text-lg m-0">Generar playlist</h2>
          <p className="text-xs text-muted mt-1 m-0">
            Elegí género y rango de BPM, y cuántos temas querés — arma una playlist al azar con lo que
            matchee (podés dejar los campos que no te importen vacíos) y queda lista para descargar.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex flex-col gap-1.5 min-w-[160px]">
            <label htmlFor="generoGen" className="text-xs font-semibold text-body">
              Género
            </label>
            <select
              id="generoGen"
              value={generoGenId}
              onChange={(e) => setGeneroGenId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
            >
              <option value="">Todos</option>
              {generos.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5 w-28">
            <label htmlFor="bpmMinGen" className="text-xs font-semibold text-body">
              BPM min
            </label>
            <input
              id="bpmMinGen"
              type="number"
              value={bpmMinGen}
              onChange={(e) => setBpmMinGen(e.target.value)}
              className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
            />
          </div>
          <div className="flex flex-col gap-1.5 w-28">
            <label htmlFor="bpmMaxGen" className="text-xs font-semibold text-body">
              BPM max
            </label>
            <input
              id="bpmMaxGen"
              type="number"
              value={bpmMaxGen}
              onChange={(e) => setBpmMaxGen(e.target.value)}
              className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
            />
          </div>
          <div className="flex flex-col gap-1.5 w-28">
            <label htmlFor="cantidadGen" className="text-xs font-semibold text-body">
              Cantidad
            </label>
            <input
              id="cantidadGen"
              type="number"
              min={1}
              value={cantidadGen}
              onChange={(e) => setCantidadGen(e.target.value)}
              className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
            />
          </div>
          <CasillaPrivada privada={generarPrivada} onChange={setGenerarPrivada} id="generar-lista-privada" />
          <button
            type="button"
            onClick={generarPlaylist}
            disabled={generando}
            className="text-sm font-semibold bg-ink text-cream px-5 py-2.5 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
          >
            {generando ? "Generando…" : "Generar playlist"}
          </button>
        </div>
      </div>

      {listaCompartidaNoVisible && (
        <div className="text-sm bg-card border border-border-soft rounded-xl px-4 py-3 flex flex-col gap-2">
          {tieneAccesoActivo(perfil) ? (
            <p className="m-0">La lista que te compartieron ya no está disponible o es privada.</p>
          ) : (
            <>
              <p className="m-0">
                Te compartieron una lista. Para verla y escucharla necesitás una suscripción activa.
              </p>
              <Link to="/suscripcion" className="self-start font-semibold text-accent">
                Ver suscripción
              </Link>
            </>
          )}
        </div>
      )}
      {aviso && (
        <p className="text-sm bg-card border border-border-soft rounded-xl px-4 py-3 m-0">{aviso}</p>
      )}
      {escucha.avisoAccion && (
        <p className="text-sm bg-card border border-border-soft rounded-xl px-4 py-3 m-0">{escucha.avisoAccion}</p>
      )}
      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}

      {cargando && <p className="text-sm text-muted m-0">Cargando…</p>}

      <div className="flex flex-col gap-4 w-full">
      {!cargando && !error && playlists.length === 0 && (
        <div className="bg-card rounded-2xl border border-border-soft p-8 text-center text-muted text-sm">
          Todavía no hay playlists guardadas. Armá una desde el Catálogo seleccionando tracks.
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        {playlists.map((p) => {
          const tracks = tracksPorPlaylist[p.id] ?? [];
          const esDueno = p.creado_por === session?.user.id || perfil?.rol === "admin";
          // Privada de otra cuenta que esta abrió con el enlace de Compartir.
          const compartidaConmigo = !esDueno && p.es_publica === false;
          const abierta = expandidaId === p.id;
          return (
            <div
              key={p.id}
              id={`playlist-${p.id}`}
              className="bg-card rounded-2xl border border-border-soft overflow-hidden scroll-mt-20"
            >
              {/* Fila compacta: carátula collage + nombre + metadata — al
                  tocarla se despliega/cierra el contenido completo, como
                  la lista de playlists de Spotify. El contenido de los
                  temas en sí siguen necesitando desplegarla,
                  pero Edgar pidió poder reproducir, guardar sin conexión,
                  bajar y renombrar SIN tener que entrar — así que esas
                  cuatro viven acá al lado del nombre, fuera del botón de
                  desplegar (si no, quedarían "botón adentro de botón"). */}
              <div className="w-full flex flex-wrap items-center gap-2 p-3">
                <button
                  type="button"
                  onClick={() =>
                    setExpandidaId((actual) => {
                      if (actual === p.id) return null;
                      setConfirmandoBorrarId(null);
                      setRenombrandoId(null);
                      return p.id;
                    })
                  }
                  aria-expanded={abierta}
                  className="flex items-center gap-3 text-left appearance-none bg-transparent border-none cursor-pointer min-w-0 flex-1 basis-[180px]"
                >
                  <CaratulaPlaylist tracks={tracks} nombre={p.nombre} className="w-12 h-12 rounded-lg shrink-0" />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display font-bold text-base m-0 truncate">{p.nombre}</h2>
                    <p className="text-xs text-muted mt-0.5 m-0 truncate">
                      {p.es_publica === false && (
                        <span className="inline-flex items-center gap-0.5 font-semibold text-ink align-[-2px]">
                          <IconoCandado className="w-3 h-3" /> {compartidaConmigo ? "Privada, compartida con vos" : "Privada"} ·{" "}
                        </span>
                      )}
                      {p.perfiles?.nombre_dj ?? "—"} · {formatearFecha(p.fecha_creacion)} ·{" "}
                      {tracks.length} track{tracks.length === 1 ? "" : "s"}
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
                    className={`shrink-0 text-muted transition-transform ${abierta ? "rotate-180" : ""}`}
                  >
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => reproducirPlaylist(p)}
                    disabled={(reproduciendoId === p.id && modoReproduccion === "orden") || tracks.length === 0}
                    aria-label={`Reproducir ${p.nombre}`}
                    title="Reproducir"
                    className="shrink-0 p-2 flex items-center justify-center rounded-lg border border-border hover:border-ink transition-colors appearance-none bg-transparent cursor-pointer disabled:opacity-50"
                  >
                    {reproduciendoId === p.id && modoReproduccion === "orden" ? (
                      <span className="text-xs px-0.5">…</span>
                    ) : (
                      <IconoPlay />
                    )}
                  </button>

                  <BotonOffline
                    guardado={offlinePorPlaylist[p.id] ?? false}
                    cargando={guardandoOfflineId === p.id}
                    onClick={() => void toggleOfflinePlaylist(p)}
                  />

                  <button
                    type="button"
                    onClick={() => void compartirPlaylist(p)}
                    aria-label={`Compartir ${p.nombre}`}
                    title="Compartir"
                    className="shrink-0 p-2 flex items-center justify-center rounded-lg border border-border hover:border-ink transition-colors appearance-none bg-transparent cursor-pointer"
                  >
                    <IconoCompartir />
                  </button>

                  {/* Licencia Simple no descarga (sql/019_tipo_licencia.sql)
                      — puede reproducir/guardar sin conexión igual, solo
                      se le esconde este ícono. */}
                  {esLicenciaDj(perfil) && (
                    <button
                      type="button"
                      onClick={() => handleDescargarZip(p)}
                      disabled={descargandoId === p.id || tracks.length === 0}
                      aria-label={`Descargar ${p.nombre}`}
                      title="Descargar playlist completa"
                      className="shrink-0 p-2 flex items-center justify-center rounded-lg border border-border hover:border-ink transition-colors appearance-none bg-transparent cursor-pointer disabled:opacity-50"
                    >
                      {descargandoId === p.id ? <span className="text-xs px-0.5">…</span> : <IconoBajar />}
                    </button>
                  )}

                  {compartidaConmigo && (
                    <button
                      type="button"
                      onClick={() => void quitarCompartida(p)}
                      aria-label={`Quitar ${p.nombre} de mis listas`}
                      title="Quitar de mis listas"
                      className="shrink-0 p-2 flex items-center justify-center rounded-lg border border-border hover:border-accent hover:text-accent transition-colors appearance-none bg-transparent cursor-pointer"
                    >
                      <IconoTacho />
                    </button>
                  )}

                  {esDueno && (
                    <button
                      type="button"
                      onClick={() => void cambiarPrivacidad(p)}
                      disabled={cambiandoPrivacidadId === p.id}
                      aria-label={p.es_publica === false ? `Hacer pública ${p.nombre}` : `Hacer privada ${p.nombre}`}
                      title={p.es_publica === false ? "Privada: tocá para hacerla pública" : "Pública: tocá para hacerla privada"}
                      className={`shrink-0 p-2 flex items-center justify-center rounded-lg border transition-colors appearance-none cursor-pointer disabled:opacity-50 ${
                        p.es_publica === false ? "border-ink bg-ink text-cream" : "border-border bg-transparent hover:border-ink"
                      }`}
                    >
                      <IconoCandado abierto={p.es_publica !== false} />
                    </button>
                  )}

                  {esDueno && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmandoBorrarId(null);
                        setNombreEditado(p.nombre);
                        setLugarAccion("arriba");
                        setRenombrandoId(renombrandoId === p.id && lugarAccion === "arriba" ? null : p.id);
                      }}
                      aria-label={`Renombrar ${p.nombre}`}
                      title="Renombrar"
                      className="shrink-0 p-2 flex items-center justify-center rounded-lg border border-border hover:border-ink transition-colors appearance-none bg-transparent cursor-pointer"
                    >
                      <IconoLapiz />
                    </button>
                  )}

                  {esDueno && (
                    <button
                      type="button"
                      onClick={() => {
                        setRenombrandoId(null);
                        setLugarAccion("arriba");
                        setConfirmandoBorrarId(confirmandoBorrarId === p.id && lugarAccion === "arriba" ? null : p.id);
                      }}
                      aria-label={`Borrar ${p.nombre}`}
                      title="Borrar"
                      className="shrink-0 p-2 flex items-center justify-center rounded-lg border border-border hover:border-accent hover:text-accent transition-colors appearance-none bg-transparent cursor-pointer"
                    >
                      <IconoTacho />
                    </button>
                  )}
                </div>
              </div>

              {/* Confirmar borrado / renombrar desde los íconos de la
                  fila, sin desplegar la lista. También el avance de la
                  descarga cuando la lista está cerrada. */}
              {((esDueno && lugarAccion === "arriba" && (renombrandoId === p.id || confirmandoBorrarId === p.id)) ||
                (!abierta && descargandoId === p.id)) && (
                <div className="px-3 pb-3 -mt-1 flex flex-col gap-2">
                    {esDueno && renombrandoId === p.id && lugarAccion === "arriba" && (
                      <div className="flex items-center gap-2 w-full">
                        <input
                          type="text"
                          value={nombreEditado}
                          onChange={(e) => setNombreEditado(e.target.value)}
                          autoFocus
                          maxLength={120}
                          disabled={guardandoNombreId === p.id}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleRenombrar(p);
                            if (e.key === "Escape") setRenombrandoId(null);
                          }}
                          className="flex-1 min-w-[160px] px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft disabled:opacity-60"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenombrar(p)}
                          disabled={guardandoNombreId === p.id}
                          className="text-sm font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-50"
                        >
                          {guardandoNombreId === p.id ? "Guardando…" : "Guardar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenombrandoId(null)}
                          disabled={guardandoNombreId === p.id}
                          className="text-sm text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}

                    {esDueno && confirmandoBorrarId === p.id && lugarAccion === "arriba" && (
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-muted">¿Borrar "{p.nombre}" completa?</span>
                        <button
                          type="button"
                          onClick={() => handleBorrar(p)}
                          disabled={borrandoId === p.id}
                          className="text-sm font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-50"
                        >
                          {borrandoId === p.id ? "Borrando…" : "Confirmar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmandoBorrarId(null)}
                          disabled={borrandoId === p.id}
                          className="text-sm text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}
                  {!abierta && descargandoId === p.id && (
                    <span className="text-sm text-muted">
                      {progresoZip ? `Preparando el .zip… ${progresoZip.hechos}/${progresoZip.total}` : "Preparando el .zip…"}
                    </span>
                  )}
                </div>
              )}

              {abierta && (
                <div className="px-4 pb-4 pt-3 flex flex-col gap-3 border-t border-border-soft">
                  {/* Mismo componente de fila que Favoritos/Novedades/
                      Descargas: cada tema tiene acá su propio play/pausa
                      (toca uno y sigue con los que vienen después DENTRO
                      de esta playlist), corazón, sin conexión y bajar. */}
                  <ListaTracks
                    tracks={tracks}
                    acciones={accionesTracks}
                    puedeDescargar={esLicenciaDj(perfil)}
                    vacio="Esta playlist todavía no tiene temas."
                    conTarjeta={false}
                  />

                  <div className="flex items-center gap-3 pt-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => reproducirPlaylist(p)}
                      disabled={(reproduciendoId === p.id && modoReproduccion === "orden") || tracks.length === 0}
                      className="text-sm font-semibold bg-accent text-white px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-50"
                    >
                      {reproduciendoId === p.id && modoReproduccion === "orden" ? "Cargando…" : "Reproducir"}
                    </button>
                    {/* Orden guardado vs. al azar: pidió explícitamente poder
                        escuchar "en otro orden que no sea el que se guardó" —
                        se mezcla una sola vez al arrancar (ver `mezclar` y
                        `reproducirPlaylist`), no reordena nada en la base. */}
                    <button
                      type="button"
                      onClick={() => reproducirPlaylist(p, true)}
                      disabled={(reproduciendoId === p.id && modoReproduccion === "azar") || tracks.length === 0}
                      className="text-sm font-semibold bg-transparent text-ink border border-border px-4 py-2 rounded-full appearance-none cursor-pointer disabled:opacity-50"
                    >
                      {reproduciendoId === p.id && modoReproduccion === "azar" ? "Cargando…" : "Reproducir al azar"}
                    </button>
                    {/* Licencia Simple no descarga (sql/019_tipo_licencia.sql)
                        — puede reproducir la playlist igual, solo se le
                        esconde este botón. */}
                    {esLicenciaDj(perfil) && (
                      <button
                        type="button"
                        onClick={() => handleDescargarZip(p)}
                        disabled={descargandoId === p.id || tracks.length === 0}
                        className="text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-50"
                      >
                        {descargandoId === p.id
                          ? progresoZip
                            ? `Preparando… ${progresoZip.hechos}/${progresoZip.total}`
                            : "Preparando…"
                          : "Descargar playlist completa"}
                      </button>
                    )}

                    {/* Escuchar sin conexión (cifrado) — a diferencia del
                        botón de arriba, esto es para CUALQUIER licencia. */}
                    <button
                      type="button"
                      onClick={() => void toggleOfflinePlaylist(p)}
                      disabled={guardandoOfflineId === p.id || tracks.length === 0}
                      className={`text-sm font-semibold px-4 py-2 rounded-full appearance-none border cursor-pointer disabled:opacity-50 ${
                        offlinePorPlaylist[p.id]
                          ? "border-accent-lime bg-accent-lime/15 text-ink"
                          : "border-border bg-transparent text-body hover:border-ink"
                      }`}
                    >
                      {guardandoOfflineId === p.id
                        ? "Guardando…"
                        : offlinePorPlaylist[p.id]
                          ? "✓ Guardada sin conexión"
                          : "Guardar sin conexión"}
                    </button>

                    {esDueno && renombrandoId !== p.id && confirmandoBorrarId !== p.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setNombreEditado(p.nombre);
                          setLugarAccion("abajo");
                          setRenombrandoId(p.id);
                        }}
                        className="text-sm font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                      >
                        Renombrar
                      </button>
                    )}

                    {esDueno && renombrandoId === p.id && lugarAccion === "abajo" && (
                      <div className="flex items-center gap-2 w-full">
                        <input
                          type="text"
                          value={nombreEditado}
                          onChange={(e) => setNombreEditado(e.target.value)}
                          autoFocus
                          maxLength={120}
                          disabled={guardandoNombreId === p.id}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleRenombrar(p);
                            if (e.key === "Escape") setRenombrandoId(null);
                          }}
                          className="flex-1 min-w-[160px] px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft disabled:opacity-60"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenombrar(p)}
                          disabled={guardandoNombreId === p.id}
                          className="text-sm font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-50"
                        >
                          {guardandoNombreId === p.id ? "Guardando…" : "Guardar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenombrandoId(null)}
                          disabled={guardandoNombreId === p.id}
                          className="text-sm text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}

                    {esDueno && renombrandoId !== p.id && confirmandoBorrarId !== p.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setLugarAccion("abajo");
                          setConfirmandoBorrarId(p.id);
                        }}
                        className="text-sm font-semibold text-muted hover:text-accent appearance-none bg-transparent border-none cursor-pointer"
                      >
                        Borrar
                      </button>
                    )}

                    {esDueno && confirmandoBorrarId === p.id && lugarAccion === "abajo" && (
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-muted">¿Borrar esta playlist?</span>
                        <button
                          type="button"
                          onClick={() => handleBorrar(p)}
                          disabled={borrandoId === p.id}
                          className="text-sm font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-50"
                        >
                          {borrandoId === p.id ? "Borrando…" : "Confirmar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmandoBorrarId(null)}
                          disabled={borrandoId === p.id}
                          className="text-sm text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      </div>

      <AvisoSuscripcionModal
        mensaje={escucha.avisoSuscripcion}
        onCerrar={() => escucha.setAvisoSuscripcion(null)}
      />
    </div>
  );
}
