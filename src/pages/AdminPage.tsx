import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../lib/auth";
import { supabase, traerTodasLasFilas } from "../lib/supabase";
import {
  ApiError,
  borrarTrackAdmin,
  calcularPeaksTrack,
  escanearDuplicados,
  fijarPortadaGenericaTrack,
  listarDuplicadosPendientes,
  listarPendientesPeaks,
  listarPendientesPortadaGenerica,
  listarPendientesVolumen,
  marcarDuplicado,
  nivelarVolumenTrack,
  obtenerBalanceCloudflare,
  obtenerUrlDescarga,
  obtenerBalanceRender,
  subirImagenHerramienta,
  type BalanceCloudflare,
  type BalanceRender,
  type DuplicadoPendiente,
  type ItemUso,
  type TrackPendientePeaks,
  type TrackPendientePortada,
  type TrackPendienteVolumen,
} from "../lib/api";
import {
  formatearBpm,
  formatearDuracion,
  formatearFecha,
  formatearFechaHora,
  formatearMonto,
  mensajeErrorAmigable,
  rotuloEstadoSuscripcion,
} from "../lib/format";
import type {
  ActividadUsuario,
  ConfiguracionCatalogo,
  DetalleActividad,
  TipoActividad,
  ConfiguracionSuscripcion,
  ConfiguracionSuscripcionUpdate,
  EstadoSuscripcion,
  EstadoTrack,
  GeneroInsert,
  HerramientaDJ,
  HerramientaDJInsert,
  Pago,
  Perfil,
  Rol,
  TipoLicencia,
} from "../lib/types";
import { ordenarGenerosAlfabetico, type Genero } from "../lib/types";
import Portada from "../components/Portada";
import ModalRecorteSilencio from "../components/ModalRecorteSilencio";
import SubidaDrivePanel from "../components/SubidaDrivePanel";
import OndaMiniatura, { olvidarOnda } from "../components/OndaMiniatura";
import { renombrarGeneroOffline } from "../lib/offline";
import { usePlayer } from "../lib/player";

// Top 50 ya no vive acá — ahora es su propia página (/top50), visible
// para cualquier miembro y no solo para admins (ver Top50Page.tsx y
// sql/007_top50_para_todos.sql).
type Tab =
  | "usuarios"
  | "actividad"
  | "generos"
  | "herramientas"
  | "duplicados"
  | "catalogo"
  | "drive"
  | "suscripcion"
  | "uso";

const TABS: { id: Tab; etiqueta: string }[] = [
  { id: "usuarios", etiqueta: "Usuarios" },
  { id: "actividad", etiqueta: "Actividad" },
  { id: "generos", etiqueta: "Géneros" },
  { id: "herramientas", etiqueta: "Herramientas DJ" },
  { id: "duplicados", etiqueta: "Duplicados" },
  { id: "catalogo", etiqueta: "Catálogo completo" },
  { id: "drive", etiqueta: "Subida Drive" },
  { id: "suscripcion", etiqueta: "Suscripción" },
  { id: "uso", etiqueta: "Uso y costos" },
];

export default function AdminPage() {
  const [tab, setTab] = useState<Tab>("usuarios");

  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-display font-extrabold text-3xl tracking-[-0.5px] m-0">Admin</h1>

      <div className="flex items-center gap-1 overflow-x-auto bg-card border border-border-soft rounded-full p-1 self-start max-w-full">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`shrink-0 whitespace-nowrap text-sm font-semibold px-4 py-2 rounded-full appearance-none border-none cursor-pointer transition-colors ${
              tab === t.id ? "bg-ink text-cream" : "text-muted hover:text-ink bg-transparent"
            }`}
          >
            {t.etiqueta}
          </button>
        ))}
      </div>

      {tab === "usuarios" && <UsuariosTab />}
      {tab === "actividad" && <ActividadTab />}
      {tab === "generos" && <GenerosTab />}
      {tab === "herramientas" && <HerramientasTab />}
      {tab === "duplicados" && <DuplicadosTab />}
      {tab === "catalogo" && <CatalogoCompletoTab />}
      {tab === "drive" && <SubidaDrivePanel />}
      {tab === "suscripcion" && <SuscripcionAdminTab />}
      {tab === "uso" && <UsoTab />}
    </div>
  );
}

// ============================================================
// USUARIOS
// ============================================================

const ROLES: Rol[] = ["miembro", "admin"];
const ESTADOS_SUSCRIPCION: EstadoSuscripcion[] = ["activo", "vencido", "cancelado", "pendiente"];
// Ver sql/019_tipo_licencia.sql.
const TIPOS_LICENCIA: TipoLicencia[] = ["simple", "dj"];

function UsuariosTab() {
  const { session, pedirEnlaceClave } = useAuth();
  const [usuarios, setUsuarios] = useState<Perfil[]>([]);
  const [ediciones, setEdiciones] = useState<
    Record<
      string,
      { rol: Rol; estado_suscripcion: EstadoSuscripcion; tipo_licencia: TipoLicencia; puede_subir_excepcion: boolean }
    >
  >({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [guardandoId, setGuardandoId] = useState<string | null>(null);
  const [ocupadoId, setOcupadoId] = useState<string | null>(null);
  const [confirmandoBorrarId, setConfirmandoBorrarId] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { data, error } = await supabase.from("perfiles").select("*").order("fecha_alta");
      if (error) throw error;
      const lista = (data ?? []) as Perfil[];
      setUsuarios(lista);
      setEdiciones(
        Object.fromEntries(
          lista.map((u) => [
            u.id,
            {
              rol: u.rol,
              estado_suscripcion: u.estado_suscripcion,
              tipo_licencia: u.tipo_licencia,
              puede_subir_excepcion: u.puede_subir_excepcion === true,
            },
          ]),
        ),
      );
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function guardar(u: Perfil) {
    const edicion = ediciones[u.id];
    if (!edicion) return;
    setGuardandoId(u.id);
    setError(null);
    // La excepción de subida solo tiene sentido para un DJ que no es
    // admin (sql/029_excepcion_subida_dj.sql): si pasa a Simple o a
    // admin, se guarda apagada para que no quede marcada de más.
    const excepcion =
      edicion.tipo_licencia === "dj" && edicion.rol !== "admin" ? edicion.puede_subir_excepcion : false;
    try {
      const cambios: Partial<Perfil> = {
        rol: edicion.rol,
        estado_suscripcion: edicion.estado_suscripcion,
        tipo_licencia: edicion.tipo_licencia,
      };
      // Solo se manda si cambió, así este guardado sigue andando aunque
      // la columna todavía no exista en la base.
      if (excepcion !== (u.puede_subir_excepcion === true)) cambios.puede_subir_excepcion = excepcion;
      const { error } = await supabase.from("perfiles").update(cambios).eq("id", u.id);
      if (error) throw error;
      setUsuarios((prev) =>
        prev.map((p) =>
          p.id === u.id
            ? {
                ...p,
                rol: edicion.rol,
                estado_suscripcion: edicion.estado_suscripcion,
                tipo_licencia: edicion.tipo_licencia,
                puede_subir_excepcion: excepcion,
              }
            : p,
        ),
      );
      setEdiciones((prev) => ({ ...prev, [u.id]: { ...edicion, puede_subir_excepcion: excepcion } }));
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setGuardandoId(null);
    }
  }

  // Borrado COMPLETO: cuenta de login (auth.users) + perfil + actividad
  // personal (descargas, reproducciones, favoritos, mensajes de chat).
  // No usa la Admin API ni la service_role key — es una función SQL
  // "security definer" (borrar_usuario_completo, solo-admin) que borra
  // auth.users directo; la cascada ya definida en el schema hace el
  // resto sola. Sus temas subidos y su historial de pagos NO se borran,
  // quedan sin usuario asociado. Ver sql/017_borrar_usuario_completo.sql.
  // Mail de "Olvidé mi contraseña" al usuario, para que elija una clave
  // nueva él mismo. El admin no ve ni pone contraseñas (se guardan
  // cifradas; no hay forma de leerlas).
  const [enlaceClave, setEnlaceClave] = useState<{ id: string; estado: "enviando" | "enviado" | "error"; texto?: string } | null>(null);
  async function mandarEnlaceClave(u: Perfil) {
    if (!u.email) return;
    setEnlaceClave({ id: u.id, estado: "enviando" });
    const { error } = await pedirEnlaceClave(u.email);
    setEnlaceClave(error ? { id: u.id, estado: "error", texto: error } : { id: u.id, estado: "enviado" });
  }

  async function borrar(u: Perfil) {
    setOcupadoId(u.id);
    setError(null);
    try {
      const { error } = await supabase.rpc("borrar_usuario_completo", { p_usuario_id: u.id });
      if (error) throw error;
      setUsuarios((prev) => prev.filter((p) => p.id !== u.id));
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
      setConfirmandoBorrarId(null);
    }
  }

  if (cargando) return <p className="text-sm text-muted m-0">Cargando…</p>;

  return (
    <div className="flex flex-col gap-4 max-w-2xl">
      <p className="text-sm text-muted m-0">
        Cambia el estado a mano — para pagos reales (Mercado Pago o transferencias) usá la pestaña
        Suscripción, que mantiene esto sincronizado solo.
      </p>
      <p className="text-xs text-muted-2 m-0">
        Licencia Simple: solo escucha. Licencia DJ: escucha + descarga + sube temas. Las cuentas que
        ya estaban antes de agregar esto quedaron todas en DJ — las nuevas arrancan en Simple.
      </p>
      <p className="text-xs text-muted-2 m-0">
        "Puede subir (excepción)": con las subidas a suscriptores cerradas (pestaña Catálogo), el DJ
        marcado igual puede subir temas. El resto de los DJ sigue viendo el aviso de subida suspendida.
      </p>
      <p className="text-xs text-muted-2 m-0">
        "Borrar" es definitivo: se va de esta lista, pierde el acceso y su cuenta de login se borra
        por completo (su email queda libre para registrarse de nuevo si quiere). Sus temas subidos y
        su historial de pagos no se tocan, quedan sin usuario asociado.
      </p>
      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}

      {usuarios.map((u) => {
        const edicion =
          ediciones[u.id] ?? {
            rol: u.rol,
            estado_suscripcion: u.estado_suscripcion,
            tipo_licencia: u.tipo_licencia,
            puede_subir_excepcion: u.puede_subir_excepcion === true,
          };
        const muestraExcepcion = edicion.tipo_licencia === "dj" && edicion.rol !== "admin";
        const huboCambios =
          edicion.rol !== u.rol ||
          edicion.estado_suscripcion !== u.estado_suscripcion ||
          edicion.tipo_licencia !== u.tipo_licencia ||
          (muestraExcepcion && edicion.puede_subir_excepcion !== (u.puede_subir_excepcion === true));
        return (
          <div key={u.id} className="bg-card rounded-2xl border border-border-soft p-4 flex flex-wrap items-center gap-4">
            <div className="min-w-[160px] flex-1">
              <div className="font-semibold text-sm">{u.nombre_dj || u.email}</div>
              <div className="text-xs text-muted">{u.email}</div>
            </div>

            <select
              value={edicion.rol}
              onChange={(e) =>
                setEdiciones((prev) => ({ ...prev, [u.id]: { ...edicion, rol: e.target.value as Rol } }))
              }
              className="px-3 py-1.5 rounded-lg border border-border text-sm bg-cream-soft"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r === "admin" ? "Admin" : "Miembro"}
                </option>
              ))}
            </select>

            <select
              value={edicion.estado_suscripcion}
              onChange={(e) =>
                setEdiciones((prev) => ({
                  ...prev,
                  [u.id]: { ...edicion, estado_suscripcion: e.target.value as EstadoSuscripcion },
                }))
              }
              className="px-3 py-1.5 rounded-lg border border-border text-sm bg-cream-soft"
            >
              {ESTADOS_SUSCRIPCION.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={edicion.tipo_licencia}
              onChange={(e) =>
                setEdiciones((prev) => ({
                  ...prev,
                  [u.id]: { ...edicion, tipo_licencia: e.target.value as TipoLicencia },
                }))
              }
              className="px-3 py-1.5 rounded-lg border border-border text-sm bg-cream-soft"
              title="Licencia: Simple (solo escucha) o DJ (escucha + descarga + carga)"
            >
              {TIPOS_LICENCIA.map((t) => (
                <option key={t} value={t}>
                  {t === "dj" ? "Licencia DJ" : "Licencia Simple"}
                </option>
              ))}
            </select>

            {/* Excepción de subida (sql/029_excepcion_subida_dj.sql): con las
                subidas cerradas, este DJ igual puede subir. Solo DJ no admin. */}
            {muestraExcepcion && (
              <label
                className="flex items-center gap-1.5 text-xs font-semibold text-body cursor-pointer shrink-0"
                title="Con las subidas cerradas, este DJ igual puede subir temas. El resto sigue viendo el aviso."
              >
                <input
                  type="checkbox"
                  checked={edicion.puede_subir_excepcion}
                  onChange={(e) =>
                    setEdiciones((prev) => ({
                      ...prev,
                      [u.id]: { ...edicion, puede_subir_excepcion: e.target.checked },
                    }))
                  }
                  className="accent-[var(--color-accent)]"
                />
                Puede subir (excepción)
              </label>
            )}

            {/* El usuario puede pedir cambio de licencia desde Suscripción
                (ver SuscripcionPage) sin que eso toque tipo_licencia todavía
                — esto es solo el aviso visual acá, para quien no vio el
                mensaje de Telegram. Se apaga solo en cuanto un admin guarda
                el cambio arriba (tipo_licencia pasa a igualar lo pedido). */}
            {u.tipo_licencia_solicitada && u.tipo_licencia_solicitada !== u.tipo_licencia && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-accent-lime/30 text-ink shrink-0">
                Pidió: {u.tipo_licencia_solicitada === "dj" ? "DJ" : "Simple"}
              </span>
            )}

            {huboCambios && (
              <button
                type="button"
                onClick={() => guardar(u)}
                disabled={guardandoId === u.id}
                className="text-sm font-semibold bg-accent text-white px-4 py-1.5 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
              >
                {guardandoId === u.id ? "Guardando…" : "Guardar cambios"}
              </button>
            )}

            {u.email && (
              <button
                type="button"
                onClick={() => mandarEnlaceClave(u)}
                disabled={enlaceClave?.id === u.id && enlaceClave.estado === "enviando"}
                title="Le manda un mail para que elija una contraseña nueva"
                className="text-xs font-semibold underline text-ink appearance-none bg-transparent border-none cursor-pointer shrink-0 disabled:opacity-60"
              >
                {enlaceClave?.id === u.id
                  ? enlaceClave.estado === "enviando"
                    ? "Mandando…"
                    : enlaceClave.estado === "enviado"
                      ? "Mail de clave enviado"
                      : (enlaceClave.texto ?? "No se pudo mandar")
                  : "Mandar mail para cambiar clave"}
              </button>
            )}

            {u.id === session?.user.id ? (
              <span className="text-xs text-muted-2 shrink-0">(vos)</span>
            ) : confirmandoBorrarId === u.id ? (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => borrar(u)}
                  disabled={ocupadoId === u.id}
                  className="text-xs font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
                >
                  {ocupadoId === u.id ? "Borrando…" : "Confirmar"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmandoBorrarId(null)}
                  className="text-xs text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmandoBorrarId(u.id)}
                className="text-xs font-semibold text-muted hover:text-accent appearance-none bg-transparent border-none cursor-pointer shrink-0"
              >
                Borrar
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ============================================================
// ACTIVIDAD POR USUARIO
// ============================================================
// Todo sale de dos funciones SQL solo-admin (ver
// sql/014_actividad_por_usuario.sql): el resumen por usuario y, al
// desplegar uno, su detalle de movimientos. Las reproducciones las
// anota el player (lib/player.tsx) una vez por tema que arranca a sonar.

const ROTULO_TIPO: Record<TipoActividad, { texto: string; clase: string }> = {
  subida: { texto: "Subió", clase: "bg-accent-lime/30 text-ink" },
  descarga: { texto: "Bajó", clase: "bg-accent/15 text-accent" },
  reproduccion: { texto: "Escuchó", clase: "bg-black/5 dark:bg-white/10 text-body" },
};

function ActividadTab() {
  const [filas, setFilas] = useState<ActividadUsuario[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [abiertoId, setAbiertoId] = useState<string | null>(null);
  const [detalles, setDetalles] = useState<Record<string, DetalleActividad[]>>({});
  const [cargandoDetalleId, setCargandoDetalleId] = useState<string | null>(null);
  const [filtroTipo, setFiltroTipo] = useState<TipoActividad | "todo">("todo");

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { data, error } = await supabase.rpc("obtener_actividad_por_usuario");
      if (error) throw error;
      setFilas((data ?? []) as ActividadUsuario[]);
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function abrir(usuarioId: string) {
    if (abiertoId === usuarioId) {
      setAbiertoId(null);
      return;
    }
    setAbiertoId(usuarioId);
    setFiltroTipo("todo");
    if (detalles[usuarioId]) return;
    setCargandoDetalleId(usuarioId);
    setError(null);
    try {
      const { data, error } = await supabase.rpc("obtener_detalle_actividad_usuario", {
        p_usuario_id: usuarioId,
        p_limite: 200,
      });
      if (error) throw error;
      setDetalles((prev) => ({ ...prev, [usuarioId]: (data ?? []) as DetalleActividad[] }));
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setCargandoDetalleId(null);
    }
  }

  const filasFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return filas;
    return filas.filter(
      (f) => (f.nombre_dj ?? "").toLowerCase().includes(q) || (f.email ?? "").toLowerCase().includes(q),
    );
  }, [filas, busqueda]);

  const totales = useMemo(
    () =>
      filas.reduce(
        (acc, f) => ({
          subidas: acc.subidas + f.subidas,
          descargas: acc.descargas + f.descargas,
          reproducciones: acc.reproducciones + f.reproducciones,
        }),
        { subidas: 0, descargas: 0, reproducciones: 0 },
      ),
    [filas],
  );

  if (cargando) return <p className="text-sm text-muted m-0">Cargando…</p>;

  return (
    <div className="flex flex-col gap-4 max-w-3xl">
      <p className="text-sm text-muted m-0">
        Cuánto subió, bajó y escuchó cada usuario. Tocá un usuario para ver sus últimos movimientos
        (hasta 200). Las escuchas se cuentan desde que se activó este visor — lo anterior no quedó
        registrado.
      </p>
      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}

      <div className="flex flex-wrap gap-3">
        {[
          { etiqueta: "Subidas", valor: totales.subidas },
          { etiqueta: "Descargas", valor: totales.descargas },
          { etiqueta: "Reproducciones", valor: totales.reproducciones },
          { etiqueta: "Usuarios", valor: filas.length },
        ].map((t) => (
          <div key={t.etiqueta} className="bg-card rounded-xl border border-border-soft px-4 py-2.5 min-w-[120px]">
            <div className="text-[11px] uppercase tracking-wide text-muted-2">{t.etiqueta}</div>
            <div className="font-display font-bold text-xl leading-tight">{t.valor.toLocaleString("es-AR")}</div>
          </div>
        ))}
      </div>

      <input
        type="search"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        placeholder="Buscar por nombre o email…"
        className="w-full min-w-0 px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
      />

      {filasFiltradas.length === 0 && <p className="text-sm text-muted m-0">No hay usuarios que coincidan.</p>}

      {filasFiltradas.map((f) => {
        const abierto = abiertoId === f.usuario_id;
        const detalle = detalles[f.usuario_id];
        const detalleFiltrado =
          detalle && filtroTipo !== "todo" ? detalle.filter((d) => d.tipo === filtroTipo) : detalle;
        return (
          <div key={f.usuario_id} className="bg-card rounded-2xl border border-border-soft overflow-hidden">
            <div
              role="button"
              tabIndex={0}
              onClick={() => abrir(f.usuario_id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  abrir(f.usuario_id);
                }
              }}
              aria-expanded={abierto}
              className="w-full p-4 flex flex-wrap items-center gap-x-4 gap-y-2 cursor-pointer select-none"
            >
              <div className="min-w-[160px] flex-1">
                <div className="font-semibold text-sm">
                  {f.nombre_dj || f.email}
                  {f.rol === "admin" && <span className="ml-2 text-[11px] font-normal text-muted-2">admin</span>}
                </div>
                <div className="text-xs text-muted">
                  {f.email} · {rotuloEstadoSuscripcion(f.estado_suscripcion)}
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-accent-lime/30 font-semibold" title="Temas subidos">
                  ↑ {f.subidas}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-accent/15 text-accent font-semibold" title="Descargas">
                  ↓ {f.descargas}
                </span>
                <span
                  className="px-2.5 py-1 rounded-full bg-black/5 dark:bg-white/10 font-semibold"
                  title="Reproducciones"
                >
                  ▶ {f.reproducciones}
                </span>
              </div>

              <div className="text-xs text-muted-2 w-full sm:w-auto sm:min-w-[130px] sm:text-right">
                {f.ultima_actividad ? `Último: ${formatearFechaHora(f.ultima_actividad)}` : "Sin actividad"}
              </div>
            </div>

            {abierto && (
              <div className="border-t border-border-soft px-4 py-3 flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: "todo", texto: "Todo" },
                      { id: "subida", texto: "Subidas" },
                      { id: "descarga", texto: "Descargas" },
                      { id: "reproduccion", texto: "Reproducciones" },
                    ] as { id: TipoActividad | "todo"; texto: string }[]
                  ).map((op) => (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => setFiltroTipo(op.id)}
                      className={`text-xs font-semibold px-3 py-1.5 rounded-full appearance-none border-none cursor-pointer transition-colors ${
                        filtroTipo === op.id ? "bg-ink text-cream" : "bg-black/5 dark:bg-white/10 text-muted hover:text-ink"
                      }`}
                    >
                      {op.texto}
                    </button>
                  ))}
                  <span className="text-xs text-muted-2 ml-auto">
                    Alta: {formatearFechaHora(f.fecha_alta).slice(0, 10)}
                  </span>
                </div>

                {cargandoDetalleId === f.usuario_id && <p className="text-sm text-muted m-0">Cargando…</p>}

                {detalleFiltrado && detalleFiltrado.length === 0 && (
                  <p className="text-sm text-muted m-0">Nada por acá todavía.</p>
                )}

                {detalleFiltrado && detalleFiltrado.length > 0 && (
                  <ul className="list-none m-0 p-0 flex flex-col divide-y divide-border-soft">
                    {detalleFiltrado.map((d, i) => (
                      <li key={`${d.tipo}-${d.track_id}-${d.fecha}-${i}`} className="py-2 flex items-start gap-3 min-w-0">
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 w-[68px] text-center mt-0.5 ${ROTULO_TIPO[d.tipo].clase}`}
                        >
                          {ROTULO_TIPO[d.tipo].texto}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm break-words">
                            {d.titulo}
                            {d.remixer && <span className="text-muted"> — {d.remixer}</span>}
                          </div>
                          <div className="text-xs text-muted-2 sm:hidden">{formatearFechaHora(d.fecha)}</div>
                        </div>
                        <span className="text-xs text-muted-2 shrink-0 hidden sm:block mt-0.5">
                          {formatearFechaHora(d.fecha)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ============================================================
// GÉNEROS
// ============================================================

function GenerosTab() {
  const [generos, setGeneros] = useState<Genero[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nombreNuevo, setNombreNuevo] = useState("");
  const [agregando, setAgregando] = useState(false);
  const [ocupadoId, setOcupadoId] = useState<string | null>(null);
  const [confirmandoBorrarId, setConfirmandoBorrarId] = useState<string | null>(null);
  // Editar el nombre de un género (pedido de Edgar, 14/12/2026). Los temas
  // apuntan al género por su id (tracks.genero_id), no por el nombre, así
  // que cambiar el nombre no los desarma: siguen en el mismo género y el
  // nombre nuevo aparece en todos lados la próxima vez que se carga.
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [nombreEditado, setNombreEditado] = useState("");
  // La muestra gratis (últimos 10 temas para quien no tiene suscripción)
  // sale del género cuyo NOMBRE contiene "cachengue" (función
  // es_genero_cachengue en Supabase). Si se le saca esa palabra al
  // renombrarlo, la muestra queda vacía: se avisa y pide un segundo toque.
  const [avisoMuestraId, setAvisoMuestraId] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  function cancelarEdicion() {
    setEditandoId(null);
    setAvisoMuestraId(null);
  }

  function empezarEdicion(g: Genero) {
    setConfirmandoBorrarId(null);
    setEditandoId(g.id);
    setNombreEditado(g.nombre);
    setAvisoMuestraId(null);
    setError(null);
  }

  async function guardarNombre(g: Genero) {
    const nuevo = nombreEditado.trim();
    if (!nuevo) return;
    if (nuevo === g.nombre) {
      setEditandoId(null);
      return;
    }
    const sacaCachengue = /cachengue/i.test(g.nombre) && !/cachengue/i.test(nuevo);
    if (sacaCachengue && avisoMuestraId !== g.id) {
      setAvisoMuestraId(g.id);
      return;
    }
    setOcupadoId(g.id);
    setError(null);
    try {
      const { data, error } = await supabase
        .from("generos")
        .update({ nombre: nuevo })
        .eq("id", g.id)
        .select()
        .single();
      if (error) {
        throw new Error(error.code === "23505" ? `Ya existe un género llamado "${nuevo}".` : error.message);
      }
      setGeneros((prev) => ordenarGenerosAlfabetico(prev.map((x) => (x.id === g.id ? (data as Genero) : x))));
      setEditandoId(null);
      setAvisoMuestraId(null);
      void renombrarGeneroOffline(g.nombre, nuevo).catch(() => {});
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
    }
  }

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { data, error } = await supabase.from("generos").select("*").order("orden");
      if (error) throw error;
      setGeneros(ordenarGenerosAlfabetico((data ?? []) as Genero[]));
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function agregar() {
    if (!nombreNuevo.trim()) return;
    setAgregando(true);
    setError(null);
    try {
      const nuevo: GeneroInsert = { nombre: nombreNuevo.trim() };
      const { data, error } = await supabase.from("generos").insert(nuevo).select().single();
      if (error) {
        throw new Error(
          error.code === "23505" ? `Ya existe un género llamado "${nombreNuevo.trim()}".` : error.message,
        );
      }
      setGeneros((prev) => ordenarGenerosAlfabetico([...prev, data as Genero]));
      setNombreNuevo("");
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setAgregando(false);
    }
  }

  async function borrar(g: Genero) {
    setOcupadoId(g.id);
    setError(null);
    try {
      const { error } = await supabase.from("generos").delete().eq("id", g.id);
      if (error) throw error;
      setGeneros((prev) => prev.filter((x) => x.id !== g.id));
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
      setConfirmandoBorrarId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4 max-w-xl">
      <div className="flex gap-2">
        <input
          type="text"
          value={nombreNuevo}
          onChange={(e) => setNombreNuevo(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && agregar()}
          placeholder="Nuevo género, ej: Cuarteto"
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
        />
        <button
          type="button"
          onClick={agregar}
          disabled={agregando || !nombreNuevo.trim()}
          className="text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
        >
          {agregando ? "Agregando…" : "+ Agregar"}
        </button>
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {avisoMuestraId && (
        <p className="text-sm bg-card border border-border-soft rounded-xl px-4 py-3 m-0">
          Ojo: los 10 temas gratis para quien no tiene suscripción salen del género que tiene la palabra
          "Cachengue" en el nombre. Si se la sacás, esa muestra queda vacía. Tocá "Guardar igual" si querés
          cambiarlo de todos modos.
        </p>
      )}
      {cargando && <p className="text-sm text-muted m-0">Cargando…</p>}

      <div className="flex flex-col gap-2">
        {generos.map((g) => (
          <div key={g.id} className="bg-card rounded-xl border border-border-soft px-4 py-3 flex items-center gap-4">
            {editandoId === g.id ? (
              <>
                <input
                  type="text"
                  value={nombreEditado}
                  onChange={(e) => {
                    setNombreEditado(e.target.value);
                    setAvisoMuestraId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void guardarNombre(g);
                    if (e.key === "Escape") cancelarEdicion();
                  }}
                  autoFocus
                  aria-label={`Nuevo nombre para ${g.nombre}`}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-border text-sm bg-cream-soft"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void guardarNombre(g)}
                    disabled={ocupadoId === g.id || !nombreEditado.trim()}
                    className="text-xs font-semibold text-ink appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
                  >
                    {ocupadoId === g.id ? "Guardando…" : avisoMuestraId === g.id ? "Guardar igual" : "Guardar"}
                  </button>
                  <button
                    type="button"
                    onClick={cancelarEdicion}
                    className="text-xs text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="flex-1 text-sm font-medium">
                  {g.nombre}
                  {!g.activo && (
                    <span className="ml-2 text-xs font-normal text-muted-2">(inactivo — convendría borrarlo)</span>
                  )}
                </span>

                {confirmandoBorrarId === g.id ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => borrar(g)}
                      disabled={ocupadoId === g.id}
                      className="text-xs font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmandoBorrarId(null)}
                      className="text-xs text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => empezarEdicion(g)}
                      className="text-xs font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmandoBorrarId(g.id)}
                      className="text-xs font-semibold text-muted hover:text-accent appearance-none bg-transparent border-none cursor-pointer"
                    >
                      Borrar
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================
// HERRAMIENTAS DJ
// ============================================================

function HerramientasTab() {
  const { session } = useAuth();
  const [herramientas, setHerramientas] = useState<HerramientaDJ[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [nombreNuevo, setNombreNuevo] = useState("");
  const [descripcionNueva, setDescripcionNueva] = useState("");
  const [linkNuevo, setLinkNuevo] = useState("");
  const [imagenNueva, setImagenNueva] = useState<File | null>(null);
  const [agregando, setAgregando] = useState(false);

  const [ocupadoId, setOcupadoId] = useState<string | null>(null);
  const [confirmandoBorrarId, setConfirmandoBorrarId] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { data, error } = await supabase
        .from("herramientas_dj")
        .select("*")
        .order("orden")
        .order("fecha_creacion", { ascending: false });
      if (error) throw error;
      setHerramientas((data ?? []) as HerramientaDJ[]);
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function agregar() {
    if (!nombreNuevo.trim() || !linkNuevo.trim()) return;
    setAgregando(true);
    setError(null);
    try {
      let imagenPath: string | null = null;
      if (imagenNueva) {
        const { path } = await subirImagenHerramienta(imagenNueva);
        imagenPath = path;
      }
      const nueva: HerramientaDJInsert = {
        nombre: nombreNuevo.trim(),
        link_descarga: linkNuevo.trim(),
        descripcion: descripcionNueva.trim() || null,
        imagen_path: imagenPath,
        creado_por: session?.user.id ?? null,
      };
      const { data, error } = await supabase.from("herramientas_dj").insert(nueva).select().single();
      if (error) throw error;
      setHerramientas((prev) => [data as HerramientaDJ, ...prev]);
      setNombreNuevo("");
      setDescripcionNueva("");
      setLinkNuevo("");
      setImagenNueva(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setAgregando(false);
    }
  }

  async function borrar(h: HerramientaDJ) {
    setOcupadoId(h.id);
    setError(null);
    try {
      const { error } = await supabase.from("herramientas_dj").delete().eq("id", h.id);
      if (error) throw error;
      setHerramientas((prev) => prev.filter((x) => x.id !== h.id));
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
      setConfirmandoBorrarId(null);
    }
  }

  return (
    <div className="flex flex-col gap-5 max-w-2xl">
      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
        <h2 className="font-display font-bold text-base m-0">Agregar herramienta</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="text"
            value={nombreNuevo}
            onChange={(e) => setNombreNuevo(e.target.value)}
            placeholder="Nombre, ej: Pack de samples"
            className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft sm:col-span-2"
          />
          <textarea
            value={descripcionNueva}
            onChange={(e) => setDescripcionNueva(e.target.value)}
            placeholder="Descripción (opcional)"
            rows={2}
            className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft sm:col-span-2 resize-none"
          />
          <input
            type="url"
            value={linkNuevo}
            onChange={(e) => setLinkNuevo(e.target.value)}
            placeholder="Link de descarga (https://…)"
            className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft sm:col-span-2"
          />
          <label className="flex items-center gap-2 text-sm text-muted cursor-pointer sm:col-span-2">
            <span className="text-xs font-semibold underline text-ink shrink-0">
              {imagenNueva ? imagenNueva.name : "Elegir imagen (opcional)"}
            </span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => setImagenNueva(e.target.files?.[0] ?? null)}
              className="hidden"
            />
          </label>
        </div>
        <button
          type="button"
          onClick={agregar}
          disabled={agregando || !nombreNuevo.trim() || !linkNuevo.trim()}
          className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
        >
          {agregando ? "Agregando…" : "+ Agregar"}
        </button>
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {cargando && <p className="text-sm text-muted m-0">Cargando…</p>}

      <div className="flex flex-col gap-2">
        {herramientas.map((h) => (
          <div key={h.id} className="bg-card rounded-xl border border-border-soft px-4 py-3 flex items-center gap-4">
            <Portada path={h.imagen_path} alt="" className="w-11 h-11 rounded-lg object-cover shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold truncate">{h.nombre}</div>
              {h.descripcion && <div className="text-xs text-muted truncate">{h.descripcion}</div>}
            </div>

            {confirmandoBorrarId === h.id ? (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => borrar(h)}
                  disabled={ocupadoId === h.id}
                  className="text-xs font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmandoBorrarId(null)}
                  className="text-xs text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmandoBorrarId(h.id)}
                className="text-xs font-semibold text-muted hover:text-accent appearance-none bg-transparent border-none cursor-pointer shrink-0"
              >
                Borrar
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================
// DUPLICADOS
// ============================================================

function DuplicadosTab() {
  const [pendientes, setPendientes] = useState<DuplicadoPendiente[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [escaneando, setEscaneando] = useState(false);
  const [resultadoEscaneo, setResultadoEscaneo] = useState<string | null>(null);
  const [ocupadoId, setOcupadoId] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      setPendientes(await listarDuplicadosPendientes());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function handleEscanear() {
    setEscaneando(true);
    setError(null);
    setResultadoEscaneo(null);
    try {
      const r = await escanearDuplicados();
      setResultadoEscaneo(
        `Analizados ${r.tracks_analizados} tracks · ${r.nuevos_por_fingerprint} nuevos por audio idéntico · ${r.nuevos_por_texto} nuevos por texto parecido.`,
      );
      await cargar();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setEscaneando(false);
    }
  }

  async function handleBorrarLado(dup: DuplicadoPendiente, lado: "a" | "b") {
    const track = lado === "a" ? dup.track_a : dup.track_b;
    if (!track) return;
    setOcupadoId(`${dup.id}-${lado}`);
    setError(null);
    try {
      await borrarTrackAdmin(track.id);
      await marcarDuplicado(dup.id, "resuelto");
      setPendientes((prev) => prev.filter((p) => p.id !== dup.id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
    }
  }

  async function handleDescartar(dup: DuplicadoPendiente) {
    setOcupadoId(dup.id);
    setError(null);
    try {
      await marcarDuplicado(dup.id, "descartado");
      setPendientes((prev) => prev.filter((p) => p.id !== dup.id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4 max-w-2xl">
      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
        <p className="text-sm text-muted m-0">
          El escaneo compara todo el catálogo: audio idéntico (fingerprint) y título/remixer muy
          parecidos. Puede tardar según el tamaño del catálogo.
        </p>
        <button
          type="button"
          onClick={handleEscanear}
          disabled={escaneando}
          className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
        >
          {escaneando ? "Escaneando…" : "🔄 Escanear catálogo completo"}
        </button>
        {resultadoEscaneo && <p className="text-sm text-muted m-0">{resultadoEscaneo}</p>}
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {cargando && <p className="text-sm text-muted m-0">Cargando…</p>}

      {!cargando && (
        <p className="text-sm text-muted m-0">
          {pendientes.length} par{pendientes.length === 1 ? "" : "es"} pendiente{pendientes.length === 1 ? "" : "s"} de revisión
        </p>
      )}

      {pendientes.map((d) => (
        <div key={d.id} className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-4">
          <p className="text-sm font-semibold m-0">
            {d.tipo === "fingerprint_exacto"
              ? "🎵 Audio idéntico"
              : d.tipo === "fingerprint_similar"
                ? `🎵 Audio ${d.similitud}% parecido`
                : `📝 Texto ${d.similitud}% parecido`}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <LadoDuplicado
              track={d.track_a}
              ocupado={ocupadoId === `${d.id}-a`}
              onBorrar={() => handleBorrarLado(d, "a")}
            />
            <LadoDuplicado
              track={d.track_b}
              ocupado={ocupadoId === `${d.id}-b`}
              onBorrar={() => handleBorrarLado(d, "b")}
            />
          </div>

          <button
            type="button"
            onClick={() => handleDescartar(d)}
            disabled={ocupadoId === d.id}
            className="self-start text-sm font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
          >
            ✅ No es duplicado, descartar aviso
          </button>
        </div>
      ))}
    </div>
  );
}

function LadoDuplicado({
  track,
  ocupado,
  onBorrar,
}: {
  track: { id: string; titulo: string; remixer: string | null; fecha_subida: string } | null;
  ocupado: boolean;
  onBorrar: () => void;
}) {
  if (!track) return <div className="text-sm text-muted">Track no disponible.</div>;
  return (
    <div className="flex flex-col gap-1.5 bg-cream rounded-xl p-3">
      <div className="text-sm font-semibold">{track.titulo}</div>
      <div className="text-xs text-muted">{track.remixer || "—"}</div>
      <div className="text-xs text-muted-2">Subido: {formatearFecha(track.fecha_subida)}</div>
      <button
        type="button"
        onClick={onBorrar}
        disabled={ocupado}
        className="self-start mt-1 text-xs font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
      >
        {ocupado ? "Borrando…" : "🗑️ Borrar éste"}
      </button>
    </div>
  );
}

// ============================================================
// CATÁLOGO COMPLETO
// ============================================================

interface TrackCompleto {
  id: string;
  titulo: string;
  remixer: string | null;
  artista_original: string | null;
  generos: { nombre: string } | null;
  bpm: number | null;
  estado: EstadoTrack;
  fecha_subida: string;
  subido_por: string | null;
  perfiles: { nombre_dj: string | null; email: string | null } | null;
}

function CatalogoCompletoTab() {
  const [tracks, setTracks] = useState<TrackCompleto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtroUsuario, setFiltroUsuario] = useState("");
  // Buscador (pedido de Edgar, 14/12/2026): filtra mientras se escribe
  // por tema, artista original, remixer o género, sin importar acentos
  // ni mayúsculas — para encontrar rápido el tema a recortar.
  const [busqueda, setBusqueda] = useState("");
  // Track elegido para abrir ModalRecorteSilencio (ver botón "Recortar
  // silencio" de cada fila, más abajo) — a pedido de Edgar: hay temas
  // grabados con 1-2 minutos de silencio pegados al final.
  const [trackParaRecortar, setTrackParaRecortar] = useState<{ id: string; titulo: string } | null>(null);
  const [avisoRecorte, setAvisoRecorte] = useState<string | null>(null);
  // Sube cada vez que se recorta un tema, para que su dibujo de la
  // pista (OndaMiniatura) se vuelva a pedir ya sin el silencio.
  const [versionOnda, setVersionOnda] = useState<Record<string, number>>({});

  useEffect(() => {
    (async () => {
      setCargando(true);
      setError(null);
      try {
        // Paginado con traerTodasLasFilas en vez de un solo `.limit(5000)`
        // — ese límite lo pone nuestro código, pero el tope de filas por
        // respuesta de Supabase (Project Settings > API > Max Rows, 1000
        // por default) actúa antes y en silencio: por más que pidamos
        // 5000, si el proyecto sigue en 1000 esta consulta igual
        // devolvía solo los primeros 1000 tracks, sin avisar — mismo
        // problema que CatalogoPage, ver traerTodasLasFilas en
        // lib/supabase.ts.
        const data = await traerTodasLasFilas<TrackCompleto>((desde, hasta) =>
          supabase
            .from("tracks")
            .select(
              "id, titulo, remixer, artista_original, generos(nombre), bpm, estado, fecha_subida, subido_por, perfiles!tracks_subido_por_fkey(nombre_dj, email)",
            )
            // Los borrados quedan en la tabla (estado 'eliminado', ver
            // DELETE /tracks/{id} en el backend) solo por el historial;
            // no se muestran en ningún lado, tampoco acá.
            .neq("estado", "eliminado")
            .order("fecha_subida", { ascending: false })
            .range(desde, hasta),
        );
        setTracks(data);
      } catch (e) {
        setError(mensajeErrorAmigable(e));
      } finally {
        setCargando(false);
      }
    })();
  }, []);

  // Quién subió cada track, para la lista desplegable del filtro — se
  // arma de los temas ya cargados en vez de pedir /perfiles aparte, así
  // solo aparecen usuarios que efectivamente subieron algo al catálogo.
  const usuarios = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const t of tracks) {
      if (!t.subido_por) continue;
      mapa.set(t.subido_por, t.perfiles?.nombre_dj || t.perfiles?.email || "(sin nombre)");
    }
    return Array.from(mapa.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [tracks]);

  const sinAcentos = (texto: string) =>
    texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const palabras = sinAcentos(busqueda.trim()).split(/\s+/).filter(Boolean);
  const tracksFiltrados = tracks.filter((t) => {
    if (filtroUsuario && t.subido_por !== filtroUsuario) return false;
    if (palabras.length === 0) return true;
    const texto = sinAcentos(
      [t.titulo, t.artista_original, t.remixer, t.generos?.nombre].filter(Boolean).join(" "),
    );
    return palabras.every((p) => texto.includes(p));
  });
  const hayFiltro = !!filtroUsuario || palabras.length > 0;

  if (cargando) return <p className="text-sm text-muted m-0">Cargando…</p>;
  if (error) return <p className="text-sm text-accent font-medium m-0">{error}</p>;

  return (
    <div className="flex flex-col gap-4">
      <ControlSubidasPanel />
      <PeaksPendientesPanel />
      <PortadaPendientesPanel />
      <VolumenPendientesPanel />

      <input
        type="search"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        placeholder="Buscar tema, artista, remixer o género"
        aria-label="Buscar en el catálogo completo"
        className="w-full max-w-md px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
      />

      <div className="flex items-center gap-2">
        <label className="text-xs font-semibold text-body">Subido por</label>
        <select
          value={filtroUsuario}
          onChange={(e) => setFiltroUsuario(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-border text-sm bg-cream-soft"
        >
          <option value="">Todos</option>
          {usuarios.map(([id, nombre]) => (
            <option key={id} value={id}>
              {nombre}
            </option>
          ))}
        </select>
        {hayFiltro && (
          <span className="text-xs text-muted">
            {tracksFiltrados.length} tema{tracksFiltrados.length === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {avisoRecorte && (
        <p className="text-sm text-accent font-medium bg-card border border-border-soft rounded-xl px-4 py-3 m-0">
          {avisoRecorte}
        </p>
      )}

      {tracksFiltrados.length === 0 && (
        <p className="text-sm text-muted m-0">No hay temas que coincidan con la búsqueda.</p>
      )}

      <div className="bg-card rounded-2xl border border-border-soft overflow-hidden">
        {tracksFiltrados.map((t) => (
          <div key={t.id} className="flex items-center gap-4 px-5 py-3 border-b border-border-soft last:border-b-0">
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-sm truncate">{t.titulo}</div>
              <div className="text-xs text-muted truncate">
                {[t.artista_original, t.remixer].filter(Boolean).join(" · ") || "—"}
              </div>
              <OndaMiniatura
                trackId={t.id}
                version={versionOnda[t.id] ?? 0}
                onClick={() => {
                  setAvisoRecorte(null);
                  setTrackParaRecortar({ id: t.id, titulo: t.titulo });
                }}
              />
            </div>
            <div className="hidden md:block text-xs text-muted w-28 shrink-0 truncate">
              {t.perfiles?.nombre_dj || t.perfiles?.email || "—"}
            </div>
            <div className="hidden sm:block text-xs text-muted w-24 shrink-0 truncate">{t.generos?.nombre || "—"}</div>
            <div className="hidden sm:block text-xs text-muted w-16 shrink-0 text-right">
              {formatearBpm(t.bpm)} bpm
            </div>
            <EstadoBadge estado={t.estado} />
            <div className="hidden sm:block text-xs text-muted w-24 shrink-0 text-right">
              {formatearFecha(t.fecha_subida)}
            </div>
            <button
              type="button"
              onClick={() => {
                setAvisoRecorte(null);
                setTrackParaRecortar({ id: t.id, titulo: t.titulo });
              }}
              className="shrink-0 text-xs font-semibold text-muted hover:text-ink px-2 py-1 rounded-lg appearance-none bg-transparent border border-border-soft cursor-pointer"
            >
              Recortar silencio
            </button>
          </div>
        ))}
      </div>

      {trackParaRecortar && (
        <ModalRecorteSilencio
          trackId={trackParaRecortar.id}
          titulo={trackParaRecortar.titulo}
          onCerrar={() => setTrackParaRecortar(null)}
          onRecortado={() => {
            const id = trackParaRecortar.id;
            olvidarOnda(id);
            setVersionOnda((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
            setAvisoRecorte(`"${trackParaRecortar.titulo}" recortado — listo.`);
          }}
        />
      )}
    </div>
  );
}

// Backfill de peaks de waveform (ver audio.py::calcular_peaks) para los
// temas que ya estaban en el catálogo antes de que existiera este
// cálculo. Procesa de a UNO (no en paralelo): cada cálculo corre ffmpeg
// en el backend, y el plan gratis de Render tiene poca memoria — varios
// a la vez competirían entre sí (mismo motivo que en otras partes del
// backend, ver app/audio.py).
function ControlSubidasPanel() {
  const { session } = useAuth();
  const [config, setConfig] = useState<ConfiguracionCatalogo | null>(null);
  // DJs marcados como excepción en Usuarios (sql/029_excepcion_subida_dj.sql).
  const [excepciones, setExcepciones] = useState<string[]>([]);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { data, error } = await supabase
        .from("configuracion_catalogo")
        .select("*")
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      setConfig(data as ConfiguracionCatalogo | null);
      // Si la columna todavía no existe, simplemente no hay excepciones.
      const { data: marcados } = await supabase
        .from("perfiles")
        .select("nombre_dj, email")
        .eq("puede_subir_excepcion", true)
        .eq("tipo_licencia", "dj")
        .neq("rol", "admin");
      setExcepciones(
        ((marcados ?? []) as Pick<Perfil, "nombre_dj" | "email">[]).map((m) => m.nombre_dj || m.email || "Sin nombre"),
      );
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function alternar() {
    if (!config) return;
    setGuardando(true);
    setError(null);
    try {
      const { error } = await supabase
        .from("configuracion_catalogo")
        .update({
          permite_subida_colaboradores: !config.permite_subida_colaboradores,
          actualizado_por: session?.user.id,
        })
        .eq("id", true);
      if (error) throw error;
      await cargar();
    } catch (e) {
      setError(mensajeErrorAmigable(e));
    } finally {
      setGuardando(false);
    }
  }

  if (cargando) return <p className="text-sm text-muted m-0">Cargando…</p>;

  const habilitado = config?.permite_subida_colaboradores ?? true;

  return (
    <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
      <div>
        <p className="font-semibold text-sm m-0">Quién puede subir temas</p>
        <p className="text-sm text-muted m-0">
          {habilitado
            ? "Cualquier suscriptor con cuenta activa puede subir temas. El catálogo se muestra como \"colaborativo\"."
            : "Las subidas quedan cerradas: solo el admin puede subir temas. El botón \"Subir Temas\" se oculta " +
              "para el resto, y si alguien intenta entrar igual, se le pide que mande el tema por el chat."}
        </p>
        {!habilitado && (
          <p className="text-xs text-muted-2 mt-1 mb-0">
            {excepciones.length > 0
              ? `Excepciones (sí pueden subir): ${excepciones.join(", ")}. Se marcan en la pestaña Usuarios.`
              : "Sin excepciones. Para dejar subir a un DJ puntual, marcá \"Puede subir (excepción)\" en la pestaña Usuarios."}
          </p>
        )}
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}

      <button
        type="button"
        onClick={alternar}
        disabled={guardando || !config}
        className={`self-start text-sm font-semibold px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60 ${
          habilitado ? "bg-ink text-cream" : "bg-accent text-white"
        }`}
      >
        {guardando
          ? "Guardando…"
          : habilitado
            ? "Cerrar subidas a suscriptores"
            : "Habilitar subidas a suscriptores"}
      </button>
    </div>
  );
}

function PeaksPendientesPanel() {
  const [pendientes, setPendientes] = useState<TrackPendientePeaks[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [progreso, setProgreso] = useState<{ hechos: number; total: number } | null>(null);
  const [fallidos, setFallidos] = useState<TrackPendientePeaks[]>([]);
  // Texto crudo del último fallo puntual — se muestra en pantalla para
  // poder diagnosticar sin tener que abrir la consola del navegador.
  const [ultimoErrorDetalle, setUltimoErrorDetalle] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { tracks } = await listarPendientesPeaks();
      setPendientes(tracks);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function handleCalcular() {
    setProcesando(true);
    setError(null);
    setFallidos([]);
    setUltimoErrorDetalle(null);
    try {
      // Pide la lista de pendientes DE NUEVO acá (no la que ya tenía la
      // pantalla, que puede estar vieja) — así, si esto se corta a mitad
      // de camino y después se vuelve a apretar el botón (con o sin
      // recargar la página antes), siempre arranca de los que todavía
      // faltan: nunca reprocesa uno que ya quedó con la onda calculada.
      const { tracks: actuales } = await listarPendientesPeaks();
      const fallidosAhora: TrackPendientePeaks[] = [];
      let fallosSeguidos = 0;
      let hechos = 0;
      const total = actuales.length;
      for (hechos = 0; hechos < total; hechos++) {
        const track = actuales[hechos];
        setProgreso({ hechos, total });
        // Pausa chica entre uno y otro — por las dudas sea algún límite
        // de ritmo (R2, Supabase) lo que cortó el lote anterior a los 50;
        // de paso le da margen a Render para no quedar siempre al límite
        // de CPU/memoria del plan gratis con ffmpeg corriendo seguido.
        if (hechos > 0) await new Promise((r) => setTimeout(r, 500));
        try {
          await calcularPeaksTrack(track.id);
          fallosSeguidos = 0;
        } catch (e) {
          fallidosAhora.push(track);
          fallosSeguidos++;
          const detalle = e instanceof ApiError ? e.message : String(e);
          setUltimoErrorDetalle(`"${track.titulo}": ${detalle}`);
          console.error(`No se pudo calcular peaks de "${track.titulo}" (${track.id}):`, e);
          // 5 fallos seguidos probablemente es el servidor caído o
          // reiniciándose, no temas puntuales con problemas — mejor
          // cortar acá con un aviso claro que seguir machacando pedidos
          // que van a seguir fallando igual.
          if (fallosSeguidos >= 5) {
            setError(
              "Se cortó después de 5 fallos seguidos (puede que el servidor esté reiniciándose) — " +
                "esperá un poco y volvé a apretar el botón, retoma de donde quedó.",
            );
            hechos++;
            break;
          }
        }
      }
      setProgreso({ hechos, total });
      setFallidos(fallidosAhora);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setProcesando(false);
      await cargar();
    }
  }

  if (cargando) return <p className="text-sm text-muted m-0">Revisando temas pendientes de onda rápida…</p>;

  // Ya está todo al día: no vale la pena ocupar lugar en pantalla con un
  // panel vacío para esto el resto del tiempo.
  if (!cargando && pendientes.length === 0 && !progreso) return null;

  return (
    <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
      <div>
        <p className="font-semibold text-sm m-0">Arranque rápido del player (peaks de waveform)</p>
        <p className="text-sm text-muted m-0">
          Temas subidos antes de este cambio que todavía no tienen la onda precalculada — sin eso,
          tardan más en arrancar a sonar. Los temas nuevos ya la calculan solos al subirlos.
        </p>
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {ultimoErrorDetalle && (
        <p className="text-xs text-muted font-mono m-0 break-words">Último fallo: {ultimoErrorDetalle}</p>
      )}

      {pendientes.length > 0 && (
        <button
          type="button"
          onClick={handleCalcular}
          disabled={procesando}
          className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
        >
          {procesando
            ? `Calculando… ${progreso?.hechos ?? 0}/${progreso?.total ?? pendientes.length}`
            : `⚡ Calcular peaks pendientes (${pendientes.length})`}
        </button>
      )}

      {!procesando && progreso && (
        <p className="text-sm text-muted m-0">
          Listo: {progreso.hechos - fallidos.length} de {progreso.total} calculados.
          {fallidos.length > 0 && ` ${fallidos.length} fallaron (${fallidos.map((f) => f.titulo).join(", ")}).`}
        </p>
      )}
    </div>
  );
}

function PortadaPendientesPanel() {
  const [pendientes, setPendientes] = useState<TrackPendientePortada[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [progreso, setProgreso] = useState<{ hechos: number; total: number } | null>(null);
  const [fallidos, setFallidos] = useState<TrackPendientePortada[]>([]);
  const [ultimoErrorDetalle, setUltimoErrorDetalle] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { tracks } = await listarPendientesPortadaGenerica();
      setPendientes(tracks);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  async function handleFijar() {
    setProcesando(true);
    setError(null);
    setFallidos([]);
    setUltimoErrorDetalle(null);
    try {
      // Mismo motivo que en PeaksPendientesPanel: pide la lista de
      // pendientes DE NUEVO acá, así si esto se corta a mitad de camino
      // y se vuelve a apretar el botón, retoma de los que faltan nada
      // más (nunca reprocesa uno que ya quedó con la genérica grabada).
      const { tracks: actuales } = await listarPendientesPortadaGenerica();
      const fallidosAhora: TrackPendientePortada[] = [];
      let fallosSeguidos = 0;
      let hechos = 0;
      const total = actuales.length;
      for (hechos = 0; hechos < total; hechos++) {
        const track = actuales[hechos];
        setProgreso({ hechos, total });
        if (hechos > 0) await new Promise((r) => setTimeout(r, 500));
        try {
          await fijarPortadaGenericaTrack(track.id);
          fallosSeguidos = 0;
        } catch (e) {
          fallidosAhora.push(track);
          fallosSeguidos++;
          const detalle = e instanceof ApiError ? e.message : String(e);
          setUltimoErrorDetalle(`"${track.titulo}": ${detalle}`);
          console.error(`No se pudo fijar la portada genérica de "${track.titulo}" (${track.id}):`, e);
          if (fallosSeguidos >= 5) {
            setError(
              "Se cortó después de 5 fallos seguidos (puede que el servidor esté reiniciándose) — " +
                "esperá un poco y volvé a apretar el botón, retoma de donde quedó.",
            );
            hechos++;
            break;
          }
        }
      }
      setProgreso({ hechos, total });
      setFallidos(fallidosAhora);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setProcesando(false);
      await cargar();
    }
  }

  if (cargando) return <p className="text-sm text-muted m-0">Revisando temas pendientes de portada…</p>;

  // Ya está todo al día: no vale la pena ocupar lugar en pantalla con un
  // panel vacío para esto el resto del tiempo.
  if (!cargando && pendientes.length === 0 && !progreso) return null;

  return (
    <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
      <div>
        <p className="font-semibold text-sm m-0">Portada de PLAYLIST grabada en el archivo</p>
        <p className="text-sm text-muted m-0">
          Temas subidos con "no mantener carátula original" antes de que esa elección también se
          grabara en el MP3 — el catálogo ya mostraba la portada genérica, pero el archivo real
          seguía con la carátula vieja. No toca temas con carátula propia guardada.
        </p>
      </div>

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {ultimoErrorDetalle && (
        <p className="text-xs text-muted font-mono m-0 break-words">Último fallo: {ultimoErrorDetalle}</p>
      )}

      {pendientes.length > 0 && (
        <button
          type="button"
          onClick={handleFijar}
          disabled={procesando}
          className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
        >
          {procesando
            ? `Grabando… ${progreso?.hechos ?? 0}/${progreso?.total ?? pendientes.length}`
            : `🖼️ Grabar portada pendiente (${pendientes.length})`}
        </button>
      )}

      {!procesando && progreso && (
        <p className="text-sm text-muted m-0">
          Listo: {progreso.hechos - fallidos.length} de {progreso.total} grabados.
          {fallidos.length > 0 && ` ${fallidos.length} fallaron (${fallidos.map((f) => f.titulo).join(", ")}).`}
        </p>
      )}
    </div>
  );
}

const SIN_GENERO = "Sin género";
// Debe coincidir con LOUDNORM_I del backend (app/audio.py).
const OBJETIVO_LUFS = -12;

type EstadoNiveladoAuto = {
  desde: string | null;
  hasta: string | null;
  corriendo: boolean;
  nivelados: number;
  fallados: number;
  pendientes: number;
  largos: number;
  actualizado: string | null;
};

function horaCorta(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const hora = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return hora;
  const fecha = d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
  return `${hora} del ${fecha}`;
}

/** Nivelado automático: el servidor nivela solo, un tema por vez, hasta la hora elegida. */
function NivelacionAutomaticaPanel() {
  const [estado, setEstado] = useState<EstadoNiveladoAuto | null>(null);
  const [horas, setHoras] = useState(2);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cargar() {
    const { data, error } = await supabase.rpc("nivelado_auto_ver", { p_objetivo: -12 });
    if (error) {
      setError(error.message);
      return;
    }
    const fila = Array.isArray(data) ? data[0] : data;
    setEstado((fila as EstadoNiveladoAuto) ?? null);
    setError(null);
  }

  useEffect(() => {
    void cargar();
    const id = window.setInterval(() => void cargar(), 30000);
    return () => window.clearInterval(id);
  }, []);

  async function iniciar() {
    setOcupado(true);
    const { error } = await supabase.rpc("nivelado_auto_iniciar", { p_horas: horas });
    setOcupado(false);
    if (error) setError(error.message);
    await cargar();
  }

  async function frenar() {
    setOcupado(true);
    const { error } = await supabase.rpc("nivelado_auto_frenar");
    setOcupado(false);
    if (error) setError(error.message);
    await cargar();
  }

  return (
    <div className="rounded-xl border border-border-soft bg-cream-soft p-3 flex flex-col gap-2">
      <p className="text-sm font-semibold m-0">Nivelado automático</p>
      <p className="text-xs text-muted m-0">
        El servidor nivela solo, un tema por vez, sin que tengas la app abierta. Mientras corre
        conviene no usar la app. Los temas de más de 20 minutos quedan afuera.
      </p>
      {estado && (
        <div className="text-sm flex flex-col gap-0.5">
          <span className="font-medium">
            {estado.corriendo ? `Nivelando hasta las ${horaCorta(estado.hasta)}` : "Frenado"}
          </span>
          {estado.desde && (
            <span>
              Desde las {horaCorta(estado.desde)}: {estado.nivelados} nivelados, {estado.fallados}{" "}
              fallaron
            </span>
          )}
          <span className="text-muted">
            Quedan {estado.pendientes} (y {estado.largos} de más de 20 min, afuera)
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {estado?.corriendo ? (
          <button
            type="button"
            className="self-start text-sm font-semibold text-ink px-4 py-2 rounded-full appearance-none bg-transparent border border-border cursor-pointer disabled:opacity-60"
            disabled={ocupado}
            onClick={() => void frenar()}
          >
            Frenar
          </button>
        ) : (
          <>
            <select
              className="px-3 py-2 rounded-lg border border-border text-sm bg-card"
              value={horas}
              onChange={(e) => setHoras(Number(e.target.value))}
              aria-label="Horas"
            >
              {[1, 2, 3, 4, 6, 8, 12].map((h) => (
                <option key={h} value={h}>
                  {h} {h === 1 ? "hora" : "horas"}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
              disabled={ocupado || (estado?.pendientes ?? 0) === 0}
              onClick={() => void iniciar()}
            >
              Nivelar solo
            </button>
          </>
        )}
      </div>
      {error && <p className="text-xs text-accent font-medium m-0">{error}</p>}
    </div>
  );
}

function VolumenPendientesPanel() {
  const [pendientes, setPendientes] = useState<TrackPendienteVolumen[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [progreso, setProgreso] = useState<{ hechos: number; total: number } | null>(null);
  const [fallidos, setFallidos] = useState<TrackPendienteVolumen[]>([]);
  // Qué corrigió la ecualización automática en cada tema de la última
  // tanda (lo devuelve el backend), para saber qué escuchar al probar.
  const [ecualizados, setEcualizados] = useState<{ id: string; titulo: string; ecualizacion: string }[]>([]);
  // Temas ya nivelados al objetivo actual, para escucharlos rápido desde
  // un desplegable (pedido de Edgar del 15/12/2026). Los nivelados en esta
  // sesión van primero (no hay fecha de nivelado guardada en la base).
  const [nivelados, setNivelados] = useState<TrackPendienteVolumen[]>([]);
  const [verNivelados, setVerNivelados] = useState(false);
  const [busquedaNivelados, setBusquedaNivelados] = useState("");
  const [niveladosEnSesion, setNiveladosEnSesion] = useState<string[]>([]);
  const [generoFiltro, setGeneroFiltro] = useState("");
  const [ultimoErrorDetalle, setUltimoErrorDetalle] = useState<string | null>(null);
  // Con catálogos grandes (cientos de temas pendientes), tirar el botón
  // "procesar todo" de una podía tardar horas en el plan gratis de
  // Render — y si se cortaba a mitad de camino, no había forma de elegir
  // por dónde retomar. Ahora se elige a mano qué tandas procesar (por
  // ejemplo, buscando por título y tildando esos) en vez de ir siempre
  // por el total pendiente en orden.
  const [busqueda, setBusqueda] = useState("");
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  // Wake Lock: mientras está procesando, evita que el celular/compu
  // bloquee la pantalla solo por inactividad (nadie está tocando nada,
  // solo mirando el progreso) — eso fue justo lo que cortó una tanda a
  // los 8 temas: al bloquearse la pantalla, Android termina suspendiendo
  // la pestaña y el loop de acá se frena sin ningún error que mostrar.
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  // Escucha previa de cada tema pendiente (pedido de Edgar, 14/12/2026),
  // para oír cómo suena antes de nivelarlo. Un solo <audio> para todo el
  // panel, así nunca suenan dos a la vez, y no cuenta como descarga.
  const audioPreviaRef = useRef<HTMLAudioElement | null>(null);
  const [previaId, setPreviaId] = useState<string | null>(null);
  const [previaCargando, setPreviaCargando] = useState(false);
  const [previaSonando, setPreviaSonando] = useState(false);
  const [previaPos, setPreviaPos] = useState(0);
  const [previaDur, setPreviaDur] = useState(0);
  const [previaError, setPreviaError] = useState<string | null>(null);
  const player = usePlayer();

  useEffect(() => {
    return () => {
      const a = audioPreviaRef.current;
      if (a) {
        a.pause();
        a.removeAttribute("src");
        a.load();
      }
    };
  }, []);

  function audioPrevia(): HTMLAudioElement {
    if (!audioPreviaRef.current) {
      const a = new Audio();
      a.preload = "auto";
      a.addEventListener("timeupdate", () => setPreviaPos(a.currentTime));
      a.addEventListener("loadedmetadata", () => setPreviaDur(Number.isFinite(a.duration) ? a.duration : 0));
      a.addEventListener("play", () => setPreviaSonando(true));
      a.addEventListener("pause", () => setPreviaSonando(false));
      a.addEventListener("ended", () => setPreviaSonando(false));
      audioPreviaRef.current = a;
    }
    return audioPreviaRef.current;
  }

  async function togglePrevia(track: TrackPendienteVolumen) {
    const a = audioPrevia();
    setPreviaError(null);
    if (previaId === track.id && a.src) {
      if (a.paused) {
        if (player.estado === "sonando") player.togglePlay();
        a.play().catch(() => setPreviaError("No se pudo reproducir este tema."));
      } else {
        a.pause();
      }
      return;
    }
    a.pause();
    setPreviaId(track.id);
    setPreviaPos(0);
    setPreviaDur(0);
    setPreviaCargando(true);
    try {
      const { url } = await obtenerUrlDescarga(track.id, false);
      a.src = url;
      if (player.estado === "sonando") player.togglePlay();
      await a.play();
    } catch (e) {
      setPreviaError(e instanceof ApiError ? e.message : "No se pudo reproducir este tema.");
    } finally {
      setPreviaCargando(false);
    }
  }

  function detenerPrevia() {
    const a = audioPreviaRef.current;
    if (a) {
      a.pause();
      a.removeAttribute("src");
      a.load();
    }
    setPreviaId(null);
    setPreviaSonando(false);
  }

  async function pedirWakeLock() {
    try {
      if ("wakeLock" in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {
      // No soportado en este navegador, o la pestaña no está visible en
      // este momento — no es motivo para frenar el backfill en sí, es
      // solo una comodidad extra.
    }
  }

  function soltarWakeLock() {
    wakeLockRef.current?.release().catch(() => {});
    wakeLockRef.current = null;
  }

  useEffect(() => {
    // El wake lock se suelta solo apenas la pestaña deja de estar
    // visible (por diseño del navegador) — si se vuelve a ver mientras
    // el backfill sigue corriendo, hay que pedirlo de nuevo.
    function alCambiarVisibilidad() {
      if (document.visibilityState === "visible" && procesando) pedirWakeLock();
    }
    document.addEventListener("visibilitychange", alCambiarVisibilidad);
    return () => document.removeEventListener("visibilitychange", alCambiarVisibilidad);
  }, [procesando]);

  useEffect(() => {
    cargar();
  }, []);

  async function cargarNivelados() {
    try {
      const filas = await traerTodasLasFilas<{
        id: string;
        titulo: string;
        artista_original: string | null;
        remixer: string | null;
        generos: { nombre: string } | { nombre: string }[] | null;
      }>((desde, hasta) =>
        supabase
          .from("tracks")
          .select("id, titulo, artista_original, remixer, generos(nombre)")
          .eq("estado", "activo")
          .eq("loudness_lufs", OBJETIVO_LUFS)
          .order("titulo")
          .order("id")
          .range(desde, hasta),
      );
      setNivelados(
        filas.map((f) => ({
          id: f.id,
          titulo: f.titulo,
          artista_original: f.artista_original,
          remixer: f.remixer,
          genero: (Array.isArray(f.generos) ? f.generos[0]?.nombre : f.generos?.nombre) ?? null,
        })),
      );
    } catch (e) {
      console.error("No se pudieron cargar los temas ya nivelados:", e);
    }
  }

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      const { tracks } = await listarPendientesVolumen();
      setPendientes(tracks);
      cargarNivelados();
      // Saca de la selección cualquier id que ya no esté pendiente (se
      // niveló en esta misma tanda, o en otra pestaña/sesión).
      const idsVigentes = new Set(tracks.map((t) => t.id));
      setSeleccion((prev) => new Set([...prev].filter((id) => idsVigentes.has(id))));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  // Géneros presentes entre los pendientes, con cuántos temas tiene cada
  // uno, para elegir tandas por género (pedido de Edgar del 15/12/2026).
  const generosPendientes = useMemo(() => {
    const cuenta = new Map<string, number>();
    for (const t of pendientes) {
      const g = t.genero || SIN_GENERO;
      cuenta.set(g, (cuenta.get(g) ?? 0) + 1);
    }
    return [...cuenta.entries()].sort((a, b) =>
      a[0] === SIN_GENERO ? 1 : b[0] === SIN_GENERO ? -1 : a[0].localeCompare(b[0], "es"),
    );
  }, [pendientes]);

  const niveladosVisibles = useMemo(() => {
    const q = busquedaNivelados.trim().toLowerCase();
    const orden = new Map(niveladosEnSesion.map((id, i) => [id, i]));
    return nivelados
      .filter(
        (t) =>
          !q ||
          [t.titulo, t.artista_original, t.remixer, t.genero].filter(Boolean).join(" ").toLowerCase().includes(q),
      )
      .sort((a, b) => (orden.get(a.id) ?? Infinity) - (orden.get(b.id) ?? Infinity));
  }, [nivelados, busquedaNivelados, niveladosEnSesion]);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return pendientes.filter(
      (t) =>
        (!generoFiltro || (t.genero || SIN_GENERO) === generoFiltro) &&
        (!q || [t.titulo, t.artista_original, t.remixer].filter(Boolean).join(" ").toLowerCase().includes(q)),
    );
  }, [pendientes, busqueda, generoFiltro]);

  const todosFiltradosSeleccionados = filtrados.length > 0 && filtrados.every((t) => seleccion.has(t.id));

  function toggleUno(id: string) {
    setSeleccion((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleTodosFiltrados() {
    setSeleccion((prev) => {
      const next = new Set(prev);
      if (todosFiltradosSeleccionados) {
        filtrados.forEach((t) => next.delete(t.id));
      } else {
        filtrados.forEach((t) => next.add(t.id));
      }
      return next;
    });
  }

  async function handleNivelar() {
    const aProcesar = pendientes.filter((t) => seleccion.has(t.id));
    if (aProcesar.length === 0) return;
    setProcesando(true);
    setError(null);
    setFallidos([]);
    setEcualizados([]);
    setUltimoErrorDetalle(null);
    detenerPrevia();
    await pedirWakeLock();
    try {
      const fallidosAhora: TrackPendienteVolumen[] = [];
      let fallosSeguidos = 0;
      let hechos = 0;
      const total = aProcesar.length;
      for (hechos = 0; hechos < total; hechos++) {
        const track = aProcesar[hechos];
        setProgreso({ hechos, total });
        // Acá cada tema de por sí tarda más que en peaks/portada (baja
        // de R2, reencodea el audio entero, vuelve a subir) — la pausa
        // es la misma igual, le da margen a Render entre una corrida de
        // ffmpeg y la siguiente en el plan gratis.
        if (hechos > 0) await new Promise((r) => setTimeout(r, 500));
        try {
          const respuesta = await nivelarVolumenTrack(track.id);
          const ecualizacion = (respuesta as { ecualizacion?: string | null } | null)?.ecualizacion;
          if (ecualizacion) setEcualizados((prev) => [...prev, { id: track.id, titulo: track.titulo, ecualizacion }]);
          setNiveladosEnSesion((prev) => [track.id, ...prev.filter((x) => x !== track.id)]);
          // Lo saca de la selección apenas termina — si esto se corta a
          // mitad de camino, lo que queda tildado es justo lo que falta.
          setSeleccion((prev) => {
            const next = new Set(prev);
            next.delete(track.id);
            return next;
          });
          fallosSeguidos = 0;
        } catch (e) {
          fallidosAhora.push(track);
          fallosSeguidos++;
          const detalle = e instanceof ApiError ? e.message : String(e);
          setUltimoErrorDetalle(`"${track.titulo}": ${detalle}`);
          console.error(`No se pudo nivelar el volumen de "${track.titulo}" (${track.id}):`, e);
          if (fallosSeguidos >= 5) {
            setError(
              "Se cortó después de 5 fallos seguidos (puede que el servidor esté reiniciándose) — " +
                "esperá un poco y volvé a apretar el botón, retoma de los que quedaron tildados.",
            );
            hechos++;
            break;
          }
        }
      }
      setProgreso({ hechos, total });
      setFallidos(fallidosAhora);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      soltarWakeLock();
      setProcesando(false);
      await cargar();
    }
  }

  if (cargando) return <p className="text-sm text-muted m-0">Revisando temas pendientes de nivelado de volumen…</p>;

  // Ya está todo al día: no vale la pena ocupar lugar en pantalla con un
  // panel vacío para esto el resto del tiempo.
  if (!cargando && pendientes.length === 0 && nivelados.length === 0 && !progreso) return null;

  // Una fila con ▶/❚❚ y su barra de reproducción; con `seleccionable` lleva
  // además la casilla para elegirla en la tanda.
  function filaTema(track: TrackPendienteVolumen, seleccionable: boolean, detalle?: string) {
    const esPrevia = previaId === track.id;
    const cargandoEsta = esPrevia && previaCargando;
    const sonandoEsta = esPrevia && previaSonando;
    const textos = (
      <span className="flex flex-col min-w-0">
        <span className="truncate">{track.titulo}</span>
        {(track.artista_original || track.remixer) && (
          <span className="text-xs text-muted truncate">
            {[track.artista_original, track.remixer && `Remix: ${track.remixer}`].filter(Boolean).join(" · ")}
          </span>
        )}
        {detalle && <span className="text-xs text-muted-2 truncate">{detalle}</span>}
      </span>
    );
    return (
      <div key={track.id} className="flex flex-col">
        <div className="flex items-center gap-2 text-sm px-3 py-1.5 hover:bg-cream-soft">
          <button
            type="button"
            onClick={() => togglePrevia(track)}
            disabled={procesando}
            aria-label={sonandoEsta ? `Pausar ${track.titulo}` : `Escuchar ${track.titulo}`}
            title={sonandoEsta ? "Pausar" : "Escuchar"}
            className="shrink-0 w-8 h-8 rounded-full bg-ink text-cream flex items-center justify-center appearance-none border-none cursor-pointer disabled:opacity-60 text-xs"
          >
            {cargandoEsta ? "…" : sonandoEsta ? "❚❚" : "▶"}
          </button>
          {seleccionable ? (
            <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer select-none py-1">
              <input
                type="checkbox"
                checked={seleccion.has(track.id)}
                onChange={() => toggleUno(track.id)}
                disabled={procesando}
                className="w-4 h-4 accent-accent shrink-0"
              />
              {textos}
              {!generoFiltro && track.genero && (
                <span className="ml-auto shrink-0 text-xs text-muted truncate max-w-[40%]">{track.genero}</span>
              )}
            </label>
          ) : (
            <div className="flex items-center gap-2 min-w-0 flex-1 py-1">
              {textos}
              {track.genero && (
                <span className="ml-auto shrink-0 text-xs text-muted truncate max-w-[40%]">{track.genero}</span>
              )}
            </div>
          )}
        </div>
        {esPrevia && !previaCargando && (
          <div className="flex items-center gap-2 px-3 pb-2 text-xs text-muted">
            <span className="w-10 text-right tabular-nums">{formatearDuracion(Math.floor(previaPos))}</span>
            <input
              type="range"
              min={0}
              max={previaDur || 0}
              step={1}
              value={Math.min(previaPos, previaDur || 0)}
              onChange={(e) => {
                const a = audioPreviaRef.current;
                const v = Number(e.target.value);
                if (a) a.currentTime = v;
                setPreviaPos(v);
              }}
              aria-label={`Posición de ${track.titulo}`}
              className="flex-1 min-w-0 accent-accent"
            />
            <span className="w-10 tabular-nums">{previaDur ? formatearDuracion(Math.floor(previaDur)) : "—"}</span>
            <button
              type="button"
              onClick={detenerPrevia}
              className="shrink-0 text-xs font-semibold text-muted hover:text-ink px-2 py-0.5 rounded-lg appearance-none bg-transparent border border-border-soft cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        )}
      </div>
    );
  }

  const eqPorId = new Map(ecualizados.map((e) => [e.id, e.ecualizacion]));

  return (
    <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
      <div>
        <p className="font-semibold text-sm m-0">Nivelado de volumen (−12 LUFS)</p>
        <p className="text-sm text-muted m-0">
          Temas que todavía no están al volumen elegido (−12 LUFS): los que nunca se nivelaron y los
          que se nivelaron antes a otro nivel (−14, −9 o −8,8). Cada uno se baja, se reencoda a MP3 320 ya nivelado
          y se vuelve a subir. De paso se ecualiza levemente: si sobran o faltan graves, medios o agudos al lado del tema de
          referencia, se corrige como mucho 2 dB. Tarda bastante más por tema que los otros backfills, así que con un
          catálogo grande conviene elegir tandas en vez de procesar todo de una. Los temas nuevos ya
          se nivelan solos al subirlos. Mientras está nivelando, trata de evitar que la pantalla se
          bloquee sola por inactividad (si el navegador lo permite) — igual conviene no cambiar de
          app ni apagar la pantalla a mano mientras corre.
        </p>
      </div>

      <NivelacionAutomaticaPanel />

      {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      {ultimoErrorDetalle && (
        <p className="text-xs text-muted font-mono m-0 break-words">Último fallo: {ultimoErrorDetalle}</p>
      )}

      {pendientes.length > 0 && (
        <>
          <select
            value={generoFiltro}
            onChange={(e) => setGeneroFiltro(e.target.value)}
            disabled={procesando}
            aria-label="Género"
            className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft disabled:opacity-60"
          >
            <option value="">Todos los géneros ({pendientes.length})</option>
            {generosPendientes.map(([g, n]) => (
              <option key={g} value={g}>
                {g} ({n})
              </option>
            ))}
          </select>

          <input
            type="text"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por título, artista o remixer…"
            disabled={procesando}
            className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft disabled:opacity-60"
          />

          <label className="flex items-center gap-2 text-sm text-muted cursor-pointer select-none w-fit">
            <input
              type="checkbox"
              checked={todosFiltradosSeleccionados}
              onChange={toggleTodosFiltrados}
              disabled={procesando}
              className="w-4 h-4 accent-accent shrink-0"
            />
            <span>
              Seleccionar los {filtrados.length} que se ven
              {generoFiltro && <span className="text-muted-2"> de {generoFiltro}</span>}
              {busqueda && <span className="text-muted-2"> (filtrados por "{busqueda}")</span>}
            </span>
          </label>

          {previaError && <p className="text-sm text-accent font-medium m-0">{previaError}</p>}

          <div className="max-h-80 overflow-y-auto flex flex-col border border-border-soft rounded-xl divide-y divide-border-soft">
            {filtrados.map((track) => filaTema(track, true))}
            {filtrados.length === 0 && (
              <p className="text-sm text-muted m-0 px-3 py-2">No hay pendientes con ese género o esa búsqueda.</p>
            )}
          </div>

          <button
            type="button"
            onClick={handleNivelar}
            disabled={procesando || seleccion.size === 0}
            className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
          >
            {procesando
              ? `Nivelando… ${progreso?.hechos ?? 0}/${progreso?.total ?? seleccion.size}`
              : `🔊 Nivelar seleccionados (${seleccion.size})`}
          </button>
        </>
      )}

      {!procesando && progreso && (
        <p className="text-sm text-muted m-0">
          Listo: {progreso.hechos - fallidos.length} de {progreso.total} nivelados.
          {fallidos.length > 0 && ` ${fallidos.length} fallaron (${fallidos.map((f) => f.titulo).join(", ")}).`}
        </p>
      )}

      {!procesando && ecualizados.length > 0 && (
        <div className="text-sm m-0">
          <p className="font-semibold m-0">Ecualización aplicada</p>
          <ul className="m-0 pl-5 text-muted">
            {ecualizados.map((e, i) => (
              <li key={i}>
                {e.titulo}: {e.ecualizacion}
              </li>
            ))}
          </ul>
        </div>
      )}

      {nivelados.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border-soft pt-3">
          <button
            type="button"
            onClick={() => setVerNivelados((v) => !v)}
            aria-expanded={verNivelados}
            className="self-start text-sm font-semibold text-ink appearance-none bg-transparent border-none p-0 cursor-pointer"
          >
            {verNivelados ? "▾" : "▸"} Ya nivelados ({nivelados.length})
          </button>
          {verNivelados && (
            <>
              <input
                type="text"
                value={busquedaNivelados}
                onChange={(e) => setBusquedaNivelados(e.target.value)}
                placeholder="Buscar por título, artista, remixer o género…"
                className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft"
              />
              <div className="max-h-80 overflow-y-auto flex flex-col border border-border-soft rounded-xl divide-y divide-border-soft">
                {niveladosVisibles.map((track) =>
                  filaTema(
                    track,
                    false,
                    eqPorId.has(track.id) ? `Ecualización: ${eqPorId.get(track.id)}` : undefined,
                  ),
                )}
                {niveladosVisibles.length === 0 && (
                  <p className="text-sm text-muted m-0 px-3 py-2">No hay nivelados que coincidan con esa búsqueda.</p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function EstadoBadge({ estado }: { estado: EstadoTrack }) {
  const estilos: Record<EstadoTrack, string> = {
    activo: "bg-accent-lime text-ink-fixed",
    duplicado_sospechoso: "bg-accent/10 text-accent",
    eliminado: "bg-border text-muted",
  };
  return (
    <span className={`shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full ${estilos[estado]}`}>{estado}</span>
  );
}

// ============================================================
// SUSCRIPCIÓN (precio/CBU + revisión de transferencias manuales)
// ============================================================

interface PagoPendiente extends Pago {
  perfiles: {
    nombre_dj: string | null;
    email: string | null;
    tipo_licencia: TipoLicencia;
    tipo_licencia_solicitada: TipoLicencia | null;
  } | null;
}

function SuscripcionAdminTab() {
  const { session } = useAuth();

  const [config, setConfig] = useState<ConfiguracionSuscripcion | null>(null);
  const [edicion, setEdicion] = useState<ConfiguracionSuscripcionUpdate>({});
  const [cargandoConfig, setCargandoConfig] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [errorConfig, setErrorConfig] = useState<string | null>(null);

  const [pendientes, setPendientes] = useState<PagoPendiente[]>([]);
  const [cargandoPendientes, setCargandoPendientes] = useState(true);
  const [errorPendientes, setErrorPendientes] = useState<string | null>(null);
  const [ocupadoId, setOcupadoId] = useState<string | null>(null);

  useEffect(() => {
    cargarConfig();
    cargarPendientes();
  }, []);

  async function cargarConfig() {
    setCargandoConfig(true);
    setErrorConfig(null);
    try {
      const { data, error } = await supabase
        .from("configuracion_suscripcion")
        .select("*")
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      const fila = data as ConfiguracionSuscripcion | null;
      setConfig(fila);
      setEdicion(fila ?? {});
    } catch (e) {
      setErrorConfig(mensajeErrorAmigable(e));
    } finally {
      setCargandoConfig(false);
    }
  }

  async function cargarPendientes() {
    setCargandoPendientes(true);
    setErrorPendientes(null);
    try {
      const { data, error } = await supabase
        .from("pagos")
        .select("*, perfiles(nombre_dj, email, tipo_licencia, tipo_licencia_solicitada)")
        .eq("tipo", "manual")
        .eq("estado", "pendiente")
        .order("fecha");
      if (error) throw error;
      setPendientes((data ?? []) as unknown as PagoPendiente[]);
    } catch (e) {
      setErrorPendientes(mensajeErrorAmigable(e));
    } finally {
      setCargandoPendientes(false);
    }
  }

  const huboCambios =
    config != null &&
    (Object.keys(edicion) as (keyof ConfiguracionSuscripcionUpdate)[]).some(
      (k) => edicion[k] !== config[k],
    );

  async function guardarConfig() {
    setGuardando(true);
    setErrorConfig(null);
    try {
      const { error } = await supabase
        .from("configuracion_suscripcion")
        .update({ ...edicion, actualizado_por: session?.user.id })
        .eq("id", true);
      if (error) throw error;
      await cargarConfig();
    } catch (e) {
      setErrorConfig(mensajeErrorAmigable(e));
    } finally {
      setGuardando(false);
    }
  }

  async function handleAprobar(p: PagoPendiente) {
    setOcupadoId(p.id);
    setErrorPendientes(null);
    try {
      const { error: errorPago } = await supabase
        .from("pagos")
        .update({ estado: "aprobado", confirmado_por: session?.user.id })
        .eq("id", p.id);
      if (errorPago) throw errorPago;

      if (p.usuario_id) {
        // Si el usuario pidió una licencia (tipo_licencia_solicitada,
        // elegida en su página de Suscripción — ver
        // sql/022_precios_por_licencia.sql), se la otorgamos acá al
        // activar; si nunca eligió nada, se deja tipo_licencia como
        // estaba. El admin siempre puede corregirla después en Usuarios.
        const actualizacion: { estado_suscripcion: "activo"; tipo_licencia?: TipoLicencia } = {
          estado_suscripcion: "activo",
        };
        if (p.perfiles?.tipo_licencia_solicitada) {
          actualizacion.tipo_licencia = p.perfiles.tipo_licencia_solicitada;
        }
        const { error: errorPerfil } = await supabase
          .from("perfiles")
          .update(actualizacion)
          .eq("id", p.usuario_id);
        if (errorPerfil) throw errorPerfil;
      }

      setPendientes((prev) => prev.filter((x) => x.id !== p.id));
    } catch (e) {
      setErrorPendientes(mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
    }
  }

  async function handleRechazar(p: PagoPendiente) {
    setOcupadoId(p.id);
    setErrorPendientes(null);
    try {
      const { error } = await supabase
        .from("pagos")
        .update({ estado: "rechazado", confirmado_por: session?.user.id })
        .eq("id", p.id);
      if (error) throw error;
      setPendientes((prev) => prev.filter((x) => x.id !== p.id));
    } catch (e) {
      setErrorPendientes(mensajeErrorAmigable(e));
    } finally {
      setOcupadoId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6 max-w-2xl">
      <section className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-4">
        <h2 className="font-display font-bold text-lg m-0">Precio y datos de cobro</h2>
        {cargandoConfig && <p className="text-sm text-muted m-0">Cargando…</p>}
        {errorConfig && <p className="text-sm text-accent font-medium m-0">{errorConfig}</p>}

        {config && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Campo etiqueta="Precio mensual — Simple (solo escucha)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={edicion.precio_mensual_simple ?? ""}
                  onChange={(e) =>
                    setEdicion((prev) => ({ ...prev, precio_mensual_simple: Number(e.target.value) }))
                  }
                  className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft w-full"
                />
              </Campo>
              <Campo etiqueta="Precio mensual — DJ (con descarga y carga)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={edicion.precio_mensual_dj ?? ""}
                  onChange={(e) =>
                    setEdicion((prev) => ({ ...prev, precio_mensual_dj: Number(e.target.value) }))
                  }
                  className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft w-full"
                />
              </Campo>
              <Campo etiqueta="Moneda">
                <input
                  type="text"
                  value={edicion.moneda ?? ""}
                  onChange={(e) => setEdicion((prev) => ({ ...prev, moneda: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft w-full"
                />
              </Campo>
              <Campo etiqueta="CBU/CVU">
                <input
                  type="text"
                  value={edicion.cbu_cvu ?? ""}
                  onChange={(e) => setEdicion((prev) => ({ ...prev, cbu_cvu: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft w-full"
                />
              </Campo>
              <Campo etiqueta="Alias">
                <input
                  type="text"
                  value={edicion.alias_cbu ?? ""}
                  onChange={(e) => setEdicion((prev) => ({ ...prev, alias_cbu: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft w-full"
                />
              </Campo>
              <Campo etiqueta="Titular de la cuenta">
                <input
                  type="text"
                  value={edicion.titular_cuenta ?? ""}
                  onChange={(e) => setEdicion((prev) => ({ ...prev, titular_cuenta: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-border text-sm bg-cream-soft w-full"
                />
              </Campo>
            </div>

            <label className="flex items-center gap-3 text-sm font-medium cursor-pointer">
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(edicion.mp_habilitado)}
                onClick={() =>
                  setEdicion((prev) => ({ ...prev, mp_habilitado: !prev.mp_habilitado }))
                }
                className={`relative w-10 h-6 rounded-full transition-colors appearance-none border-none cursor-pointer shrink-0 ${
                  edicion.mp_habilitado ? "bg-accent-lime" : "bg-border"
                }`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    edicion.mp_habilitado ? "translate-x-[18px]" : "translate-x-0.5"
                  }`}
                />
              </button>
              Habilitar pago automático con Mercado Pago
            </label>

            {!edicion.mp_habilitado && (
              <p className="text-xs text-muted-2 m-0">
                Mientras esto esté apagado, los miembros solo van a ver la opción de transferencia
                manual en la página de Suscripción.
              </p>
            )}

            {huboCambios && (
              <button
                type="button"
                onClick={guardarConfig}
                disabled={guardando}
                className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
              >
                {guardando ? "Guardando…" : "Guardar cambios"}
              </button>
            )}
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-display font-bold text-lg m-0">Transferencias pendientes de revisión</h2>
        {cargandoPendientes && <p className="text-sm text-muted m-0">Cargando…</p>}
        {errorPendientes && <p className="text-sm text-accent font-medium m-0">{errorPendientes}</p>}
        {!cargandoPendientes && pendientes.length === 0 && !errorPendientes && (
          <p className="text-sm text-muted m-0">No hay avisos pendientes.</p>
        )}

        {pendientes.map((p) => (
          <div key={p.id} className="bg-card rounded-2xl border border-border-soft p-4 flex flex-wrap items-center gap-4">
            <div className="min-w-[160px] flex-1">
              <div className="font-semibold text-sm">{p.perfiles?.nombre_dj || p.perfiles?.email || "—"}</div>
              {p.comentario && <div className="text-xs text-muted">{p.comentario}</div>}
              <div className="text-xs text-muted-2">{formatearFecha(p.fecha)}</div>
            </div>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-cream-soft border border-border-soft shrink-0">
              {p.perfiles?.tipo_licencia_solicitada
                ? `Pidió: ${p.perfiles.tipo_licencia_solicitada === "dj" ? "DJ" : "Simple"}`
                : "No eligió licencia"}
            </span>
            {config && (
              <span className="text-sm font-semibold shrink-0">
                {formatearMonto(
                  (p.perfiles?.tipo_licencia_solicitada ?? p.perfiles?.tipo_licencia) === "dj"
                    ? config.precio_mensual_dj
                    : config.precio_mensual_simple,
                  config.moneda,
                )}
              </span>
            )}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleAprobar(p)}
                disabled={ocupadoId === p.id}
                className="text-sm font-semibold bg-accent-lime text-ink-fixed px-4 py-1.5 rounded-full appearance-none border-none cursor-pointer disabled:opacity-60"
              >
                {ocupadoId === p.id ? "…" : "Aprobar"}
              </button>
              <button
                type="button"
                onClick={() => handleRechazar(p)}
                disabled={ocupadoId === p.id}
                className="text-sm font-semibold text-accent appearance-none bg-transparent border-none cursor-pointer disabled:opacity-60"
              >
                Rechazar
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

function Campo({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted">
      {etiqueta}
      {children}
    </label>
  );
}

// ============================================================
// USO Y COSTOS (balance de Cloudflare R2)
// ============================================================

function UsoTab() {
  return (
    <div className="max-w-2xl flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h3 className="text-base font-semibold m-0">Cloudflare R2 (archivos subidos)</h3>
        <SeccionCloudflare />
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="text-base font-semibold m-0">Render (ancho de banda del backend)</h3>
        <SeccionRender />
      </section>
    </div>
  );
}

function SeccionCloudflare() {
  const [balance, setBalance] = useState<BalanceCloudflare | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      setBalance(await obtenerBalanceCloudflare());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  if (cargando) return <p className="text-sm text-muted m-0">Cargando…</p>;
  if (error) return <p className="text-sm text-accent font-medium m-0">{error}</p>;
  if (!balance) return null;

  if (!balance.configurado) {
    return (
      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-4">
        <p className="text-sm font-semibold m-0">{balance.mensaje}</p>
        <p className="text-sm text-muted m-0">
          Para que este panel pueda leer los números reales de Cloudflare (storage, lecturas,
          escrituras y costo), hace falta un token de solo lectura — tres pasos:
        </p>
        <ol className="text-sm text-muted m-0 pl-5 flex flex-col gap-1.5 list-decimal">
          <li>
            En{" "}
            <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer" className="text-ink underline">
              dash.cloudflare.com → Mi perfil → API Tokens
            </a>
            , tocá <strong>Create Token → Create Custom Token</strong>.
          </li>
          <li>
            Le ponés un nombre (ej. "PLAYLIST - solo lectura") y en Permisos elegís{" "}
            <strong>Account → Account Analytics → Read</strong> — nada más, no necesita poder
            escribir ni borrar nada.
          </li>
          <li>
            En Account Resources dejás <strong>Include → tu cuenta</strong>, creás el token y
            copiás el valor (solo se muestra esa vez).
          </li>
          <li>
            En Render, en el servicio <strong>clubpack-api → Environment</strong>, agregás una
            variable nueva: Key <code className="bg-cream px-1 rounded">CLOUDFLARE_API_TOKEN</code>
            , Value el token que copiaste, y guardás — Render vuelve a desplegar solo.
          </li>
        </ol>
        <button
          type="button"
          onClick={cargar}
          className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer"
        >
          Ya lo configuré, volver a intentar
        </button>
      </div>
    );
  }

  const costoTotal = balance.costo_total_usd ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-muted m-0">
          Período en curso: {balance.periodo_desde} – {balance.periodo_hasta}
        </p>
        <p className="text-sm font-semibold m-0">
          Costo estimado del mes: <span className="text-base">USD {costoTotal.toFixed(2)}</span>
        </p>
      </div>

      {balance.storage && (
        <TarjetaUso
          etiqueta="Storage (todo lo guardado)"
          item={balance.storage}
          unidad="GB"
          decimales={2}
          tarifaExcedente="USD 0,015 / GB excedente"
        />
      )}
      {balance.operaciones_a && (
        <TarjetaUso
          etiqueta="Subidas y otras escrituras (Clase A)"
          item={balance.operaciones_a}
          unidad="operaciones"
          decimales={0}
          tarifaExcedente="USD 4,50 / millón excedente"
        />
      )}
      {balance.operaciones_b && (
        <TarjetaUso
          etiqueta="Escuchas y descargas (Clase B)"
          item={balance.operaciones_b}
          unidad="operaciones"
          decimales={0}
          tarifaExcedente="USD 0,36 / millón excedente"
        />
      )}

      <p className="text-xs text-muted-2 m-0">
        El tráfico de salida (los bytes de audio en sí, al escuchar o descargar) no tiene costo en
        R2 — por eso no aparece como límite acá. Los números se actualizan cada pocos minutos, no
        al instante.
      </p>
    </div>
  );
}

const CLAVE_NOTA_PAGO_RENDER = "clubpack.admin.notaPagoRender";

function SeccionRender() {
  const [balance, setBalance] = useState<BalanceRender | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nota, setNota] = useState("");
  const [notaGuardada, setNotaGuardada] = useState(false);

  useEffect(() => {
    cargar();
    try {
      setNota(localStorage.getItem(CLAVE_NOTA_PAGO_RENDER) ?? "");
    } catch {
      // Privado/bloqueado: la nota simplemente no persiste, no rompe nada.
    }
  }, []);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      setBalance(await obtenerBalanceRender());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
    } finally {
      setCargando(false);
    }
  }

  function guardarNota(valor: string) {
    setNota(valor);
    setNotaGuardada(false);
    try {
      if (valor.trim()) localStorage.setItem(CLAVE_NOTA_PAGO_RENDER, valor);
      else localStorage.removeItem(CLAVE_NOTA_PAGO_RENDER);
      setNotaGuardada(true);
    } catch {
      // Privado/bloqueado: no se pudo guardar, seguimos sin romper la pantalla.
    }
  }

  if (cargando) return <p className="text-sm text-muted m-0">Cargando…</p>;
  if (error) return <p className="text-sm text-accent font-medium m-0">{error}</p>;
  if (!balance) return null;

  if (!balance.configurado) {
    return (
      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-4">
        <p className="text-sm font-semibold m-0">{balance.mensaje}</p>
        <ol className="text-sm text-muted m-0 pl-5 flex flex-col gap-1.5 list-decimal">
          <li>
            En{" "}
            <a href="https://dashboard.render.com/settings#api-keys" target="_blank" rel="noreferrer" className="text-ink underline">
              Render → Account Settings → API Keys
            </a>
            , tocá <strong>Create API key</strong> y copiá el valor (solo se muestra esa vez).
          </li>
          <li>
            Andá al servicio <strong>clubpack-api</strong> y copiá su Service ID de la URL del
            dashboard (empieza con <code className="bg-cream px-1 rounded">srv-</code>).
          </li>
          <li>
            En el grupo de variables de entorno del backend, agregá{" "}
            <code className="bg-cream px-1 rounded">RENDER_API_KEY</code> y{" "}
            <code className="bg-cream px-1 rounded">RENDER_SERVICE_ID</code> con esos dos valores,
            y guardá — Render vuelve a desplegar solo.
          </li>
        </ol>
        <button
          type="button"
          onClick={cargar}
          className="self-start text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full appearance-none border-none cursor-pointer"
        >
          Ya lo configuré, volver a intentar
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted m-0">
        Período en curso: {balance.periodo_desde} – {balance.periodo_hasta}
      </p>

      {balance.bandwidth && (
        <TarjetaUso
          etiqueta="Ancho de banda de salida"
          item={balance.bandwidth}
          unidad="GB"
          decimales={2}
          tarifaExcedente="USD 0,15 / GB excedente"
        />
      )}

      <p className="text-xs text-muted-2 m-0">
        Este número es de Render, no de PLAYLIST — el plan gratis (Hobby) incluye 5 GB de ancho de
        banda de salida por mes, compartido entre todos los servicios de tu cuenta de Render; al
        superarlo, Render empieza a cobrar. Se actualiza cada pocos minutos.
      </p>

      <div className="bg-card rounded-2xl border border-border-soft p-4 flex flex-col gap-2">
        <label className="text-xs font-semibold text-muted" htmlFor="nota-pago-render">
          Nota de pago (opcional — si ya pagaste un excedente, anotalo acá)
        </label>
        <input
          id="nota-pago-render"
          type="text"
          value={nota}
          onChange={(e) => guardarNota(e.target.value)}
          placeholder="ej: pagué USD 2,30 el 05/11/2026"
          className="text-sm bg-cream border border-border-soft rounded-lg px-3 py-2"
        />
        <p className="text-xs text-muted-2 m-0">
          Esto es solo un recordatorio tuyo: se guarda en este navegador, no en la base de datos —
          no se sincroniza con otro dispositivo ni lo ve nadie más. Render no expone por API si ya
          te cobró o no; eso se ve en su sección de Billing.{notaGuardada && " Guardado."}
        </p>
      </div>
    </div>
  );
}

function TarjetaUso({
  etiqueta,
  item,
  unidad,
  decimales,
  tarifaExcedente,
}: {
  etiqueta: string;
  item: ItemUso;
  unidad: string;
  decimales: number;
  /** Precio por unidad una vez agotado el límite gratis, ej. "USD 0,015 / GB excedente". */
  tarifaExcedente: string;
}) {
  const porcentaje = Math.max(0, item.porcentaje);
  const anchoBarra = Math.min(100, porcentaje);
  const cerca = porcentaje >= 80;

  return (
    <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-semibold">{etiqueta}</span>
        <span className="text-xs text-muted text-right">
          {item.usado.toLocaleString("es-AR", { maximumFractionDigits: decimales })} / {" "}
          {item.limite_gratis.toLocaleString("es-AR")} {unidad} gratis
          <span className="text-muted-2"> · {tarifaExcedente}</span>
        </span>
      </div>

      <div className="h-2 rounded-full bg-border overflow-hidden">
        <div
          className={`h-full rounded-full transition-[width] ${cerca ? "bg-accent" : "bg-accent-lime"}`}
          style={{ width: `${anchoBarra}%` }}
        />
      </div>

      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-2">{porcentaje.toFixed(1)}% del límite gratis usado</span>
        <span className={`text-xs font-semibold ${item.costo_usd > 0 ? "text-accent" : "text-muted-2"}`}>
          {item.costo_usd > 0 ? `+ USD ${item.costo_usd.toFixed(2)} este mes` : "Sin costo todavía"}
        </span>
      </div>
    </div>
  );
}
