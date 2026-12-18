/**
 * Creador de sesiones (pedido de Edgar, 18/12/2026): arma una lista para
 * pasar música a partir de
 *   - géneros en el orden en que va la sesión, con cuántos temas de cada uno,
 *   - la duración total que tiene que cubrir,
 *   - qué hace el BPM a lo largo de la sesión (sube, baja, estable o libre),
 *   - qué hacer si los géneros elegidos no alcanzan para el tiempo
 *     (volver a empezar desde el primer género, o seguir con uno elegido).
 * La tonalidad compatible (rueda Camelot) es un desempate opcional.
 *
 * Todo corre en el navegador con los datos que ya hay en tracks (bpm,
 * key_armonica, duracion_seg, genero_id): no toca el backend.
 */
import type { TrackResumen } from "./tracks";

export type ModoBpm = "subir" | "bajar" | "estable" | "libre";
export type AlTerminar = "repetir" | "genero";

export interface BloqueGenero {
  genero_id: string;
  cantidad: number;
}

export interface ConfigSesion {
  minutos: number;
  bloques: BloqueGenero[];
  modoBpm: ModoBpm;
  bpmDesde: number;
  bpmHasta: number;
  alTerminar: AlTerminar;
  generoSeguir: string | null;
  tonalidad: boolean;
  /** Deja afuera megamixes y sets (temas de más de LARGO_MAXIMO_SEG). */
  sinLargos: boolean;
}

export const LARGO_MAXIMO_SEG = 15 * 60;

export const CONFIG_INICIAL: ConfigSesion = {
  minutos: 60,
  bloques: [],
  modoBpm: "subir",
  bpmDesde: 95,
  bpmHasta: 145,
  alTerminar: "repetir",
  generoSeguir: null,
  tonalidad: false,
  sinLargos: true,
};

export interface ItemSesion {
  track: TrackResumen;
  /** Número de bloque (0, 1, 2…) en el orden de la sesión. */
  bloque: number;
  genero_id: string;
  /** BPM al que apuntaba este lugar de la sesión (null en modo libre). */
  objetivoBpm: number | null;
}

export interface ResultadoSesion {
  items: ItemSesion[];
  avisos: string[];
}

// ---- Tonalidad (Camelot) ----

function leerCamelot(k: string | null): { n: number; l: string } | null {
  if (!k) return null;
  const m = /^(\d{1,2})([AB])$/i.exec(k.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > 12) return null;
  return { n, l: m[2].toUpperCase() };
}

/** Misma tonalidad, ±1 en la rueda con la misma letra, o mismo número con la otra letra. */
export function tonalidadCompatible(a: string | null, b: string | null): boolean {
  const x = leerCamelot(a);
  const y = leerCamelot(b);
  if (!x || !y) return true; // sin dato no penaliza
  if (x.n === y.n) return true;
  if (x.l !== y.l) return false;
  const dif = Math.abs(x.n - y.n);
  return dif === 1 || dif === 11;
}

// ---- BPM ----

function objetivoEn(cfg: ConfigSesion, segundo: number, totalSeg: number): number | null {
  if (cfg.modoBpm === "libre") return null;
  if (cfg.modoBpm === "estable") return cfg.bpmDesde;
  // Llega al "hasta" un poco antes del final, para que los últimos temas
  // ya estén en ese BPM y no a mitad de camino.
  const frac = Math.min(1, Math.max(0, segundo / Math.max(1, totalSeg * 0.9)));
  return cfg.bpmDesde + (cfg.bpmHasta - cfg.bpmDesde) * frac;
}

function duracionDe(t: TrackResumen): number {
  return t.duracion_seg && t.duracion_seg > 0 ? t.duracion_seg : 210;
}

export function duracionTotal(items: ItemSesion[]): number {
  return items.reduce((s, it) => s + duracionDe(it.track), 0);
}

/** "1:02:30" o "45:10". */
export function formatearDuracionLarga(seg: number): string {
  const h = Math.floor(seg / 3600);
  const m = Math.floor((seg % 3600) / 60);
  const s = Math.round(seg % 60);
  const mm = String(m).padStart(h > 0 ? 2 : 1, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// ---- Elección de temas ----

interface Contexto {
  cfg: ConfigSesion;
  porGenero: Map<string, TrackResumen[]>;
  usados: Set<string>;
}

function puntaje(
  t: TrackResumen,
  cfg: ConfigSesion,
  objetivo: number | null,
  previo: TrackResumen | null,
  azar: number,
): number {
  let p = Math.random() * azar;
  if (objetivo != null) {
    if (t.bpm == null) {
      p += 40;
    } else {
      // Se usa el BPM tal como está guardado (el que se ve en la lista):
      // probar la mitad o el doble mezclaba el orden a la vista.
      p += Math.abs(t.bpm - objetivo);
      // Que no vuelva para atrás: subiendo, no elegir uno más lento que el
      // anterior (y al revés bajando), salvo que no haya otro.
      if (previo?.bpm != null && (cfg.modoBpm === "subir" || cfg.modoBpm === "bajar")) {
        const retrocede = cfg.modoBpm === "subir" ? t.bpm < previo.bpm - 1.5 : t.bpm > previo.bpm + 1.5;
        if (retrocede) p += 8;
      }
    }
  }
  if (cfg.tonalidad && previo && !tonalidadCompatible(previo.key_armonica, t.key_armonica)) p += 6;
  return p;
}

function candidatos(ctx: Contexto, generoId: string, excluir: Set<string>): TrackResumen[] {
  return (ctx.porGenero.get(generoId) ?? []).filter((t) => !ctx.usados.has(t.id) && !excluir.has(t.id));
}

function elegir(
  ctx: Contexto,
  generoId: string,
  objetivo: number | null,
  previo: TrackResumen | null,
): TrackResumen | null {
  const lista = candidatos(ctx, generoId, new Set());
  if (lista.length === 0) return null;
  // En modo libre manda el azar; con BPM, un poco de azar para que
  // "Armar de nuevo" dé otra sesión parecida pero no igual.
  const azar = objetivo == null ? 100 : 5;
  let mejor = lista[0];
  let mejorP = Infinity;
  for (const t of lista) {
    const p = puntaje(t, ctx.cfg, objetivo, previo, azar);
    if (p < mejorP) {
      mejorP = p;
      mejor = t;
    }
  }
  return mejor;
}

function ordenarBloque(items: ItemSesion[], cfg: ConfigSesion): ItemSesion[] {
  if (cfg.modoBpm !== "subir" && cfg.modoBpm !== "bajar") return items;
  const ref = items.find((i) => i.objetivoBpm != null)?.objetivoBpm ?? 120;
  const val = (i: ItemSesion) => i.track.bpm ?? ref;
  const ordenados = [...items].sort((a, b) => (cfg.modoBpm === "subir" ? val(a) - val(b) : val(b) - val(a)));
  // Los objetivos quedan en su lugar (no viajan con el tema).
  return ordenados.map((it, k) => ({ ...it, objetivoBpm: items[k].objetivoBpm }));
}

export function prepararPool(tracks: TrackResumen[], cfg: ConfigSesion): Map<string, TrackResumen[]> {
  const porGenero = new Map<string, TrackResumen[]>();
  for (const t of tracks) {
    if (!t.genero_id) continue;
    if (cfg.sinLargos && (t.duracion_seg ?? 0) > LARGO_MAXIMO_SEG) continue;
    const l = porGenero.get(t.genero_id) ?? [];
    l.push(t);
    porGenero.set(t.genero_id, l);
  }
  return porGenero;
}

export function armarSesion(
  tracks: TrackResumen[],
  cfg: ConfigSesion,
  nombreGenero: (id: string) => string,
): ResultadoSesion {
  const avisos: string[] = [];
  const totalSeg = Math.max(1, cfg.minutos) * 60;
  const ctx: Contexto = { cfg, porGenero: prepararPool(tracks, cfg), usados: new Set() };
  const bloquesBase = cfg.bloques.filter((b) => b.cantidad > 0);
  if (bloquesBase.length === 0) return { items: [], avisos: ["Elegí al menos un género."] };

  const items: ItemSesion[] = [];
  const agotados = new Set<string>();
  let segundo = 0;
  let numBloque = 0;
  let vuelta = 0;
  let paso = 0; // índice dentro de la vuelta
  let previo: TrackResumen | null = null;
  const generosQueSonaron = new Set<string>();

  for (let seguridad = 0; seguridad < 400 && segundo < totalSeg; seguridad++) {
    // Qué bloque toca ahora.
    let bloque: BloqueGenero;
    if (vuelta === 0) {
      bloque = bloquesBase[paso];
    } else if (cfg.alTerminar === "genero" && cfg.generoSeguir) {
      bloque = { genero_id: cfg.generoSeguir, cantidad: bloquesBase[0].cantidad };
    } else {
      bloque = bloquesBase[paso % bloquesBase.length];
    }

    if (!agotados.has(bloque.genero_id)) {
      const nuevos: ItemSesion[] = [];
      for (let k = 0; k < bloque.cantidad && segundo < totalSeg; k++) {
        const objetivo = objetivoEn(cfg, segundo, totalSeg);
        const t = elegir(ctx, bloque.genero_id, objetivo, previo);
        // Un tema que pasaría más de la mitad afuera del tiempo ya no entra
        // (salvo que la sesión esté vacía).
        if (t && items.length + nuevos.length > 0 && segundo + duracionDe(t) / 2 > totalSeg) {
          segundo = totalSeg;
          break;
        }
        if (!t) {
          agotados.add(bloque.genero_id);
          avisos.push(`No quedan más temas de ${nombreGenero(bloque.genero_id)}: ese bloque quedó más corto.`);
          break;
        }
        ctx.usados.add(t.id);
        nuevos.push({ track: t, bloque: numBloque, genero_id: bloque.genero_id, objetivoBpm: objetivo });
        segundo += duracionDe(t);
        previo = t;
      }
      if (nuevos.length > 0) {
        const ordenados = ordenarBloque(nuevos, cfg);
        items.push(...ordenados);
        previo = ordenados[ordenados.length - 1].track;
        generosQueSonaron.add(bloque.genero_id);
        numBloque++;
      }
    }

    // Avanzar.
    paso++;
    if (vuelta === 0 && paso >= bloquesBase.length) {
      vuelta = 1;
      paso = 0;
    }
    // Si ya no queda nada que pueda sonar, cortar.
    const posibles =
      vuelta === 0
        ? bloquesBase.map((b) => b.genero_id)
        : cfg.alTerminar === "genero" && cfg.generoSeguir
          ? [cfg.generoSeguir]
          : bloquesBase.map((b) => b.genero_id);
    if (posibles.every((g) => agotados.has(g)) && vuelta > 0) break;
  }

  const lejos = items.filter((i) => i.objetivoBpm != null && i.track.bpm != null && Math.abs(i.track.bpm - i.objetivoBpm) > 15);
  if (lejos.length > 0) {
    const gens = [...new Set(lejos.map((i) => nombreGenero(i.genero_id)))];
    avisos.push(
      `${gens.join(", ")} no ${gens.length > 1 ? "tienen" : "tiene"} temas cerca del BPM pedido en algunos tramos: quedaron los más cercanos.`,
    );
  }
  if (segundo < totalSeg && items.length > 0) {
    avisos.push(
      `No alcanzaron los temas para cubrir ${cfg.minutos} min: la sesión dura ${formatearDuracionLarga(segundo)}.`,
    );
  }
  const quedaronAfuera = bloquesBase
    .map((b) => b.genero_id)
    .filter((g, i, arr) => arr.indexOf(g) === i && !generosQueSonaron.has(g) && !agotados.has(g));
  if (quedaronAfuera.length > 0) {
    avisos.push(
      `Con ${cfg.minutos} min no entraron: ${quedaronAfuera.map(nombreGenero).join(", ")}. Subí el tiempo o bajá los temas por género.`,
    );
  }
  return { items, avisos: [...new Set(avisos)] };
}

/**
 * Cambia el tema del lugar `indice` por otro del mismo género que no esté
 * ya en la sesión, cerca del mismo BPM y (si está activado) con tonalidad
 * compatible con los vecinos. Elige al azar entre los 5 mejores, así
 * tocar "Cambiar" varias veces va mostrando opciones distintas.
 */
export function cambiarTema(
  items: ItemSesion[],
  indice: number,
  tracks: TrackResumen[],
  cfg: ConfigSesion,
): ItemSesion[] | null {
  const actual = items[indice];
  if (!actual) return null;
  const pool = prepararPool(tracks, cfg);
  const enSesion = new Set(items.map((i) => i.track.id));
  const lista = (pool.get(actual.genero_id) ?? []).filter((t) => !enSesion.has(t.id));
  if (lista.length === 0) return null;
  const previo = indice > 0 ? items[indice - 1].track : null;
  const siguiente = indice < items.length - 1 ? items[indice + 1].track : null;
  // Si el modo es libre, apuntar igual cerca del BPM del tema que sale.
  const objetivo = actual.objetivoBpm ?? actual.track.bpm ?? null;
  const cfgSinDireccion: ConfigSesion = { ...cfg, modoBpm: cfg.modoBpm === "libre" ? "estable" : cfg.modoBpm };
  const puntuados = lista
    .map((t) => {
      let p = puntaje(t, cfgSinDireccion, objetivo, previo, 0);
      if (cfg.tonalidad && siguiente && !tonalidadCompatible(t.key_armonica, siguiente.key_armonica)) p += 6;
      return { t, p };
    })
    .sort((a, b) => a.p - b.p)
    .slice(0, 5);
  const elegido = puntuados[Math.floor(Math.random() * puntuados.length)].t;
  return items.map((it, k) => (k === indice ? { ...it, track: elegido } : it));
}

// ---- Guardado local (para no perder la sesión al cambiar de pantalla) ----

const CLAVE_LOCAL = "playlist.sesion.v1";

export interface SesionGuardadaLocal {
  cfg: ConfigSesion;
  items: { id: string; bloque: number; genero_id: string; objetivoBpm: number | null }[];
  avisos: string[];
}

export function guardarSesionLocal(cfg: ConfigSesion, items: ItemSesion[], avisos: string[]) {
  try {
    const datos: SesionGuardadaLocal = {
      cfg,
      items: items.map((i) => ({
        id: i.track.id,
        bloque: i.bloque,
        genero_id: i.genero_id,
        objetivoBpm: i.objetivoBpm,
      })),
      avisos,
    };
    localStorage.setItem(CLAVE_LOCAL, JSON.stringify(datos));
  } catch {
    // sin espacio o modo privado: no pasa nada, solo no se recuerda
  }
}

export function leerSesionLocal(): SesionGuardadaLocal | null {
  try {
    const crudo = localStorage.getItem(CLAVE_LOCAL);
    if (!crudo) return null;
    const datos = JSON.parse(crudo) as SesionGuardadaLocal;
    if (!datos?.cfg || !Array.isArray(datos.items)) return null;
    return { ...datos, cfg: { ...CONFIG_INICIAL, ...datos.cfg } };
  } catch {
    return null;
  }
}

/** "01", "02"… (tres cifras si son más de 99). */
export function numeroOrden(i: number, total: number): string {
  return String(i + 1).padStart(total > 99 ? 3 : 2, "0");
}
