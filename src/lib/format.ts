/**
 * Título sugerido a partir del nombre del archivo — usado tanto en la
 * carga individual como en la masiva, para que las dos se comporten
 * igual. Saca la extensión, cambia guiones bajos por espacios y, si
 * viene de un rip de CD completo ("01 - Nombre", "01. Nombre"), saca el
 * número de pista inicial — pero solo cuando hay separador claro
 * después del número, porque si no puede ser parte real del título
 * (ej. "2step", "138 bpm").
 */
export function tituloDesdeNombreArchivo(nombre: string): string {
  const sinExtension = nombre.replace(/\.[^/.]+$/, "");
  let titulo = sinExtension.replace(/_+/g, " ").trim();
  titulo = titulo.replace(/^\d{1,3}(?:[-._)]|\s)+/, "").trim();
  return titulo;
}

export interface DatosNombreArchivo {
  titulo: string;
  artistaOriginal: string;
  remixer: string;
  /** true si el nombre siguió el formato "Remixer - Artista - Tema (Versión)" y se repartió en campos. */
  repartido: boolean;
}

function armarTitulo(tema: string, version: string | null): string {
  const t = tema.replace(/\s+/g, " ").trim();
  let v = (version ?? "").replace(/\s+/g, " ").trim();
  if (v.startsWith("(") && v.endsWith(")")) v = v.slice(1, -1).trim();
  return v ? `${t} (${v})` : t;
}

/**
 * Reparte el nombre del archivo en Título, Artista y Remixer con la MISMA
 * regla que la subida desde Drive (app/claves.py del backend):
 *   - 4 partes: Remixer - Artista - Tema - Versión
 *   - 3 partes: Remixer - Artista - Tema (Versión)   (si el tema termina con paréntesis)
 *               Artista - Tema - Versión            (si no)
 *   - 2 partes: Artista - Tema (Versión opcional)
 * La versión queda en el título entre paréntesis; la original no lleva nada.
 * Si el nombre no sigue el formato, se devuelve solo el título (como antes).
 * Dos partes son ambiguas ("Remixer - Tema (Versión)" de TubeSync): se toma
 * como Artista, igual que Drive, y el formulario tiene un botón para pasarlo
 * a Remixer.
 */
export function datosDesdeNombreArchivo(nombre: string): DatosNombreArchivo {
  const soloTitulo = { titulo: tituloDesdeNombreArchivo(nombre), artistaOriginal: "", remixer: "", repartido: false };
  let base = nombre.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/_+/g, " ").trim();
  base = base.replace(/^\d{1,3}\s*(?:[._)]|-\s)\s*/, "").trim();
  const partes = base.split(/\s+[-–—]\s+/).map((p) => p.trim());
  if (partes.some((p) => !p)) return soloTitulo;
  let remixer = "";
  let artista = "";
  let tema = "";
  let version: string | null = null;
  if (partes.length === 4) {
    [remixer, artista, tema, version] = partes;
  } else if (partes.length === 3) {
    if (/^.*\S\s*\([^()]+\)\s*$/.test(partes[2])) {
      [remixer, artista, tema] = partes;
    } else {
      [artista, tema, version] = partes;
    }
  } else if (partes.length === 2) {
    [artista, tema] = partes;
  } else {
    return soloTitulo;
  }
  return {
    titulo: armarTitulo(tema, version),
    artistaOriginal: artista.replace(/\s+/g, " ").trim(),
    remixer: remixer.replace(/\s+/g, " ").trim(),
    repartido: true,
  };
}

export function formatearDuracion(seg: number | null): string {
  if (seg == null) return "—";
  const m = Math.floor(seg / 60);
  const s = seg % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatearBpm(bpm: number | null): string {
  if (bpm == null) return "—";
  return bpm % 1 === 0 ? `${bpm}` : bpm.toFixed(1);
}

/** "3,4 MB" / "128 KB" — para el espacio usado por lo guardado offline (ver lib/offline.ts). */
export function formatearTamano(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace(".", ",")} MB`;
}

/**
 * Mensajes de red crudos (fetch/TypeError) no son útiles para mostrarle a
 * un DJ cualquiera — acá se cambian por algo legible. Todo lo demás (un
 * error de Postgres/RLS, por ejemplo) se muestra tal cual.
 */
export function mensajeErrorAmigable(error: unknown): string {
  // Los errores de supabase-js (PostgrestError, AuthError) son objetos
  // planos con .message, no instancias de Error — por eso se chequea la
  // propiedad directamente en vez de usar `instanceof Error`.
  let texto = "Ocurrió un error inesperado.";
  if (error instanceof Error) {
    texto = error.message;
  } else if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string"
  ) {
    texto = (error as { message: string }).message;
  } else if (typeof error === "string") {
    texto = error;
  }

  // Antes decía "revisá tu conexión", pero en este proyecto la causa de
  // lejos más común NO es la conexión del usuario: es el backend (Render,
  // plan gratis) que se durmió por falta de tráfico y todavía está
  // arrancando (ver el comentario grande en apiFetchJson, lib/api.ts, que
  // ya reintenta solo unos segundos antes de llegar a mostrar esto). Si
  // después de esos reintentos sigue sin responder, lo más probable es
  // que recién esté terminando de levantar — decirle al usuario que
  // revise SU conexión cuando el problema es nuestro servidor generaba
  // confusión.
  const esDeRed = /failed to fetch|networkerror|load failed|network request failed/i.test(texto);
  if (esDeRed) {
    return "No se pudo conectar con el servidor — puede estar reactivándose tras un rato sin uso. Probá de nuevo en unos segundos.";
  }

  // Postgres/RLS cruda ("new row violates row-level security policy for
  // table...") no dice nada para alguien que no sabe qué es RLS. Red de
  // seguridad para cualquier insert/update/delete bloqueado por permisos
  // que no tenga ya un chequeo previo más específico (ver
  // tieneAccesoActivo en auth.tsx) — la causa más común en ClubPack es no
  // tener suscripción activa; la otra es no ser quien creó/subió eso.
  if (/row-level security policy/i.test(texto)) {
    return "No tenés permiso para hacer esto — revisá que tu cuenta tenga una suscripción activa (o que seas quien lo creó).";
  }

  return texto;
}

/** Fecha en dd/mm/yyyy, p. ej. "04/11/2026" (formato pedido por Edgar
 * para todo el sistema). Una fecha sola ("2026-11-04", sin hora) se toma
 * tal cual: pasada por new Date() se leería como medianoche UTC y en
 * Argentina mostraría el día anterior. */
export function formatearFecha(iso: string | null): string {
  if (!iso) return "—";
  const soloFecha = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (soloFecha) return `${soloFecha[3]}/${soloFecha[2]}/${soloFecha[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

/** Fecha y hora en dd/mm/yyyy HH:mm, p. ej. "04/11/2026 18:30". */
export function formatearFechaHora(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()} ${hh}:${mi}`;
}

/** Etiqueta legible para perfiles.estado_suscripcion. */
export function rotuloEstadoSuscripcion(estado?: string | null): string {
  switch (estado) {
    case "activo":
      return "Activa";
    case "vencido":
      return "Vencida";
    case "cancelado":
      return "Cancelada";
    case "pendiente":
      return "Pendiente de activación";
    default:
      return "—";
  }
}

/** Monto con el símbolo de moneda, p. ej. "$ 3.500,00 ARS". */
export function formatearMonto(monto: number | null, moneda = "ARS"): string {
  if (monto == null) return "—";
  try {
    return new Intl.NumberFormat("es-AR", { style: "currency", currency: moneda }).format(monto);
  } catch {
    return `${monto.toFixed(2)} ${moneda}`;
  }
}

/** Las 24 tonalidades en notación Camelot, en el orden habitual de la rueda. */
export const CAMELOT_KEYS: string[] = Array.from({ length: 12 }, (_, i) => i + 1).flatMap((n) => [
  `${n}A`,
  `${n}B`,
]);
