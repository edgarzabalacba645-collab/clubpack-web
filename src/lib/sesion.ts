/**
 * Creador de sesiones (pedido de Edgar, 18/12/2026): arma una lista para
 * pasar música a partir de
 *   - el largo total, en minutos o en cantidad de canciones,
 *   - géneros en el orden en que va la sesión, cada uno con sus minutos o
 *     su cantidad de temas, su rango de BPM y su primera canción
 *     (automática o elegida),
 *   - qué hace el BPM a lo largo de la sesión (sube, baja, estable o libre),
 *   - artistas: los más escuchados de cada género primero, todos, o solo
 *     los elegidos,
 *   - qué hacer si los géneros elegidos no alcanzan para el total
 *     (volver a empezar desde el primer género, o seguir con uno elegido).
 * La tonalidad compatible (rueda Camelot) es un desempate opcional.
 *
 * Todo corre en el navegador con los datos que ya hay en tracks (bpm,
 * key_armonica, duracion_seg, genero_id, artista_original) y las
 * métricas de escuchas/descargas/favoritos: no toca el backend.
 */
import type { TrackResumen } from "./tracks";

export type ModoBpm = "subir" | "bajar" | "estable" | "libre";
export type AlTerminar = "repetir" | "genero";
export type ModoTotal = "minutos" | "canciones";
export type UnidadBloque = "minutos" | "temas";
export type ModoArtistas = "top" | "todos" | "elegir";

export interface BloqueGenero {
  genero_id: string;
  /** Minutos de este género (cuando la unidad por género es minutos). */
  minutos: number;
  /** Temas de este género (cuando la unidad por género es temas). */
  cantidad: number;
  /** Límites de BPM para este género (null = sin límite). */
  bpmMin: number | null;
  bpmMax: number | null;
  /** Primera canción elegida a mano (null = automática). */
  primeraId: string | null;
}

export interface ConfigSesion {
  modoTotal: ModoTotal;
  minutos: number;
  canciones: number;
  unidadBloque: UnidadBloque;
  bloques: BloqueGenero[];
  modoBpm: ModoBpm;
  bpmDesde: number;
  bpmHasta: number;
  alTerminar: AlTerminar;
  generoSeguir: string | null;
  tonalidad: boolean;
  /** Deja afuera megamixes y sets (temas de más de LARGO_MAXIMO_SEG). */
  sinLargos: boolean;
  artistas: ModoArtistas;
  artistasElegidos: string[];
  /** Listas guardadas cuyos temas no tienen que repetirse en esta sesión
   *  (pedido de Edgar, 18/12/2026: otra sesión de la misma noche). */
  excluirListas: string[];
}

export const LARGO_MAXIMO_SEG = 15 * 60;
/** Cuántos temas de cada género cuentan como su "Top 50". */
export const TAMANO_TOP = 50;

export const MINUTOS_POR_GENERO_INICIAL = 15;
export const TEMAS_POR_GENERO_INICIAL = 4;

export const CONFIG_INICIAL: ConfigSesion = {
  modoTotal: "minutos",
  minutos: 60,
  canciones: 20,
  unidadBloque: "temas",
  bloques: [],
  modoBpm: "subir",
  bpmDesde: 95,
  bpmHasta: 145,
  alTerminar: "repetir",
  generoSeguir: null,
  tonalidad: false,
  sinLargos: true,
  artistas: "top",
  artistasElegidos: [],
  excluirListas: [],
};

export function nuevoBloque(genero_id: string, minutos: number, cantidad: number): BloqueGenero {
  return { genero_id, minutos, cantidad, bpmMin: null, bpmMax: null, primeraId: null };
}

export interface ItemSesion {
  track: TrackResumen;
  /** Número de bloque (0, 1, 2…) en el orden de la sesión. */
  bloque: number;
  genero_id: string;
  /** Índice en cfg.bloques del bloque de origen (null si es el género "seguir con"). */
  origen: number | null;
  /** BPM al que apuntaba este lugar de la sesión (null en modo libre). */
  objetivoBpm: number | null;
}

export interface ResultadoSesion {
  items: ItemSesion[];
  avisos: string[];
}

/** Puntos de popularidad por tema: escuchas + descargas×2 + favoritos×3. */
export type Popularidad = Map<string, number>;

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

// ---- Duraciones ----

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

// ---- Pool de temas ----

/** Temas activos agrupados por género, sin los largos si así se pidió. */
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

/** Rango real de BPM de cada género (mínimo y máximo del catálogo). */
export function rangosBpm(tracks: TrackResumen[]): Map<string, { min: number; max: number; mediana: number }> {
  const valores = new Map<string, number[]>();
  for (const t of tracks) {
    if (!t.genero_id || t.bpm == null) continue;
    const l = valores.get(t.genero_id) ?? [];
    l.push(t.bpm);
    valores.set(t.genero_id, l);
  }
  const res = new Map<string, { min: number; max: number; mediana: number }>();
  for (const [g, l] of valores) {
    l.sort((a, b) => a - b);
    res.set(g, { min: Math.floor(l[0]), max: Math.ceil(l[l.length - 1]), mediana: l[Math.floor(l.length / 2)] });
  }
  return res;
}

/** Ids del Top 50 de cada género (los de más puntos de popularidad, con al menos 1). */
export function topPorGenero(tracks: TrackResumen[], popularidad: Popularidad): Set<string> {
  const porGenero = new Map<string, TrackResumen[]>();
  for (const t of tracks) {
    if (!t.genero_id || (popularidad.get(t.id) ?? 0) <= 0) continue;
    const l = porGenero.get(t.genero_id) ?? [];
    l.push(t);
    porGenero.set(t.genero_id, l);
  }
  const ids = new Set<string>();
  for (const l of porGenero.values()) {
    l.sort((a, b) => (popularidad.get(b.id) ?? 0) - (popularidad.get(a.id) ?? 0));
    for (const t of l.slice(0, TAMANO_TOP)) ids.add(t.id);
  }
  return ids;
}

function normalizarArtista(a: string): string {
  return a
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Lista de artistas (originales y remixers) para el selector, sin repetidos. */
export function listarArtistas(tracks: TrackResumen[]): string[] {
  const vistos = new Map<string, string>();
  for (const t of tracks) {
    for (const a of [t.artista_original, t.remixer]) {
      const v = (a ?? "").trim();
      if (!v) continue;
      const k = normalizarArtista(v);
      if (!vistos.has(k)) vistos.set(k, v);
    }
  }
  return [...vistos.values()].sort((a, b) => a.localeCompare(b, "es"));
}

export { normalizarArtista };

/** Temas que puede usar un bloque: su género, dentro de su rango de BPM
 *  y, si se eligieron artistas, de esos artistas. */
function temasDelBloque(
  pool: Map<string, TrackResumen[]>,
  cfg: ConfigSesion,
  genero_id: string,
  bloque: BloqueGenero | null,
): TrackResumen[] {
  let lista = pool.get(genero_id) ?? [];
  if (bloque && (bloque.bpmMin != null || bloque.bpmMax != null)) {
    lista = lista.filter(
      (t) =>
        t.bpm == null ||
        ((bloque.bpmMin == null || t.bpm >= bloque.bpmMin - 0.5) && (bloque.bpmMax == null || t.bpm <= bloque.bpmMax + 0.5)),
    );
  }
  if (cfg.artistas === "elegir" && cfg.artistasElegidos.length > 0) {
    const elegidos = new Set(cfg.artistasElegidos.map(normalizarArtista));
    lista = lista.filter((t) => [t.artista_original, t.remixer].some((a) => a && elegidos.has(normalizarArtista(a))));
  }
  return lista;
}

// ---- Puntaje ----

interface Contexto {
  cfg: ConfigSesion;
  /** Pool ya sin los temas de las listas a no repetir. */
  pool: Map<string, TrackResumen[]>;
  usados: Set<string>;
  top: Set<string>;
  popularidad: Popularidad;
}

function puntaje(
  t: TrackResumen,
  ctx: Pick<Contexto, "cfg" | "top">,
  objetivo: number | null,
  previo: TrackResumen | null,
  azar: number,
): number {
  const { cfg } = ctx;
  let p = Math.random() * azar;
  if (objetivo != null) {
    if (t.bpm == null) {
      p += 40;
    } else {
      // Se usa el BPM tal como está guardado (el que se ve en la lista).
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
  // Top 50 primero: los más escuchados del género ganan si están cerca del BPM.
  if (cfg.artistas === "top" && ctx.top.has(t.id)) p -= objetivo == null ? 60 : 8;
  return p;
}

function elegir(ctx: Contexto, lista: TrackResumen[], objetivo: number | null, previo: TrackResumen | null): TrackResumen | null {
  const libres = lista.filter((t) => !ctx.usados.has(t.id));
  if (libres.length === 0) return null;
  // En modo libre manda el azar; con BPM, un poco de azar para que
  // "Armar de nuevo" dé otra sesión parecida pero no igual.
  const azar = objetivo == null ? 100 : 5;
  let mejor = libres[0];
  let mejorP = Infinity;
  for (const t of libres) {
    const p = puntaje(t, ctx, objetivo, previo, azar);
    if (p < mejorP) {
      mejorP = p;
      mejor = t;
    }
  }
  return mejor;
}

/** Primera canción automática: de los 5 que mejor encajan, el más escuchado. */
function elegirPrimera(
  ctx: Contexto,
  lista: TrackResumen[],
  objetivo: number | null,
  previo: TrackResumen | null,
): TrackResumen | null {
  const libres = lista.filter((t) => !ctx.usados.has(t.id));
  if (libres.length === 0) return null;
  const mejores = libres
    .map((t) => ({ t, p: puntaje(t, ctx, objetivo, previo, objetivo == null ? 100 : 2) }))
    .sort((a, b) => a.p - b.p)
    .slice(0, 5);
  mejores.sort((a, b) => (ctx.popularidad.get(b.t.id) ?? 0) - (ctx.popularidad.get(a.t.id) ?? 0));
  return mejores[0].t;
}

/** Ordena el bloque por BPM (subiendo o bajando). Si la primera canción
 *  la eligió el usuario, queda fija adelante. */
function ordenarBloque(items: ItemSesion[], cfg: ConfigSesion, fijarPrimera: boolean): ItemSesion[] {
  if (cfg.modoBpm !== "subir" && cfg.modoBpm !== "bajar") return items;
  if (!fijarPrimera) return ordenarPorBpm(items, cfg);
  if (items.length < 3) return items;
  const [primera, ...resto] = items;
  return [primera, ...ordenarPorBpm(resto, cfg)];
}

function ordenarPorBpm(resto: ItemSesion[], cfg: ConfigSesion): ItemSesion[] {
  const ref = resto.find((i) => i.objetivoBpm != null)?.objetivoBpm ?? 120;
  const val = (i: ItemSesion) => i.track.bpm ?? ref;
  const ordenados = [...resto].sort((a, b) => (cfg.modoBpm === "subir" ? val(a) - val(b) : val(b) - val(a)));
  // Los objetivos quedan en su lugar (no viajan con el tema).
  return ordenados.map((it, k) => ({ ...it, objetivoBpm: resto[k].objetivoBpm }));
}

/** Ordena los géneros de más lento a más rápido (o al revés si la sesión baja). */
export function ordenarPorTempo(cfg: ConfigSesion, tracks: TrackResumen[]): BloqueGenero[] {
  const pool = prepararPool(tracks, cfg);
  const mediana = (b: BloqueGenero) => {
    const l = temasDelBloque(pool, cfg, b.genero_id, b)
      .map((t) => t.bpm)
      .filter((x): x is number => x != null)
      .sort((x, y) => x - y);
    return l.length > 0 ? l[Math.floor(l.length / 2)] : 0;
  };
  const conValor = cfg.bloques.map((b) => ({ b, v: mediana(b) }));
  conValor.sort((x, y) => (cfg.modoBpm === "bajar" ? y.v - x.v : x.v - y.v));
  return conValor.map((x) => x.b);
}

// ---- Armado ----

export function armarSesion(
  tracks: TrackResumen[],
  cfg: ConfigSesion,
  nombreGenero: (id: string) => string,
  popularidad: Popularidad = new Map(),
  excluidos: Set<string> = new Set(),
): ResultadoSesion {
  const avisos: string[] = [];
  const porMinutos = cfg.modoTotal === "minutos";
  const totalSeg = Math.max(1, cfg.minutos) * 60;
  const totalCanciones = Math.max(1, cfg.canciones);
  const ctx: Contexto = {
    cfg,
    pool: prepararPool(
      excluidos.size > 0 ? tracks.filter((t) => !excluidos.has(t.id)) : tracks,
      cfg,
    ),
    usados: new Set(),
    top: topPorGenero(tracks, popularidad),
    popularidad,
  };
  const bloquesBase = cfg.bloques
    .map((b, idx) => ({ b, idx }))
    .filter(({ b }) => (cfg.unidadBloque === "minutos" ? b.minutos > 0 : b.cantidad > 0));
  if (bloquesBase.length === 0) return { items: [], avisos: ["Elegí al menos un género."] };
  if (cfg.artistas === "elegir" && cfg.artistasElegidos.length === 0) {
    return { items: [], avisos: ["Elegí al menos un artista, o cambiá a Top 50 primero o Todos."] };
  }

  const items: ItemSesion[] = [];
  const agotados = new Set<string>(); // clave: índice de bloque o "seguir"
  let segundo = 0;
  let numBloque = 0;
  let vuelta = 0;
  let paso = 0;
  let previo: TrackResumen | null = null;
  const sonaron = new Set<number>();

  const lleno = (enCurso = 0) => (porMinutos ? segundo >= totalSeg : items.length + enCurso >= totalCanciones);
  // Qué tan avanzada va la sesión (0 a 1) para la curva de BPM. Llega al
  // "hasta" un poco antes del final, así los últimos temas ya están ahí.
  const avance = (enCurso: number) => {
    const f = porMinutos ? segundo / totalSeg : (items.length + enCurso) / totalCanciones;
    return Math.min(1, Math.max(0, f / 0.9));
  };
  const objetivo = (enCurso: number): number | null => {
    if (cfg.modoBpm === "libre") return null;
    if (cfg.modoBpm === "estable") return cfg.bpmDesde;
    return cfg.bpmDesde + (cfg.bpmHasta - cfg.bpmDesde) * avance(enCurso);
  };

  for (let seguridad = 0; seguridad < 400 && !lleno(); seguridad++) {
    // Qué bloque toca ahora.
    let bloque: BloqueGenero;
    let origen: number | null;
    if (vuelta === 0 || !(cfg.alTerminar === "genero" && cfg.generoSeguir)) {
      const elegido = bloquesBase[paso % bloquesBase.length];
      bloque = elegido.b;
      origen = elegido.idx;
    } else {
      const ref = bloquesBase[0].b;
      bloque = nuevoBloque(cfg.generoSeguir, ref.minutos, ref.cantidad);
      origen = null;
    }
    const clave = origen == null ? "seguir" : String(origen);

    if (!agotados.has(clave)) {
      const lista = temasDelBloque(ctx.pool, cfg, bloque.genero_id, origen == null ? null : bloque);
      const nuevos: ItemSesion[] = [];
      let primeraElegida = false;
      let segBloque = 0;
      const metaSeg = bloque.minutos * 60;
      for (let k = 0; ; k++) {
        if (lleno(nuevos.length)) break;
        if (cfg.unidadBloque === "temas" ? k >= bloque.cantidad : segBloque >= metaSeg) break;
        const obj = objetivo(nuevos.length);
        let t: TrackResumen | null = null;
        if (k === 0) {
          // Primera canción: la elegida (solo en la primera pasada) o automática.
          if (vuelta === 0 && bloque.primeraId) {
            t = lista.find((x) => x.id === bloque.primeraId && !ctx.usados.has(x.id)) ?? null;
            primeraElegida = !!t;
            if (!t)
              avisos.push(
                excluidos.has(bloque.primeraId)
                  ? `La primera canción elegida para ${nombreGenero(bloque.genero_id)} está en una lista que elegiste no repetir: se eligió otra.`
                  : `La primera canción elegida para ${nombreGenero(bloque.genero_id)} no está disponible: se eligió otra.`,
              );
          }
          if (!t) t = elegirPrimera(ctx, lista, obj, previo);
        } else {
          t = elegir(ctx, lista, obj, previo);
        }
        if (!t) {
          agotados.add(clave);
          avisos.push(`No quedan más temas de ${nombreGenero(bloque.genero_id)} con lo elegido: ese bloque quedó más corto.`);
          break;
        }
        const dur = duracionDe(t);
        // Un tema que pasaría más de la mitad afuera del tiempo ya no entra
        // (salvo que la sesión esté vacía).
        if (porMinutos && items.length + nuevos.length > 0 && segundo + dur / 2 > totalSeg) {
          segundo = totalSeg;
          break;
        }
        // Lo mismo con los minutos de cada género.
        if (cfg.unidadBloque === "minutos" && nuevos.length > 0 && segBloque + dur / 2 > metaSeg) break;
        ctx.usados.add(t.id);
        nuevos.push({ track: t, bloque: numBloque, genero_id: bloque.genero_id, origen, objetivoBpm: obj });
        segundo += dur;
        segBloque += dur;
        previo = t;
      }
      if (nuevos.length > 0) {
        const ordenados = ordenarBloque(nuevos, cfg, primeraElegida);
        items.push(...ordenados);
        previo = ordenados[ordenados.length - 1].track;
        if (origen != null) sonaron.add(origen);
        numBloque++;
      }
    }

    paso++;
    if (vuelta === 0 && paso >= bloquesBase.length) {
      vuelta = 1;
      paso = 0;
    }
    const claves =
      vuelta > 0 && cfg.alTerminar === "genero" && cfg.generoSeguir ? ["seguir"] : bloquesBase.map((x) => String(x.idx));
    if (vuelta > 0 && claves.every((c) => agotados.has(c))) break;
  }

  const lejos = items.filter((i) => i.objetivoBpm != null && i.track.bpm != null && Math.abs(i.track.bpm - i.objetivoBpm) > 15);
  if (lejos.length > 0) {
    const gens = [...new Set(lejos.map((i) => nombreGenero(i.genero_id)))];
    avisos.push(
      `${gens.join(", ")} no ${gens.length > 1 ? "tienen" : "tiene"} temas cerca del BPM pedido en algunos tramos: quedaron los más cercanos.`,
    );
  }
  if (items.length > 0 && !lleno()) {
    avisos.push(
      porMinutos
        ? `No alcanzaron los temas para cubrir ${cfg.minutos} min: la sesión dura ${formatearDuracionLarga(segundo)}.`
        : `No alcanzaron los temas para llegar a ${totalCanciones} canciones: quedaron ${items.length}.`,
    );
  }
  const afuera = bloquesBase.filter(({ idx }) => !sonaron.has(idx) && !agotados.has(String(idx)));
  if (afuera.length > 0) {
    avisos.push(`No entraron: ${afuera.map(({ b }) => nombreGenero(b.genero_id)).join(", ")}. Subí el total o bajá lo de cada género.`);
  }
  return { items, avisos: [...new Set(avisos)] };
}

/**
 * Cambia el tema del lugar `indice` por otro del mismo bloque (mismo
 * género, rango de BPM y artistas) que no esté ya en la sesión, cerca del
 * mismo BPM y (si está activado) con tonalidad compatible con los vecinos.
 * Elige al azar entre los 5 mejores, así tocar "Cambiar" varias veces va
 * mostrando opciones distintas.
 */
export function cambiarTema(
  items: ItemSesion[],
  indice: number,
  tracks: TrackResumen[],
  cfg: ConfigSesion,
  popularidad: Popularidad = new Map(),
  excluidos: Set<string> = new Set(),
): ItemSesion[] | null {
  const actual = items[indice];
  if (!actual) return null;
  const pool = prepararPool(excluidos.size > 0 ? tracks.filter((t) => !excluidos.has(t.id)) : tracks, cfg);
  const bloque = actual.origen != null ? (cfg.bloques[actual.origen] ?? null) : null;
  const enSesion = new Set(items.map((i) => i.track.id));
  const lista = temasDelBloque(pool, cfg, actual.genero_id, bloque?.genero_id === actual.genero_id ? bloque : null).filter(
    (t) => !enSesion.has(t.id),
  );
  if (lista.length === 0) return null;
  const previo = indice > 0 ? items[indice - 1].track : null;
  const siguiente = indice < items.length - 1 ? items[indice + 1].track : null;
  // Si el modo es libre, apuntar igual cerca del BPM del tema que sale.
  const objetivo = actual.objetivoBpm ?? actual.track.bpm ?? null;
  const ctx = {
    cfg: { ...cfg, modoBpm: cfg.modoBpm === "libre" ? ("estable" as const) : cfg.modoBpm },
    top: topPorGenero(tracks, popularidad),
  };
  const puntuados = lista
    .map((t) => {
      let p = puntaje(t, ctx, objetivo, previo, 0);
      if (cfg.tonalidad && siguiente && !tonalidadCompatible(t.key_armonica, siguiente.key_armonica)) p += 6;
      return { t, p };
    })
    .sort((a, b) => a.p - b.p)
    .slice(0, 5);
  const elegido = puntuados[Math.floor(Math.random() * puntuados.length)].t;
  return items.map((it, k) => (k === indice ? { ...it, track: elegido } : it));
}

/** Temas que se pueden elegir como primera canción de un bloque. */
export function candidatosPrimera(tracks: TrackResumen[], cfg: ConfigSesion, bloque: BloqueGenero): TrackResumen[] {
  return temasDelBloque(prepararPool(tracks, cfg), cfg, bloque.genero_id, bloque);
}

// ---- Guardado local (para no perder la sesión al cambiar de pantalla) ----

const CLAVE_LOCAL = "playlist.sesion.v1";

export interface SesionGuardadaLocal {
  cfg: ConfigSesion;
  items: { id: string; bloque: number; genero_id: string; origen: number | null; objetivoBpm: number | null }[];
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
        origen: i.origen,
        objetivoBpm: i.objetivoBpm,
      })),
      avisos,
    };
    localStorage.setItem(CLAVE_LOCAL, JSON.stringify(datos));
  } catch {
    // sin espacio o modo privado: no pasa nada, solo no se recuerda
  }
}

/** Borra la sesión recordada en este equipo (botón "Nueva sesión"). */
export function borrarSesionLocal() {
  try {
    localStorage.removeItem(CLAVE_LOCAL);
  } catch {
    // nada que hacer
  }
}

export function leerSesionLocal(): SesionGuardadaLocal | null {
  try {
    const crudo = localStorage.getItem(CLAVE_LOCAL);
    if (!crudo) return null;
    const datos = JSON.parse(crudo) as SesionGuardadaLocal;
    if (!datos?.cfg || !Array.isArray(datos.items)) return null;
    const cfg: ConfigSesion = { ...CONFIG_INICIAL, ...datos.cfg };
    // Sesiones guardadas antes de los minutos/BPM/primera por género.
    cfg.bloques = (cfg.bloques ?? []).map((b) => ({
      ...nuevoBloque(b.genero_id, MINUTOS_POR_GENERO_INICIAL, TEMAS_POR_GENERO_INICIAL),
      ...b,
    }));
    cfg.artistasElegidos = Array.isArray(cfg.artistasElegidos) ? cfg.artistasElegidos : [];
    cfg.excluirListas = Array.isArray(cfg.excluirListas) ? cfg.excluirListas : [];
    const items = datos.items.map((i) => ({ ...i, origen: i.origen ?? null }));
    return { ...datos, cfg, items };
  } catch {
    return null;
  }
}

/** "01", "02"… (tres cifras si son más de 99). */
export function numeroOrden(i: number, total: number): string {
  return String(i + 1).padStart(total > 99 ? 3 : 2, "0");
}
