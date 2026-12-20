import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { formatearFechaHora } from "../lib/format";

/**
 * Admin > Subida Drive (20/12/2026, pedido de Edgar).
 *
 * El servidor revisa una carpeta de Google Drive como mucho una vez por
 * hora: lo repetido va a "PLAYLIST - Duplicados", lo que no sigue el
 * formato o no tiene género a "PLAYLIST - Por revisar", y el resto se
 * nivela, se analiza y se publica solo (ver app/drive_subida.py y
 * sql/027_subida_drive.sql en el backend). Acá se carga la clave de la
 * cuenta de servicio de Google, se pausa o se pide una revisión ya, y se
 * ve qué pasó con cada archivo.
 */

interface MovimientoDrive {
  id: number;
  fecha: string;
  archivo: string | null;
  genero: string | null;
  resultado: "subido" | "duplicado" | "revisar" | "error";
  motivo: string | null;
  track_id: string | null;
}

interface SubidoDrive {
  id: number;
  fecha: string;
  archivo: string | null;
  genero: string | null;
  motivo: string | null;
  en_tanda: boolean;
}

interface TandaDrive {
  inicio: string | null;
  fin: string | null;
  detectados: number | null;
  a_subir: number | null;
  procesados: number | null;
  conteo: Partial<Record<MovimientoDrive["resultado"], number>>;
}

interface EstadoDrive {
  carpeta_id: string | null;
  activo: boolean;
  cuenta_servicio: string | null;
  tiene_credencial: boolean;
  ultima_revision: string | null;
  pedido_revision: string | null;
  corriendo_desde: string | null;
  ultimo_resumen: string | null;
  tanda?: TandaDrive;
  subidos?: SubidoDrive[];
  log: MovimientoDrive[];
}

type Filtro = "todos" | Exclude<MovimientoDrive["resultado"], "subido">;

const ROTULOS: Record<MovimientoDrive["resultado"], string> = {
  subido: "Subido",
  duplicado: "Duplicado",
  revisar: "Por revisar",
  error: "Error",
};

const COLORES: Record<MovimientoDrive["resultado"], string> = {
  subido: "bg-accent-lime text-ink-fixed",
  duplicado: "bg-cream-soft text-ink border border-border",
  revisar: "bg-accent/10 text-accent",
  error: "bg-accent text-white",
};

export default function SubidaDrivePanel() {
  const [estado, setEstado] = useState<EstadoDrive | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [soloTanda, setSoloTanda] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  async function cargar() {
    const { data, error } = await supabase.rpc("drive_subida_ver");
    if (error) {
      setError(error.message);
      return;
    }
    setEstado(data as EstadoDrive);
    setError(null);
  }

  useEffect(() => {
    void cargar();
    const id = window.setInterval(() => void cargar(), 15000);
    return () => window.clearInterval(id);
  }, []);

  async function cargarClave(archivo: File | undefined) {
    if (!archivo) return;
    setOcupado(true);
    setAviso(null);
    setError(null);
    try {
      const texto = await archivo.text();
      const { data, error } = await supabase.rpc("drive_subida_guardar_credencial", { p_json: texto });
      if (error) {
        setError(error.message);
      } else {
        setAviso(`Clave cargada. Cuenta del servidor: ${String(data)}`);
      }
    } finally {
      setOcupado(false);
      if (inputRef.current) inputRef.current.value = "";
      await cargar();
    }
  }

  async function cambiarActivo(activo: boolean) {
    setOcupado(true);
    const { error } = await supabase.rpc("drive_subida_configurar", { p_carpeta_id: null, p_activo: activo });
    setOcupado(false);
    if (error) setError(error.message);
    await cargar();
  }

  async function revisarAhora() {
    setOcupado(true);
    const { error } = await supabase.rpc("drive_subida_revisar_ahora");
    setOcupado(false);
    if (error) setError(error.message);
    else setAviso("Listo, el servidor revisa la carpeta en el próximo minuto.");
    await cargar();
  }

  const log = useMemo(
    () => (estado?.log ?? []).filter((m) => m.resultado !== "subido" && (filtro === "todos" || m.resultado === filtro)),
    [estado, filtro],
  );
  const subidos = useMemo(
    () => (estado?.subidos ?? []).filter((s) => !soloTanda || s.en_tanda),
    [estado, soloTanda],
  );
  const cuentas = useMemo(() => {
    const c: Record<string, number> = {};
    for (const m of estado?.log ?? []) c[m.resultado] = (c[m.resultado] ?? 0) + 1;
    return c;
  }, [estado]);

  const revisando =
    estado?.corriendo_desde != null &&
    Date.now() - new Date(estado.corriendo_desde).getTime() < 2 * 60 * 60 * 1000;
  const proxima =
    estado?.ultima_revision != null
      ? new Date(new Date(estado.ultima_revision).getTime() + 60 * 60 * 1000).toISOString()
      : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
        <p className="text-base font-semibold m-0">Subida automática desde Google Drive</p>
        <p className="text-sm text-muted m-0">
          Poné los temas en la carpeta de su género dentro de "PLAYLIST - Subida automática". El
          servidor la revisa cada 1 hora: lo repetido va a "PLAYLIST - Duplicados", lo que tiene el
          nombre mal o no tiene género va a "PLAYLIST - Por revisar", y el resto se nivela y se
          publica solo. Los de más de 20 minutos quedan afuera.
        </p>
        <div className="text-sm bg-cream-soft rounded-xl px-3 py-2 flex flex-col gap-0.5">
          <span className="font-semibold">Nombre del archivo</span>
          <span>Remix: Remixer - Artista - Tema - Versión</span>
          <span>Sin remixer: Artista - Tema - Versión</span>
          <span>Original: Artista - Tema</span>
        </div>

        {estado && (
          <div className="text-sm flex flex-col gap-1">
            {estado.carpeta_id && (
              <a
                href={`https://drive.google.com/drive/folders/${estado.carpeta_id}`}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-accent"
              >
                Abrir la carpeta en Drive
              </a>
            )}
            <span>
              {!estado.tiene_credencial
                ? "Falta cargar la clave de la cuenta de servicio de Google."
                : !estado.activo
                  ? "Pausada: el servidor no revisa la carpeta."
                  : revisando
                    ? `Revisando la carpeta ahora (desde las ${formatearFechaHora(estado.corriendo_desde)}).`
                    : estado.pedido_revision
                      ? "Revisión pedida, arranca en el próximo minuto."
                      : proxima
                        ? `Activa. Próxima revisión: ${formatearFechaHora(proxima)}.`
                        : "Activa. La primera revisión arranca en el próximo minuto."}
            </span>
            {estado.ultimo_resumen && <span className="text-muted">Última: {estado.ultimo_resumen}</span>}
            {estado.cuenta_servicio && (
              <span className="text-xs text-muted break-all">Cuenta del servidor: {estado.cuenta_servicio}</span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm font-semibold bg-ink text-cream px-4 py-2 rounded-full cursor-pointer">
            {estado?.tiene_credencial ? "Cambiar clave de Google" : "Cargar clave de Google (.json)"}
            <input
              ref={inputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              disabled={ocupado}
              onChange={(e) => void cargarClave(e.target.files?.[0])}
            />
          </label>
          {estado?.tiene_credencial && (
            <>
              <button
                type="button"
                disabled={ocupado || !estado.activo || revisando}
                onClick={() => void revisarAhora()}
                className="text-sm font-semibold text-ink px-4 py-2 rounded-full appearance-none bg-transparent border border-border cursor-pointer disabled:opacity-60"
              >
                Revisar ahora
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void cambiarActivo(!estado.activo)}
                className="text-sm font-semibold text-ink px-4 py-2 rounded-full appearance-none bg-transparent border border-border cursor-pointer disabled:opacity-60"
              >
                {estado.activo ? "Pausar" : "Activar"}
              </button>
            </>
          )}
        </div>
        {aviso && <p className="text-sm font-medium m-0">{aviso}</p>}
        {error && <p className="text-sm text-accent font-medium m-0">{error}</p>}
      </div>

      {estado?.tanda?.inicio && <CuadroTanda tanda={estado.tanda} enCurso={revisando} />}

      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-base font-semibold m-0">Últimos subidos</p>
          <div className="flex gap-1">
            {[
              { v: false, t: "Últimos 50" },
              { v: true, t: "Solo esta tanda" },
            ].map((o) => (
              <button
                key={o.t}
                type="button"
                onClick={() => setSoloTanda(o.v)}
                className={`text-xs font-semibold px-3 py-1.5 rounded-full appearance-none border-none cursor-pointer ${
                  soloTanda === o.v ? "bg-ink text-cream" : "bg-cream-soft text-muted"
                }`}
              >
                {o.t}
              </button>
            ))}
          </div>
        </div>
        {subidos.length === 0 ? (
          <p className="text-sm text-muted m-0">
            {soloTanda ? "En esta tanda todavía no se subió ninguno." : "Todavía no se subió ninguno."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2 m-0 pl-0 list-none">
            {subidos.map((s) => (
              <li key={s.id} className="flex flex-col gap-0.5 border-b border-border-soft pb-2">
                <span className="text-sm font-medium break-words">
                  {nombreSubido(s)}
                </span>
                <span className="text-[11px] text-muted">
                  {formatearFechaHora(s.fecha)}
                  {s.genero ? ` · ${s.genero}` : ""}
                  {s.en_tanda ? " · esta tanda" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
        <p className="text-base font-semibold m-0">Duplicados, por revisar y errores</p>
        <div className="flex flex-wrap gap-1">
          {(["todos", "duplicado", "revisar", "error"] as Filtro[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFiltro(f)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-full appearance-none border-none cursor-pointer ${
                filtro === f ? "bg-ink text-cream" : "bg-cream-soft text-muted"
              }`}
            >
              {f === "todos" ? `Todos (${log.length})` : `${ROTULOS[f]} (${cuentas[f] ?? 0})`}
            </button>
          ))}
        </div>
        {log.length === 0 ? (
          <p className="text-sm text-muted m-0">Nada por acá.</p>
        ) : (
          <ul className="flex flex-col gap-2 m-0 pl-0 list-none">
            {log.map((m) => (
              <li key={m.id} className="flex flex-col gap-0.5 border-b border-border-soft pb-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-medium break-words">{m.archivo}</span>
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${COLORES[m.resultado]}`}>
                    {ROTULOS[m.resultado]}
                  </span>
                </div>
                {m.motivo && <span className="text-xs text-body">{m.motivo}</span>}
                <span className="text-[11px] text-muted">
                  {formatearFechaHora(m.fecha)}
                  {m.genero ? ` · ${m.genero}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function CuadroTanda({ tanda, enCurso }: { tanda: TandaDrive; enCurso: boolean }) {
  const aSubir = tanda.a_subir ?? 0;
  const procesados = Math.min(tanda.procesados ?? 0, aSubir);
  const faltan = Math.max(aSubir - procesados, 0);
  const pct = aSubir > 0 ? Math.round((procesados / aSubir) * 100) : 100;
  const c = tanda.conteo ?? {};
  const terminada = !enCurso && tanda.fin != null;
  return (
    <div className="bg-card rounded-2xl border border-border-soft p-5 flex flex-col gap-3">
      <p className="text-base font-semibold m-0">{terminada ? "Última tanda" : "Tanda en curso"}</p>
      <span className="text-sm text-muted">
        Empezó {formatearFechaHora(tanda.inicio)}
        {terminada ? ` · terminó ${formatearFechaHora(tanda.fin)}` : ""}
      </span>
      {tanda.detectados == null ? (
        <p className="text-sm m-0">Revisando qué hay en la carpeta…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Dato titulo="Detectados" valor={tanda.detectados} />
            <Dato titulo="Para subir" valor={aSubir} />
            <Dato titulo="Subidos" valor={c.subido ?? 0} />
            <Dato titulo="Faltan" valor={terminada ? 0 : faltan} />
          </div>
          {aSubir > 0 && (
            <div className="flex flex-col gap-1">
              <div className="h-2 rounded-full bg-cream-soft overflow-hidden">
                <div className="h-full bg-accent" style={{ width: `${terminada ? 100 : pct}%` }} />
              </div>
              <span className="text-xs text-muted">
                {terminada
                  ? faltan > 0
                    ? `Quedaron ${faltan} para la próxima revisión.`
                    : "Se procesaron todos."
                  : `${procesados} de ${aSubir} procesados`}
              </span>
            </div>
          )}
          <span className="text-xs text-muted">
            Duplicados: {c.duplicado ?? 0} · Por revisar: {c.revisar ?? 0} · Con error: {c.error ?? 0}
          </span>
        </>
      )}
    </div>
  );
}

function Dato({ titulo, valor }: { titulo: string; valor: number }) {
  return (
    <div className="bg-cream-soft rounded-xl px-3 py-2 flex flex-col">
      <span className="text-[11px] text-muted">{titulo}</span>
      <span className="text-lg font-semibold">{valor}</span>
    </div>
  );
}

/** "Publicado como Tema · Artista · remix X en Género." → "Tema · Artista · remix X" */
function nombreSubido(s: SubidoDrive): string {
  let t = (s.motivo ?? "").replace(/^Publicado como /, "");
  const corte = s.genero ? t.lastIndexOf(` en ${s.genero}.`) : -1;
  if (corte > 0) t = t.slice(0, corte);
  return t || s.archivo || "";
}
