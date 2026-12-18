import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, traerTodasLasFilas } from "../lib/supabase";
import { formatearBpm, formatearFecha, mensajeErrorAmigable } from "../lib/format";
import { SELECT_TRACK_RESUMEN, type TrackResumen } from "../lib/tracks";
import { ordenarGenerosAlfabetico, type Genero } from "../lib/types";
import { useAccionesLista } from "../lib/escucha";
import { useAuth, esLicenciaDj, tieneAccesoActivo, MENSAJE_SIN_ACCESO_ACTIVO } from "../lib/auth";
import { ApiError, descargarVariosComoZip, descargarZip, ordenarArchivosComoTracks } from "../lib/api";
import { mostrarAviso } from "../lib/avisos";
import ListaTracks from "../components/ListaTracks";
import AvisoSuscripcionModal from "../components/AvisoSuscripcionModal";
import {
  CONFIG_INICIAL,
  armarSesion,
  cambiarTema,
  duracionTotal,
  formatearDuracionLarga,
  guardarSesionLocal,
  leerSesionLocal,
  numeroOrden,
  type ConfigSesion,
  type ItemSesion,
  type ModoBpm,
} from "../lib/sesion";

/*
 * Armar sesión (pedido de Edgar, 18/12/2026). Solo Admin y licencia DJ
 * (el menú no la muestra en Simple y esta página tiene su propio control
 * por si alguien entra por la dirección). La lógica está en lib/sesion.ts.
 */

const DURACIONES = [30, 60, 90, 120, 180];
const CANTIDADES = [3, 4, 5];

const MODOS: { valor: ModoBpm; texto: string }[] = [
  { valor: "subir", texto: "Subiendo" },
  { valor: "bajar", texto: "Bajando" },
  { valor: "estable", texto: "Estable" },
  { valor: "libre", texto: "Libre" },
];

const claseCampo = "px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft";
const claseChip = (activo: boolean) =>
  `text-sm font-semibold px-3.5 py-2 rounded-full border appearance-none cursor-pointer ${
    activo ? "bg-accent text-white border-accent" : "bg-transparent text-ink border-border"
  }`;
const claseBotonChico =
  "shrink-0 w-8 h-8 flex items-center justify-center rounded-lg border border-border bg-transparent text-ink appearance-none cursor-pointer disabled:opacity-30";

export default function SesionPage() {
  const { perfil, session } = useAuth();
  const puede = esLicenciaDj(perfil);

  const [generos, setGeneros] = useState<Genero[]>([]);
  const [tracks, setTracks] = useState<TrackResumen[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const guardada = useMemo(() => leerSesionLocal(), []);
  const [cfg, setCfg] = useState<ConfigSesion>(guardada?.cfg ?? CONFIG_INICIAL);
  const [porGenero, setPorGenero] = useState(guardada?.cfg.bloques[0]?.cantidad ?? 4);
  const [items, setItems] = useState<ItemSesion[]>([]);
  const [avisos, setAvisos] = useState<string[]>(guardada?.avisos ?? []);
  const [generoAgregar, setGeneroAgregar] = useState("");

  const [nombreLista, setNombreLista] = useState(() => `Sesión ${formatearFecha(new Date().toISOString())}`);
  const [guardandoLista, setGuardandoLista] = useState(false);
  const [listaGuardadaId, setListaGuardadaId] = useState<string | null>(null);
  const [progresoZip, setProgresoZip] = useState<{ hechos: number; total: number } | null>(null);
  const [bajandoZip, setBajandoZip] = useState(false);

  const cola = useMemo(() => items.map((i) => i.track), [items]);
  const { acciones, escucha } = useAccionesLista(cola);

  // Datos: géneros activos y todo el catálogo activo (liviano).
  useEffect(() => {
    if (!puede) return;
    (async () => {
      setCargando(true);
      setError(null);
      try {
        const { data: gens, error: errG } = await supabase
          .from("generos")
          .select("*")
          .eq("activo", true)
          .order("orden");
        if (errG) throw errG;
        setGeneros(ordenarGenerosAlfabetico((gens ?? []) as Genero[]));
        const todos = await traerTodasLasFilas<TrackResumen>((desde, hasta) =>
          supabase
            .from("tracks")
            .select(SELECT_TRACK_RESUMEN)
            .eq("estado", "activo")
            .order("id")
            .range(desde, hasta),
        );
        setTracks(todos);
        // Volver a mostrar la última sesión armada en este equipo.
        if (guardada && guardada.items.length > 0) {
          const porId = new Map(todos.map((t) => [t.id, t]));
          const recuperados: ItemSesion[] = [];
          for (const it of guardada.items) {
            const t = porId.get(it.id);
            if (t) recuperados.push({ track: t, bloque: it.bloque, genero_id: it.genero_id, objetivoBpm: it.objetivoBpm });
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
  const nombreGenero = (id: string) => generos.find((g) => g.id === id)?.nombre ?? "Género";

  function actualizar(cambios: Partial<ConfigSesion>) {
    setCfg((c) => ({ ...c, ...cambios }));
  }

  function agregarGenero(id: string) {
    if (!id) return;
    actualizar({ bloques: [...cfg.bloques, { genero_id: id, cantidad: porGenero }] });
    setGeneroAgregar("");
  }

  function moverBloque(i: number, delta: number) {
    const b = [...cfg.bloques];
    const j = i + delta;
    if (j < 0 || j >= b.length) return;
    [b[i], b[j]] = [b[j], b[i]];
    actualizar({ bloques: b });
  }

  function cambiarCantidad(i: number, cantidad: number) {
    const b = cfg.bloques.map((x, k) => (k === i ? { ...x, cantidad: Math.max(1, Math.min(30, cantidad)) } : x));
    actualizar({ bloques: b });
  }

  function cantidadParaTodos(n: number) {
    const v = Math.max(1, Math.min(30, n || 1));
    setPorGenero(v);
    actualizar({ bloques: cfg.bloques.map((b) => ({ ...b, cantidad: v })) });
  }

  const errorBpm =
    cfg.modoBpm === "subir" && cfg.bpmHasta <= cfg.bpmDesde
      ? "Subiendo: el BPM final tiene que ser más alto que el inicial."
      : cfg.modoBpm === "bajar" && cfg.bpmHasta >= cfg.bpmDesde
        ? "Bajando: el BPM final tiene que ser más bajo que el inicial."
        : null;

  function armar() {
    if (cfg.bloques.length === 0 || errorBpm || cfg.minutos < 5) return;
    const r = armarSesion(tracks, cfg, nombreGenero);
    setItems(r.items);
    setAvisos(r.avisos);
    setListaGuardadaId(null);
    guardarSesionLocal(cfg, r.items, r.avisos);
    if (r.items.length > 0) {
      setTimeout(() => document.getElementById("resultado-sesion")?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  }

  function cambiar(indice: number) {
    const nuevos = cambiarTema(items, indice, tracks, cfg);
    if (!nuevos) {
      mostrarAviso("No hay otro tema de ese género que no esté ya en la sesión.");
      return;
    }
    setItems(nuevos);
    setListaGuardadaId(null);
    guardarSesionLocal(cfg, nuevos, avisos);
  }

  function reproducirSesion() {
    if (items.length === 0) return;
    acciones.onReproducir(items[0].track, null);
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
        .insert({ nombre, creado_por: session?.user.id })
        .select()
        .single();
      if (errL || !lista) throw errL ?? new Error("No se pudo crear la lista.");
      const filas = items.map((it, i) => ({ playlist_id: lista.id as string, track_id: it.track.id, orden: i }));
      const { error: errT } = await supabase.from("playlist_tracks").insert(filas);
      if (errT) throw errT;
      setListaGuardadaId(lista.id as string);
      mostrarAviso(`Lista "${nombre}" guardada.`);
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
  const bloques = useMemo(() => {
    const grupos: { bloque: number; genero_id: string; items: { it: ItemSesion; indice: number }[] }[] = [];
    items.forEach((it, indice) => {
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.bloque === it.bloque) ultimo.items.push({ it, indice });
      else grupos.push({ bloque: it.bloque, genero_id: it.genero_id, items: [{ it, indice }] });
    });
    return grupos;
  }, [items]);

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
      <div>
        <h1 className="font-display font-extrabold text-3xl tracking-[-0.5px] m-0">Armar sesión</h1>
        <p className="text-muted text-sm mt-1 m-0">
          Elegí los géneros en el orden en que va la sesión, cuántos temas de cada uno, el tiempo y cómo va el BPM.
        </p>
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {cargando && <p className="text-sm text-muted m-0">Cargando catálogo…</p>}

      {/* 1. Tiempo */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">1. ¿Cuánto dura la sesión?</h2>
        <div className="flex flex-wrap gap-2 items-center">
          {DURACIONES.map((m) => (
            <button key={m} type="button" className={claseChip(cfg.minutos === m)} onClick={() => actualizar({ minutos: m })}>
              {m >= 60 ? `${m / 60 === Math.floor(m / 60) ? m / 60 : (m / 60).toFixed(1).replace(".", ",")} h` : `${m} min`}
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
      </section>

      {/* 2. Géneros en orden */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">2. Géneros, en el orden en que van</h2>
        <div className="flex flex-wrap gap-2 items-center text-sm">
          <span className="text-muted">Temas por género:</span>
          {CANTIDADES.map((n) => (
            <button key={n} type="button" className={claseChip(porGenero === n)} onClick={() => cantidadParaTodos(n)}>
              {n}
            </button>
          ))}
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={30}
            value={porGenero}
            onChange={(e) => cantidadParaTodos(Number(e.target.value))}
            aria-label="Otra cantidad de temas por género"
            className={`${claseCampo} w-16`}
          />
        </div>

        {cfg.bloques.length > 0 && (
          <ol className="list-none m-0 p-0 flex flex-col gap-2">
            {cfg.bloques.map((b, i) => (
              <li key={`${b.genero_id}-${i}`} className="flex items-center gap-2 bg-cream-soft rounded-xl px-2.5 py-2">
                <span className="w-6 text-center font-bold text-muted text-sm">{i + 1}</span>
                <span className="flex-1 min-w-0 text-sm font-semibold truncate">{nombreGenero(b.genero_id)}</span>
                <button type="button" className={claseBotonChico} aria-label="Un tema menos" onClick={() => cambiarCantidad(i, b.cantidad - 1)} disabled={b.cantidad <= 1}>
                  −
                </button>
                <span className="w-6 text-center text-sm font-semibold">{b.cantidad}</span>
                <button type="button" className={claseBotonChico} aria-label="Un tema más" onClick={() => cambiarCantidad(i, b.cantidad + 1)}>
                  +
                </button>
                <button type="button" className={claseBotonChico} aria-label="Subir en el orden" onClick={() => moverBloque(i, -1)} disabled={i === 0}>
                  ↑
                </button>
                <button type="button" className={claseBotonChico} aria-label="Bajar en el orden" onClick={() => moverBloque(i, 1)} disabled={i === cfg.bloques.length - 1}>
                  ↓
                </button>
                <button
                  type="button"
                  className={claseBotonChico}
                  aria-label={`Sacar ${nombreGenero(b.genero_id)}`}
                  onClick={() => actualizar({ bloques: cfg.bloques.filter((_, k) => k !== i) })}
                >
                  ✕
                </button>
              </li>
            ))}
          </ol>
        )}

        <select
          value={generoAgregar}
          onChange={(e) => agregarGenero(e.target.value)}
          className={claseCampo}
          aria-label="Agregar género"
        >
          <option value="">+ Agregar género…</option>
          {generosConTemas.map((g) => (
            <option key={g.id} value={g.id}>
              {g.nombre} ({conteoPorGenero.get(g.id)})
            </option>
          ))}
        </select>
      </section>

      {/* 3. BPM */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">3. BPM</h2>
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
                actualizar(
                  invertir ? { modoBpm: m.valor, bpmDesde: cfg.bpmHasta, bpmHasta: cfg.bpmDesde } : { modoBpm: m.valor },
                );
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

      {/* 4. Si no alcanza */}
      <section className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-2.5">
        <h2 className="font-display font-bold text-base m-0">4. Si los géneros no alcanzan para el tiempo</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="alTerminar"
            checked={cfg.alTerminar === "repetir"}
            onChange={() => actualizar({ alTerminar: "repetir" })}
          />
          Volver a empezar desde el primer género
        </label>
        <label className="flex items-center gap-2 text-sm flex-wrap">
          <input
            type="radio"
            name="alTerminar"
            checked={cfg.alTerminar === "genero"}
            onChange={() => actualizar({ alTerminar: "genero", generoSeguir: cfg.generoSeguir ?? cfg.bloques[cfg.bloques.length - 1]?.genero_id ?? null })}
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

      <button
        type="button"
        onClick={armar}
        disabled={cargando || cfg.bloques.length === 0 || !!errorBpm || cfg.minutos < 5}
        className="self-start text-base font-semibold bg-accent text-white px-6 py-3 rounded-full appearance-none border-none cursor-pointer disabled:opacity-50"
      >
        {items.length > 0 ? "Armar de nuevo" : "Armar sesión"}
      </button>
      {cfg.bloques.length === 0 && !cargando && (
        <p className="text-xs text-muted m-0 -mt-3">Agregá al menos un género para armar la sesión.</p>
      )}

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
            {avisos.map((a) => (
              <p key={a} className="text-xs text-accent m-0">
                {a}
              </p>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={reproducirSesion}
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
                Quedó en <Link to={`/playlists?lista=${listaGuardadaId}`} className="text-accent font-semibold">Listas</Link>.
              </p>
            )}
          </div>

          {bloques.map((g) => (
            <ListaTracks
              key={`${g.bloque}-${g.items[0].it.track.id}`}
              titulo={`${nombreGenero(g.genero_id)} · ${g.items.length} ${g.items.length === 1 ? "tema" : "temas"}`}
              tracks={g.items.map((x) => x.it.track)}
              acciones={acciones}
              puedeDescargar={puede}
              extra={(_t, i) => {
                const { indice } = g.items[i];
                return (
                  <span className="flex items-center gap-1.5">
                    <span className="sm:hidden text-muted">{formatearBpm(g.items[i].it.track.bpm)}</span>
                    <span className="font-bold text-muted w-7 text-right">{numeroOrden(indice, items.length)}</span>
                    <button
                      type="button"
                      onClick={() => cambiar(indice)}
                      aria-label={`Cambiar ${g.items[i].it.track.titulo} por otro tema`}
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
