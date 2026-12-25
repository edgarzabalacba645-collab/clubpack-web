import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, traerTodasLasFilas } from "../lib/supabase";
import { formatearBpm, formatearDuracion, formatearFecha, mensajeErrorAmigable } from "../lib/format";
import { SELECT_TRACK_RESUMEN, type TrackResumen } from "../lib/tracks";
import { ordenarGenerosAlfabetico, type Genero } from "../lib/types";
import { useAccionesLista } from "../lib/escucha";
import { useAuth, esLicenciaDj, tieneAccesoActivo, MENSAJE_SIN_ACCESO_ACTIVO } from "../lib/auth";
import { ApiError, descargarVariosComoZip, descargarZip, ordenarArchivosComoTracks } from "../lib/api";
import { mostrarAviso } from "../lib/avisos";
import ListaTracks from "../components/ListaTracks";
import AvisoSuscripcionModal from "../components/AvisoSuscripcionModal";
import { CasillaPrivada, LISTA_NUEVA_PRIVADA } from "../lib/listaPrivada";
import {
  CONFIG_INICIAL,
  MINUTOS_POR_GENERO_INICIAL,
  TEMAS_POR_GENERO_INICIAL,
  armarSesion,
  borrarSesionLocal,
  cambiarTema,
  candidatosPrimera,
  duracionTotal,
  formatearDuracionLarga,
  guardarSesionLocal,
  leerSesionLocal,
  listarArtistas,
  normalizarArtista,
  nuevoBloque,
  numeroOrden,
  ordenarPorTempo,
  rangosBpm,
  type BloqueGenero,
  type ConfigSesion,
  type ItemSesion,
  type ModoArtistas,
  type ModoBpm,
  type Popularidad,
} from "../lib/sesion";

/*
 * Armar sesión (pedido de Edgar, 18/12/2026). Solo Admin y licencia DJ
 * (el menú no la muestra en Simple y esta página tiene su propio control
 * por si alguien entra por la dirección). La lógica está en lib/sesion.ts.
 */

const DURACIONES = [30, 60, 90, 120, 180, 240];
const CANCIONES = [10, 15, 20, 30, 40, 50];

const MODOS: { valor: ModoBpm; texto: string }[] = [
  { valor: "subir", texto: "Subiendo" },
  { valor: "bajar", texto: "Bajando" },
  { valor: "estable", texto: "Estable" },
  { valor: "libre", texto: "Libre" },
];

const ARTISTAS: { valor: ModoArtistas; texto: string }[] = [
  { valor: "top", texto: "Top 50 primero" },
  { valor: "todos", texto: "Todos" },
  { valor: "elegir", texto: "Elegir artistas" },
];

const claseCampo = "px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft";
const claseChip = (activo: boolean) =>
  `text-sm font-semibold px-3.5 py-2 rounded-full border appearance-none cursor-pointer ${
    activo ? "bg-accent text-white border-accent" : "bg-transparent text-ink border-border"
  }`;
const claseSegmento = (activo: boolean) =>
  `text-sm font-semibold px-4 py-2 appearance-none border-none cursor-pointer ${
    activo ? "bg-accent text-white" : "bg-transparent text-ink"
  }`;
const claseBotonChico =
  "shrink-0 w-8 h-8 flex items-center justify-center rounded-lg border border-border bg-transparent text-ink appearance-none cursor-pointer disabled:opacity-30";

function sinAcentos(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function textoMinutos(m: number): string {
  if (m < 60) return `${m} min`;
  const h = m / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1).replace(".", ",")} h`;
}

interface ListaPropia {
  id: string;
  nombre: string;
  fecha_creacion: string;
  trackIds: string[];
}

export default function SesionPage() {
  const { perfil, session } = useAuth();
  const puede = esLicenciaDj(perfil);

  const [generos, setGeneros] = useState<Genero[]>([]);
  const [tracks, setTracks] = useState<TrackResumen[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const guardada = useMemo(() => leerSesionLocal(), []);
  const [cfg, setCfg] = useState<ConfigSesion>(guardada?.cfg ?? CONFIG_INICIAL);
  const [items, setItems] = useState<ItemSesion[]>([]);
  const [avisos, setAvisos] = useState<string[]>(guardada?.avisos ?? []);
  const [generoAgregar, setGeneroAgregar] = useState("");
  // Bloque con el buscador de primera canción abierto, y lo que se escribió.
  const [eligiendoPrimera, setEligiendoPrimera] = useState<number | null>(null);
  const [busquedaPrimera, setBusquedaPrimera] = useState("");
  const [busquedaArtista, setBusquedaArtista] = useState("");

  const [nombreLista, setNombreLista] = useState(() => `Sesión ${formatearFecha(new Date().toISOString())}`);
  const [listaPrivada, setListaPrivada] = useState(LISTA_NUEVA_PRIVADA);
  const [guardandoLista, setGuardandoLista] = useState(false);
  const [listaGuardadaId, setListaGuardadaId] = useState<string | null>(null);
  const [progresoZip, setProgresoZip] = useState<{ hechos: number; total: number } | null>(null);
  const [bajandoZip, setBajandoZip] = useState(false);

  // Listas guardadas propias, con sus temas: para marcar los temas que ya
  // están en otra lista y para "No repetir temas de" (pedido de Edgar,
  // 18/12/2026: dos sesiones de la misma noche).
  const [listas, setListas] = useState<ListaPropia[]>([]);

  const cola = useMemo(() => items.map((i) => i.track), [items]);
  const { acciones, escucha, favoritos } = useAccionesLista(cola);

  // Popularidad para "Top 50 primero" y la primera canción automática.
  const popularidad: Popularidad = useMemo(() => {
    const m = new Map<string, number>();
    for (const [id, x] of Object.entries(favoritos.metricas)) {
      m.set(id, x.reproducciones + x.descargas * 2 + x.favoritos * 3);
    }
    return m;
  }, [favoritos.metricas]);

  async function cargarListas() {
    const uid = session?.user.id;
    if (!uid) return;
    try {
      const { data, error: errL } = await supabase
        .from("playlists")
        .select("id, nombre, fecha_creacion, playlist_tracks(track_id)")
        .eq("creado_por", uid)
        .order("fecha_creacion", { ascending: false });
      if (errL) throw errL;
      setListas(
        ((data ?? []) as unknown as { id: string; nombre: string; fecha_creacion: string; playlist_tracks: { track_id: string }[] }[]).map(
          (l) => ({ id: l.id, nombre: l.nombre, fecha_creacion: l.fecha_creacion, trackIds: (l.playlist_tracks ?? []).map((x) => x.track_id) }),
        ),
      );
    } catch {
      // sin listas: no hay marcas ni opción de no repetir, el resto anda igual
    }
  }

  useEffect(() => {
    if (puede) void cargarListas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puede, session?.user.id]);

  // Datos: géneros activos y todo el catálogo activo (liviano).
  useEffect(() => {
    if (!puede) return;
    (async () => {
      setCargando(true);
      setError(null);
      try {
        const { data: gens, error: errG } = await supabase.from("generos").select("*").eq("activo", true).order("orden");
        if (errG) throw errG;
        setGeneros(ordenarGenerosAlfabetico((gens ?? []) as Genero[]));
        const todos = await traerTodasLasFilas<TrackResumen>((desde, hasta) =>
          supabase.from("tracks").select(SELECT_TRACK_RESUMEN).eq("estado", "activo").order("id").range(desde, hasta),
        );
        setTracks(todos);
        // Volver a mostrar la última sesión armada en este equipo.
        if (guardada && guardada.items.length > 0) {
          const porId = new Map(todos.map((t) => [t.id, t]));
          const recuperados: ItemSesion[] = [];
          for (const it of guardada.items) {
            const t = porId.get(it.id);
            if (t)
              recuperados.push({
                track: t,
                bloque: it.bloque,
                genero_id: it.genero_id,
                origen: it.origen,
                objetivoBpm: it.objetivoBpm,
              });
          }
          setItems(recuperados);
        }
      } catch (e) {
        setError(mensajeErrorAmigable(e));
      } finally {
        setCargando(false);
      }
    })();
  }, [puede, guardada]);

  const conteoPorGenero = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tracks) if (t.genero_id) m.set(t.genero_id, (m.get(t.genero_id) ?? 0) + 1);
    return m;
  }, [tracks]);
  const generosConTemas = useMemo(
    () => generos.filter((g) => (conteoPorGenero.get(g.id) ?? 0) > 0),
    [generos, conteoPorGenero],
  );
  const rangos = useMemo(() => rangosBpm(tracks), [tracks]);
  const artistas = useMemo(() => listarArtistas(tracks), [tracks]);
  const porId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const nombreGenero = (id: string) => generos.find((g) => g.id === id)?.nombre ?? "Género";

  // Temas a dejar afuera (listas elegidas en "No repetir temas de").
  const excluidos = useMemo(() => {
    const elegidas = new Set(cfg.excluirListas);
    const ids = new Set<string>();
    for (const l of listas) if (elegidas.has(l.id)) for (const t of l.trackIds) ids.add(t);
    return ids;
  }, [listas, cfg.excluirListas]);

  // En qué otras listas está cada tema (sin contar la que se guardó desde
  // esta misma sesión).
  const listasPorTema = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const l of listas) {
      if (l.id === listaGuardadaId) continue;
      for (const t of l.trackIds) m.set(t, [...(m.get(t) ?? []), l.nombre]);
    }
    return m;
  }, [listas, listaGuardadaId]);
  const repetidos = items.filter((i) => listasPorTema.has(i.track.id)).length;

  function actualizar(cambios: Partial<ConfigSesion>) {
    setCfg((c) => ({ ...c, ...cambios }));
  }

  function actualizarBloque(i: number, cambios: Partial<BloqueGenero>) {
    setCfg((c) => ({ ...c, bloques: c.bloques.map((b, k) => (k === i ? { ...b, ...cambios } : b)) }));
  }

  function agregarGenero(id: string) {
    if (!id) return;
    const ultimo = cfg.bloques[cfg.bloques.length - 1];
    actualizar({
      bloques: [
        ...cfg.bloques,
        nuevoBloque(id, ultimo?.minutos ?? MINUTOS_POR_GENERO_INICIAL, ultimo?.cantidad ?? TEMAS_POR_GENERO_INICIAL),
      ],
    });
    setGeneroAgregar("");
  }

  function moverBloque(i: number, delta: number) {
    const b = [...cfg.bloques];
    const j = i + delta;
    if (j < 0 || j >= b.length) return;
    [b[i], b[j]] = [b[j], b[i]];
    actualizar({ bloques: b });
    setEligiendoPrimera(null);
  }

  function sacarBloque(i: number) {
    actualizar({ bloques: cfg.bloques.filter((_, k) => k !== i) });
    setEligiendoPrimera(null);
  }

  function ordenarTempo() {
    actualizar({ bloques: ordenarPorTempo(cfg, tracks) });
    setEligiendoPrimera(null);
    mostrarAviso(cfg.modoBpm === "bajar" ? "Géneros de más rápido a más lento." : "Géneros de más lento a más rápido.");
  }

  const errorBpm =
    cfg.modoBpm === "subir" && cfg.bpmHasta <= cfg.bpmDesde
      ? "Subiendo: el BPM final tiene que ser más alto que el inicial."
      : cfg.modoBpm === "bajar" && cfg.bpmHasta >= cfg.bpmDesde
        ? "Bajando: el BPM final tiene que ser más bajo que el inicial."
        : null;
  const errorTotal =
    cfg.modoTotal === "minutos" ? (cfg.minutos < 5 ? "Poné al menos 5 minutos." : null) : cfg.canciones < 1 ? "Poné al menos 1 canción." : null;
  const puedeArmar = !cargando && cfg.bloques.length > 0 && !errorBpm && !errorTotal;

  function armar() {
    if (!puedeArmar) return;
    const r = armarSesion(tracks, cfg, nombreGenero, popularidad, excluidos);
    setItems(r.items);
    setAvisos(r.avisos);
    setListaGuardadaId(null);
    guardarSesionLocal(cfg, r.items, r.avisos);
    if (r.items.length > 0) {
      setTimeout(() => document.getElementById("resultado-sesion")?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  }

  function cambiar(indice: number) {
    const nuevos = cambiarTema(items, indice, tracks, cfg, popularidad, excluidos);
    if (!nuevos) {
      mostrarAviso("No hay otro tema de ese género que no esté ya en la sesión.");
      return;
    }
    setItems(nuevos);
    setListaGuardadaId(null);
    guardarSesionLocal(cfg, nuevos, avisos);
  }

  // "Nueva sesión" (pedido de Edgar, 18/12/2026): vuelve todo a cero —
  // largo, géneros, BPM, artistas y la sesión armada — y olvida la que
  // quedaba recordada en este equipo. Pide confirmación solo si hay algo
  // que se perdería.
  const hayAlgo = items.length > 0 || cfg.bloques.length > 0;
  function nuevaSesion() {
    if (hayAlgo && !window.confirm("¿Empezar una sesión nueva? Se borra la que armaste.")) return;
    setCfg(CONFIG_INICIAL);
    setItems([]);
    setAvisos([]);
    setGeneroAgregar("");
    setEligiendoPrimera(null);
    setBusquedaPrimera("");
    setBusquedaArtista("");
    setListaGuardadaId(null);
    setNombreLista(`Sesión ${formatearFecha(new Date().toISOString())}`);
    borrarSesionLocal();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function guardarComoLista() {
    const nombre = nombreLista.trim();
    if (!nombre || items.length === 0) return;
    if (!tieneAccesoActivo(perfil)) {
      mostrarAviso(MENSAJE_SIN_ACCESO_ACTIVO, 5000);
      return;
    }
    setGuardandoLista(true);
    try {
      const { data: lista, error: errL } = await supabase
        .from("playlists")
        .insert({ nombre, creado_por: session?.user.id, es_publica: !listaPrivada })
        .select()
        .single();
      if (errL || !lista) throw errL ?? new Error("No se pudo crear la lista.");
      const filas = items.map((it, i) => ({ playlist_id: lista.id as string, track_id: it.track.id, orden: i }));
      const { error: errT } = await supabase.from("playlist_tracks").insert(filas);
      if (errT) throw errT;
      setListaGuardadaId(lista.id as string);
      mostrarAviso(`Lista "${nombre}" guardada.`);
      void cargarListas();
    } catch (e) {
      mostrarAviso(mensajeErrorAmigable(e), 6000);
    } finally {
      setGuardandoLista(false);
    }
  }

  async function bajarZip() {
    if (items.length === 0) return;
    setBajandoZip(true);
    setProgresoZip(null);
    try {
      const pista = items.map((i) => i.track);
      const { archivos } = await descargarZip(pista.map((t) => t.id));
      const ordenados = ordenarArchivosComoTracks(archivos, pista);
      const base = (nombreLista.trim() || "sesion").replace(/[\\/:*?"<>|]+/g, "-");
      const { fallidos } = await descargarVariosComoZip(
        ordenados,
        `${base}.zip`,
        (hechos, total) => setProgresoZip({ hechos, total }),
        { numerar: true },
      );
      if (fallidos.length > 0) {
        mostrarAviso(`Se bajó el .zip, pero faltan ${fallidos.length} tema(s): ${fallidos.join(", ")}`, 8000);
      }
    } catch (e) {
      mostrarAviso(e instanceof ApiError ? e.message : mensajeErrorAmigable(e), 6000);
    } finally {
      setBajandoZip(false);
      setProgresoZip(null);
    }
  }

  // Bloques del resultado, para mostrarlos con su título de género.
  const bloquesResultado = useMemo(() => {
    const grupos: { bloque: number; genero_id: string; items: { it: ItemSesion; indice: number }[] }[] = [];
    items.forEach((it, indice) => {
      const ultimo = grupos[grupos.length - 1];
      // Bloques seguidos del mismo género se muestran juntos.
      if (ultimo && ultimo.genero_id === it.genero_id) ultimo.items.push({ it, indice });
      else grupos.push({ bloque: it.bloque, genero_id: it.genero_id, items: [{ it, indice }] });
    });
    return grupos;
  }, [items]);

  // Resultados del buscador de primera canción.
  const opcionesPrimera = useMemo(() => {
    if (eligiendoPrimera == null) return [];
    const b = cfg.bloques[eligiendoPrimera];
    if (!b) return [];
    const palabras = sinAcentos(busquedaPrimera).split(/\s+/).filter(Boolean);
    return candidatosPrimera(tracks, cfg, b)
      .filter((t) => {
        const texto = sinAcentos(`${t.titulo} ${t.artista_original ?? ""} ${t.remixer ?? ""}`);
        return palabras.every((p) => texto.includes(p));
      })
      .sort((x, y) => (popularidad.get(y.id) ?? 0) - (popularidad.get(x.id) ?? 0) || x.titulo.localeCompare(y.titulo, "es"))
      .slice(0, 12);
  }, [eligiendoPrimera, busquedaPrimera, cfg, tracks, popularidad]);

  const opcionesArtista = useMemo(() => {
    const q = sinAcentos(busquedaArtista.trim());
    if (!q) return [];
    const elegidos = new Set(cfg.artistasElegidos.map(normalizarArtista));
    return artistas.filter((a) => sinAcentos(a).includes(q) && !elegidos.has(normalizarArtista(a))).slice(0, 10);
  }, [busquedaArtista, artistas, cfg.artistasElegidos]);

  const sumaGeneros =
    cfg.unidadBloque === "minutos"
      ? cfg.bloques.reduce((s, b) => s + b.minutos, 0)
      : cfg.bloques.reduce((s, b) => s + b.cantidad, 0);

  const total = duracionTotal(items);
  const bpmInicio = items[0]?.track.bpm ?? null;
  const bpmFin = items[items.length - 1]?.track.bpm ?? null;

  if (!puede) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="font-display font-extrabold text-3xl tracking-[-0.5px] m-0">Armar sesión</h1>
        <p className="text-sm text-muted m-0">El armado de sesiones es solo para licencia DJ.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="font-display font-extrabold text-3xl tracking-[-0.5px] m-0">Armar sesión</h1>
          <p className="text-muted text-sm mt-1 m-0">
            Elegí el largo, los géneros en el orden en que van y cómo va el BPM.
          </p>
        </div>
        {hayAlgo && (
          <button
            type="button"
            onClick={nuevaSesion}
            className="shrink-0 text-sm font-semibold border border-border bg-transparent text-ink px-4 py-2 rounded-full appearance-none cursor-pointer"
          >
            Nueva sesión
          </button>
        )}
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {cargando && <p className="text-sm text-muted m-0">Cargando catálogo…</p>}

      {/* 1. Largo */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">1. ¿Cuánto dura la sesión?</h2>
        <div className="self-start flex rounded-full border border-border overflow-hidden">
          <button type="button" className={claseSegmento(cfg.modoTotal === "minutos")} onClick={() => actualizar({ modoTotal: "minutos" })}>
            Minutos
          </button>
          <button type="button" className={claseSegmento(cfg.modoTotal === "canciones")} onClick={() => actualizar({ modoTotal: "canciones" })}>
            Canciones
          </button>
        </div>
        {cfg.modoTotal === "minutos" ? (
          <div className="flex flex-wrap gap-2 items-center">
            {DURACIONES.map((m) => (
              <button key={m} type="button" className={claseChip(cfg.minutos === m)} onClick={() => actualizar({ minutos: m })}>
                {textoMinutos(m)}
              </button>
            ))}
            <label className="flex items-center gap-1.5 text-sm text-muted">
              Otro:
              <input
                type="number"
                inputMode="numeric"
                min={5}
                max={600}
                value={cfg.minutos}
                onChange={(e) => actualizar({ minutos: Math.min(600, Math.max(0, Number(e.target.value) || 0)) })}
                className={`${claseCampo} w-20`}
              />
              min
            </label>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 items-center">
            {CANCIONES.map((n) => (
              <button key={n} type="button" className={claseChip(cfg.canciones === n)} onClick={() => actualizar({ canciones: n })}>
                {n}
              </button>
            ))}
            <label className="flex items-center gap-1.5 text-sm text-muted">
              Otro:
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={300}
                value={cfg.canciones}
                onChange={(e) => actualizar({ canciones: Math.min(300, Math.max(0, Number(e.target.value) || 0)) })}
                className={`${claseCampo} w-20`}
              />
              canciones
            </label>
          </div>
        )}
        {errorTotal && <p className="text-xs text-accent m-0">{errorTotal}</p>}
      </section>

      {/* 2. Géneros en orden */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">2. Géneros, en el orden en que van</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Cada género por:</span>
          <div className="flex rounded-full border border-border overflow-hidden">
            <button type="button" className={claseSegmento(cfg.unidadBloque === "temas")} onClick={() => actualizar({ unidadBloque: "temas" })}>
              Temas
            </button>
            <button type="button" className={claseSegmento(cfg.unidadBloque === "minutos")} onClick={() => actualizar({ unidadBloque: "minutos" })}>
              Minutos
            </button>
          </div>
        </div>

        {cfg.bloques.length > 0 && (
          <ol className="list-none m-0 p-0 flex flex-col gap-2.5">
            {cfg.bloques.map((b, i) => {
              const rango = rangos.get(b.genero_id);
              const primera = b.primeraId ? porId.get(b.primeraId) : null;
              const porMinutos = cfg.unidadBloque === "minutos";
              const valor = porMinutos ? b.minutos : b.cantidad;
              return (
                <li key={`${b.genero_id}-${i}`} className="bg-cream-soft rounded-xl p-3 flex flex-col gap-2.5 border-l-4 border-accent/60">
                  <div className="flex items-center gap-2">
                    <span className="w-5 text-center font-bold text-muted text-sm">{i + 1}</span>
                    <select
                      value={b.genero_id}
                      onChange={(e) => actualizarBloque(i, { genero_id: e.target.value, primeraId: null, bpmMin: null, bpmMax: null })}
                      aria-label={`Género del bloque ${i + 1}`}
                      className={`${claseCampo} flex-1 min-w-0 font-semibold bg-card`}
                    >
                      {generosConTemas.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.nombre}
                        </option>
                      ))}
                    </select>
                    <button type="button" className={claseBotonChico} aria-label="Subir en el orden" onClick={() => moverBloque(i, -1)} disabled={i === 0}>
                      ↑
                    </button>
                    <button
                      type="button"
                      className={claseBotonChico}
                      aria-label="Bajar en el orden"
                      onClick={() => moverBloque(i, 1)}
                      disabled={i === cfg.bloques.length - 1}
                    >
                      ↓
                    </button>
                    <button type="button" className={claseBotonChico} aria-label={`Sacar ${nombreGenero(b.genero_id)}`} onClick={() => sacarBloque(i)}>
                      ✕
                    </button>
                  </div>

                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={porMinutos ? 5 : 1}
                      max={porMinutos ? 90 : 20}
                      step={porMinutos ? 5 : 1}
                      value={valor}
                      onChange={(e) => actualizarBloque(i, porMinutos ? { minutos: Number(e.target.value) } : { cantidad: Number(e.target.value) })}
                      aria-label={porMinutos ? "Minutos de este género" : "Temas de este género"}
                      className="flex-1 accent-[var(--color-accent)]"
                    />
                    <span className="w-16 text-right text-sm font-semibold">{porMinutos ? `${valor} min` : `${valor} ${valor === 1 ? "tema" : "temas"}`}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    <span>BPM</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={b.bpmMin ?? ""}
                      placeholder={rango ? String(rango.min) : "mín"}
                      onChange={(e) => actualizarBloque(i, { bpmMin: e.target.value === "" ? null : Number(e.target.value) })}
                      aria-label="BPM mínimo de este género"
                      className={`${claseCampo} w-[4.5rem] py-1 bg-card`}
                    />
                    <span>a</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={b.bpmMax ?? ""}
                      placeholder={rango ? String(rango.max) : "máx"}
                      onChange={(e) => actualizarBloque(i, { bpmMax: e.target.value === "" ? null : Number(e.target.value) })}
                      aria-label="BPM máximo de este género"
                      className={`${claseCampo} w-[4.5rem] py-1 bg-card`}
                    />
                    {rango && <span>(el género va de {rango.min} a {rango.max})</span>}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="text-muted text-xs">Primera canción:</span>
                    <button
                      type="button"
                      className={`${claseChip(!b.primeraId && eligiendoPrimera !== i)} !px-3 !py-1 !text-xs`}
                      onClick={() => {
                        actualizarBloque(i, { primeraId: null });
                        setEligiendoPrimera(null);
                      }}
                    >
                      Automática
                    </button>
                    <button
                      type="button"
                      className={`${claseChip(!!b.primeraId || eligiendoPrimera === i)} !px-3 !py-1 !text-xs`}
                      onClick={() => {
                        setEligiendoPrimera(eligiendoPrimera === i ? null : i);
                        setBusquedaPrimera("");
                      }}
                    >
                      Elegir
                    </button>
                    {!b.primeraId && eligiendoPrimera !== i && (
                      <span className="text-xs text-muted">de las 5 que mejor encajan, la más escuchada</span>
                    )}
                  </div>
                  {primera && (
                    <div className="text-xs bg-card rounded-lg px-2.5 py-1.5 border border-border-soft truncate">
                      <span className="font-semibold">{primera.titulo}</span>
                      <span className="text-muted">
                        {" "}
                        · {primera.artista_original ?? ""} · {formatearBpm(primera.bpm)} bpm
                      </span>
                    </div>
                  )}
                  {eligiendoPrimera === i && (
                    <div className="flex flex-col gap-1.5">
                      <input
                        type="search"
                        value={busquedaPrimera}
                        onChange={(e) => setBusquedaPrimera(e.target.value)}
                        placeholder="Buscar tema o artista…"
                        className={`${claseCampo} bg-card`}
                        autoFocus
                      />
                      <div className="flex flex-col max-h-64 overflow-y-auto rounded-lg border border-border-soft bg-card">
                        {opcionesPrimera.length === 0 && <span className="text-xs text-muted p-2.5">No hay temas con eso.</span>}
                        {opcionesPrimera.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              actualizarBloque(i, { primeraId: t.id });
                              setEligiendoPrimera(null);
                            }}
                            className="text-left px-2.5 py-2 border-b border-border-soft last:border-b-0 bg-transparent appearance-none border-x-0 border-t-0 cursor-pointer text-ink"
                          >
                            <span className="block text-sm font-semibold truncate">{t.titulo}</span>
                            <span className="block text-xs text-muted truncate">
                              {[t.artista_original, t.remixer ? `Remix ${t.remixer}` : null].filter(Boolean).join(" · ")} ·{" "}
                              {formatearBpm(t.bpm)} bpm · {formatearDuracion(t.duracion_seg)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <div className="flex flex-wrap gap-2 items-center">
          <select value={generoAgregar} onChange={(e) => agregarGenero(e.target.value)} className={claseCampo} aria-label="Añadir género">
            <option value="">+ Añadir género…</option>
            {generosConTemas.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nombre} ({conteoPorGenero.get(g.id)})
              </option>
            ))}
          </select>
          {cfg.bloques.length > 1 && (
            <button
              type="button"
              onClick={ordenarTempo}
              className="text-sm font-semibold border border-border bg-transparent text-ink px-4 py-2 rounded-full appearance-none cursor-pointer"
            >
              Ordenar por tempo
            </button>
          )}
        </div>
        {cfg.bloques.length > 0 && (
          <p className="text-xs text-muted m-0">
            Géneros: {cfg.unidadBloque === "minutos" ? `${sumaGeneros} min` : `${sumaGeneros} temas`}
            {cfg.modoTotal === "minutos" ? ` · sesión de ${cfg.minutos} min` : ` · sesión de ${cfg.canciones} canciones`}
          </p>
        )}
      </section>

      {/* 3. BPM */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">3. BPM a lo largo de la sesión</h2>
        <div className="flex flex-wrap gap-2">
          {MODOS.map((m) => (
            <button
              key={m.valor}
              type="button"
              className={claseChip(cfg.modoBpm === m.valor)}
              onClick={() => {
                // Al pasar de subir a bajar (o al revés) se dan vuelta los
                // valores, así no queda un rango al revés.
                const invertir =
                  (m.valor === "subir" && cfg.bpmHasta < cfg.bpmDesde) || (m.valor === "bajar" && cfg.bpmHasta > cfg.bpmDesde);
                actualizar(invertir ? { modoBpm: m.valor, bpmDesde: cfg.bpmHasta, bpmHasta: cfg.bpmDesde } : { modoBpm: m.valor });
              }}
            >
              {m.texto}
            </button>
          ))}
        </div>
        {(cfg.modoBpm === "subir" || cfg.modoBpm === "bajar") && (
          <div className="flex flex-wrap gap-3 items-center text-sm">
            <label className="flex items-center gap-1.5">
              Arranca en
              <input
                type="number"
                inputMode="numeric"
                value={cfg.bpmDesde}
                onChange={(e) => actualizar({ bpmDesde: Number(e.target.value) || 0 })}
                className={`${claseCampo} w-20`}
              />
            </label>
            <label className="flex items-center gap-1.5">
              y termina en
              <input
                type="number"
                inputMode="numeric"
                value={cfg.bpmHasta}
                onChange={(e) => actualizar({ bpmHasta: Number(e.target.value) || 0 })}
                className={`${claseCampo} w-20`}
              />
              BPM
            </label>
          </div>
        )}
        {cfg.modoBpm === "estable" && (
          <label className="flex items-center gap-1.5 text-sm">
            Alrededor de
            <input
              type="number"
              inputMode="numeric"
              value={cfg.bpmDesde}
              onChange={(e) => actualizar({ bpmDesde: Number(e.target.value) || 0 })}
              className={`${claseCampo} w-20`}
            />
            BPM
          </label>
        )}
        {cfg.modoBpm === "libre" && <p className="text-xs text-muted m-0">Temas al azar de cada género, sin mirar el BPM.</p>}
        {errorBpm && <p className="text-xs text-accent m-0">{errorBpm}</p>}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cfg.tonalidad} onChange={(e) => actualizar({ tonalidad: e.target.checked })} />
          Preferir tonalidades compatibles (rueda Camelot)
        </label>
      </section>

      {/* 4. Artistas */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">4. Artistas</h2>
        <div className="flex flex-wrap gap-2">
          {ARTISTAS.map((a) => (
            <button key={a.valor} type="button" className={claseChip(cfg.artistas === a.valor)} onClick={() => actualizar({ artistas: a.valor })}>
              {a.texto}
            </button>
          ))}
        </div>
        {cfg.artistas === "top" && (
          <p className="text-xs text-muted m-0">Prioriza los 50 temas más escuchados, bajados y favoritos de cada género.</p>
        )}
        {cfg.artistas === "elegir" && (
          <div className="flex flex-col gap-2">
            {cfg.artistasElegidos.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {cfg.artistasElegidos.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => actualizar({ artistasElegidos: cfg.artistasElegidos.filter((x) => x !== a) })}
                    aria-label={`Sacar ${a}`}
                    className="text-xs font-semibold px-2.5 py-1 rounded-full bg-accent/12 text-accent border-none appearance-none cursor-pointer"
                  >
                    {a} ✕
                  </button>
                ))}
              </div>
            )}
            <input
              type="search"
              value={busquedaArtista}
              onChange={(e) => setBusquedaArtista(e.target.value)}
              placeholder="Buscar artista o remixer…"
              className={claseCampo}
            />
            {opcionesArtista.length > 0 && (
              <div className="flex flex-col rounded-lg border border-border-soft">
                {opcionesArtista.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => {
                      actualizar({ artistasElegidos: [...cfg.artistasElegidos, a] });
                      setBusquedaArtista("");
                    }}
                    className="text-left text-sm px-2.5 py-2 border-b border-border-soft last:border-b-0 bg-transparent appearance-none border-x-0 border-t-0 cursor-pointer text-ink"
                  >
                    {a}
                  </button>
                ))}
              </div>
            )}
            {cfg.artistasElegidos.length === 0 && <p className="text-xs text-muted m-0">Solo entran temas de los artistas que elijas.</p>}
          </div>
        )}
      </section>

      {/* 5. Si no alcanza */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-2.5">
        <h2 className="font-display font-bold text-base m-0">5. Si los géneros no alcanzan para el total</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="alTerminar" checked={cfg.alTerminar === "repetir"} onChange={() => actualizar({ alTerminar: "repetir" })} />
          Volver a empezar desde el primer género
        </label>
        <label className="flex items-center gap-2 text-sm flex-wrap">
          <input
            type="radio"
            name="alTerminar"
            checked={cfg.alTerminar === "genero"}
            onChange={() =>
              actualizar({ alTerminar: "genero", generoSeguir: cfg.generoSeguir ?? cfg.bloques[cfg.bloques.length - 1]?.genero_id ?? null })
            }
          />
          Seguir con
          <select
            value={cfg.generoSeguir ?? ""}
            onChange={(e) => actualizar({ alTerminar: "genero", generoSeguir: e.target.value || null })}
            className={claseCampo}
          >
            <option value="">elegí un género…</option>
            {generosConTemas.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cfg.sinLargos} onChange={(e) => actualizar({ sinLargos: e.target.checked })} />
          Dejar afuera megamixes y sets (más de 15 min)
        </label>
      </section>

      {/* 6. No repetir */}
      {listas.length > 0 && (
        <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-2.5">
          <h2 className="font-display font-bold text-base m-0">6. No repetir temas de</h2>
          <p className="text-xs text-muted m-0">
            Elegí tus listas de esa noche (por ejemplo, otra sesión) y sus temas quedan afuera.
          </p>
          <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto">
            {listas.map((l) => {
              const activa = cfg.excluirListas.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  className={`${claseChip(activa)} !py-1.5 !text-xs`}
                  onClick={() =>
                    actualizar({
                      excluirListas: activa ? cfg.excluirListas.filter((x) => x !== l.id) : [...cfg.excluirListas, l.id],
                    })
                  }
                >
                  {activa ? "✓ " : ""}
                  {l.nombre} ({l.trackIds.length})
                </button>
              );
            })}
          </div>
          {excluidos.size > 0 && <p className="text-xs text-muted m-0">Quedan afuera {excluidos.size} temas.</p>}
        </section>
      )}

      <button
        type="button"
        onClick={armar}
        disabled={!puedeArmar}
        className="self-start text-base font-semibold bg-accent text-white px-6 py-3 rounded-full appearance-none border-none cursor-pointer disabled:opacity-50"
      >
        {items.length > 0 ? "Armar de nuevo" : "Armar sesión"}
      </button>
      {cfg.bloques.length === 0 && !cargando && <p className="text-xs text-muted m-0 -mt-3">Añadí al menos un género para armar la sesión.</p>}

      {/* Resultado */}
      {items.length > 0 && (
        <section id="resultado-sesion" className="flex flex-col gap-3 scroll-mt-20">
          <div className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
            <div>
              <h2 className="font-display font-bold text-lg m-0">Tu sesión</h2>
              <p className="text-sm text-muted m-0 mt-0.5">
                {items.length} temas · {formatearDuracionLarga(total)}
                {bpmInicio != null && bpmFin != null && ` · ${formatearBpm(bpmInicio)} → ${formatearBpm(bpmFin)} BPM`}
              </p>
            </div>
            {repetidos > 0 && (
              <p className="text-xs text-accent m-0">
                {repetidos === 1 ? "1 tema ya está" : `${repetidos} temas ya están`} en otras listas tuyas: tienen una marca, tocala
                para ver en cuál, o cambialo con ↻.
              </p>
            )}
            {avisos.map((a) => (
              <p key={a} className="text-xs text-accent m-0">
                {a}
              </p>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => acciones.onReproducir(items[0].track, null)}
                className="text-sm font-semibold bg-accent text-white px-4 py-2 rounded-full appearance-none border-none cursor-pointer"
              >
                ▶ Escuchar la sesión
              </button>
              <button
                type="button"
                onClick={armar}
                className="text-sm font-semibold border border-border bg-transparent text-ink px-4 py-2 rounded-full appearance-none cursor-pointer"
              >
                ↻ Armar de nuevo
              </button>
              <button
                type="button"
                onClick={nuevaSesion}
                className="text-sm font-semibold border border-border bg-transparent text-ink px-4 py-2 rounded-full appearance-none cursor-pointer"
              >
                Nueva sesión
              </button>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <input
                type="text"
                value={nombreLista}
                onChange={(e) => setNombreLista(e.target.value)}
                aria-label="Nombre de la sesión"
                className={`${claseCampo} flex-1 min-w-[180px]`}
              />
              <button
                type="button"
                onClick={() => void guardarComoLista()}
                disabled={guardandoLista || !nombreLista.trim() || !!listaGuardadaId}
                className="text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-50"
              >
                {guardandoLista ? "Guardando…" : listaGuardadaId ? "Guardada" : "Guardar como lista"}
              </button>
              {!listaGuardadaId && (
                <CasillaPrivada privada={listaPrivada} onChange={setListaPrivada} id="sesion-lista-privada" />
              )}
              <button
                type="button"
                onClick={() => void bajarZip()}
                disabled={bajandoZip}
                className="text-sm font-semibold border border-border bg-transparent text-ink px-4 py-2 rounded-full appearance-none cursor-pointer disabled:opacity-50"
              >
                {bajandoZip
                  ? progresoZip
                    ? `Preparando… ${progresoZip.hechos}/${progresoZip.total}`
                    : "Preparando…"
                  : "Bajar .zip (01, 02, 03…)"}
              </button>
            </div>
            {listaGuardadaId && (
              <p className="text-xs text-muted m-0">
                Quedó en{" "}
                <Link to={`/playlists?lista=${listaGuardadaId}`} className="text-accent font-semibold">
                  Listas
                </Link>
                .
              </p>
            )}
          </div>

          {bloquesResultado.map((g) => (
            <ListaTracks
              key={`${g.bloque}-${g.items[0].it.track.id}`}
              titulo={`${nombreGenero(g.genero_id)} · ${g.items.length} ${g.items.length === 1 ? "tema" : "temas"} · ${formatearDuracionLarga(
                g.items.reduce((s, x) => s + (x.it.track.duracion_seg ?? 0), 0),
              )}`}
              tracks={g.items.map((x) => x.it.track)}
              acciones={acciones}
              puedeDescargar={puede}
              extra={(_t, i) => {
                const { indice, it } = g.items[i];
                return (
                  <span className="flex items-center gap-1.5">
                    {listasPorTema.has(it.track.id) && (
                      <button
                        type="button"
                        onClick={() => mostrarAviso(`Ya está en: ${listasPorTema.get(it.track.id)!.join(", ")}`, 5000)}
                        title={`Ya está en: ${listasPorTema.get(it.track.id)!.join(", ")}`}
                        className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-accent/15 text-accent border-none appearance-none cursor-pointer max-w-[110px] truncate"
                      >
                        <span className="sm:hidden">En otra lista</span>
                        <span className="hidden sm:inline">En {listasPorTema.get(it.track.id)![0]}</span>
                      </button>
                    )}
                    <span className="sm:hidden text-muted">{formatearBpm(it.track.bpm)}</span>
                    <span className="font-bold text-muted w-7 text-right">{numeroOrden(indice, items.length)}</span>
                    <button
                      type="button"
                      onClick={() => cambiar(indice)}
                      aria-label={`Cambiar ${it.track.titulo} por otro tema`}
                      title="Cambiar por otro tema"
                      className={claseBotonChico}
                    >
                      ↻
                    </button>
                  </span>
                );
              }}
            />
          ))}
        </section>
      )}

      <AvisoSuscripcionModal mensaje={escucha.avisoSuscripcion} onCerrar={() => escucha.setAvisoSuscripcion(null)} />
    </div>
  );
}
