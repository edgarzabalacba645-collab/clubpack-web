import { obtenerUrlDescarga, obtenerUrlsEscucha } from "./api";
import { supabase } from "./supabase";

/**
 * Escuchar sin conexión, sin gastar datos — para TODOS los usuarios
 * (a diferencia de la descarga real de verdad, que es solo DJ — ver
 * requiere_puede_descargar en el backend). Esto no es eso: no deja un
 * MP3 normal en el celular, guarda el audio cifrado en IndexedDB y solo
 * esta misma app lo puede volver a convertir en sonido. Es "ahorrar
 * datos", no "llevarte el archivo".
 *
 * Un mismo track puede estar guardado por más de un motivo a la vez
 * ("origenes": "manual" si el usuario tocó el ícono en un tema suelto,
 * o "playlist:<id>" si vino de "Guardar offline" en una playlist
 * completa) — así, borrar una playlist no te borra un tema que también
 * guardaste a mano, y viceversa. El audio en sí (y su espacio) recién
 * se borra cuando el último origen que lo sostenía desaparece.
 *
 * Nombre de la base a propósito con el prefijo "clubpack" (igual que la
 * key de localStorage) — ver nota de branding en catalogo-colaborativo-djs.
 */

const DB_NOMBRE = "clubpack_offline";
const DB_VERSION = 1;
const STORE_CLAVE = "clave";
const STORE_AUDIOS = "audios";
const ID_CLAVE_DISPOSITIVO = "dispositivo";

export interface TrackOfflineMeta {
  id: string;
  titulo: string;
  artista_original: string | null;
  remixer: string | null;
  bpm: number | null;
  duracion_seg: number | null;
  genero_nombre: string | null;
  portada_url: string | null;
}

interface RegistroOffline {
  id: string;
  meta: TrackOfflineMeta;
  iv: ArrayBuffer;
  audioCifrado: Blob;
  bytes: number;
  peaks: number[] | null;
  fecha_guardado: string;
  /** "manual" (ícono en un tema suelto) y/o "playlist:<playlist_id>". */
  origenes: string[];
}

/** Resumen sin el blob/iv — lo que necesita la pantalla "Sin conexión" para listar. */
export interface ItemOffline {
  meta: TrackOfflineMeta;
  bytes: number;
  fecha_guardado: string;
  origenes: string[];
}

// Una sola conexión a IndexedDB para toda la app, reusada en cada
// llamada. Antes cada función abría una conexión nueva y nunca la
// cerraba — en reproducción continua eso sumaba 1-2 conexiones colgadas
// por tema (la precarga del siguiente + la reproducción), más las de los
// íconos de cada pantalla, todas vivas hasta cerrar la app.
let conexionDB: Promise<IDBDatabase> | null = null;

function abrirDB(): Promise<IDBDatabase> {
  if (conexionDB) return conexionDB;
  conexionDB = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NOMBRE, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CLAVE)) db.createObjectStore(STORE_CLAVE);
      if (!db.objectStoreNames.contains(STORE_AUDIOS)) db.createObjectStore(STORE_AUDIOS, { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Si otra pestaña necesita actualizar la base, o el navegador la
      // cierra por su cuenta, se suelta y la próxima llamada abre otra.
      db.onversionchange = () => {
        db.close();
        conexionDB = null;
      };
      db.onclose = () => {
        conexionDB = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      conexionDB = null;
      reject(req.error);
    };
  });
  return conexionDB;
}

function prom<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Espera a que una transacción de escritura termine de verdad (todas sus
 * operaciones confirmadas) — más prolijo que colgar un get de más atrás
 * de cada put/delete solo para tener algo que esperar. */
function completarTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function obtenerClave(db: IDBDatabase): Promise<CryptoKey> {
  const tx = db.transaction(STORE_CLAVE, "readonly");
  const existente = await prom(tx.objectStore(STORE_CLAVE).get(ID_CLAVE_DISPOSITIVO) as IDBRequest<ArrayBuffer>);
  if (existente) {
    return crypto.subtle.importKey("raw", existente, { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
  }
  const clave = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const bytes = await crypto.subtle.exportKey("raw", clave);
  const txw = db.transaction(STORE_CLAVE, "readwrite");
  txw.objectStore(STORE_CLAVE).put(bytes, ID_CLAVE_DISPOSITIVO);
  await completarTx(txw);
  return clave;
}

// ------------------------------------------------------------
// Notificación a los componentes que muestran estado offline (ícono en
// ListaTracks, botón de playlist, pantalla "Sin conexión") — sin esto,
// cada uno tendría que refrescar a lo loco o quedar desactualizado tras
// una acción hecha en OTRA pantalla.
// ------------------------------------------------------------
type Escucha = () => void;
const escuchas = new Set<Escucha>();
function notificar() {
  escuchas.forEach((cb) => cb());
}
export function onCambioOffline(cb: Escucha): () => void {
  escuchas.add(cb);
  return () => escuchas.delete(cb);
}

/** Lo mínimo que hace falta para guardar un track offline — TrackResumen
 * (Catálogo/Favoritos/Novedades) cumple esto de sobra; el tipo más chico
 * que usa PlaylistsPage (sin portada/género) también, con esos dos en
 * null. */
export interface TrackParaOffline {
  id: string;
  titulo: string;
  artista_original: string | null;
  remixer: string | null;
  bpm?: number | null;
  duracion_seg: number | null;
  portada_url?: string | null;
  generos?: { nombre: string } | null;
}

function metaDesde(track: TrackParaOffline): TrackOfflineMeta {
  return {
    id: track.id,
    titulo: track.titulo,
    artista_original: track.artista_original,
    remixer: track.remixer,
    bpm: track.bpm ?? null,
    duracion_seg: track.duracion_seg,
    genero_nombre: track.generos?.nombre ?? null,
    portada_url: track.portada_url ?? null,
  };
}

/** Lista completa (sin los bytes de audio) — para la pantalla "Sin conexión". */
export async function listarGuardados(): Promise<ItemOffline[]> {
  const db = await abrirDB();
  const tx = db.transaction(STORE_AUDIOS, "readonly");
  const filas = await prom(tx.objectStore(STORE_AUDIOS).getAll() as IDBRequest<RegistroOffline[]>);
  return filas.map((f) => ({ meta: f.meta, bytes: f.bytes, fecha_guardado: f.fecha_guardado, origenes: f.origenes }));
}

/** Suma de bytes guardados — informativo, sin ningún límite impuesto por la app. */
export async function espacioUsadoBytes(): Promise<number> {
  const items = await listarGuardados();
  return items.reduce((acc, it) => acc + it.bytes, 0);
}

async function leerRegistro(db: IDBDatabase, id: string): Promise<RegistroOffline | undefined> {
  const tx = db.transaction(STORE_AUDIOS, "readonly");
  return prom(tx.objectStore(STORE_AUDIOS).get(id) as IDBRequest<RegistroOffline | undefined>);
}

/** ¿Este track está guardado por CUALQUIER motivo? (uso interno, para decidir cómo reproducir). */
export async function estaCacheado(id: string): Promise<boolean> {
  const db = await abrirDB();
  return !!(await leerRegistro(db, id));
}

/** ¿El USUARIO lo guardó a mano (ícono de un tema suelto)? Es lo que refleja el ícono — a
 * propósito no cuenta el origen "playlist:…": guardar una playlist entera no prende el
 * ícono de cada tema suelto en el Catálogo, para no confundir "esto lo elegí yo" con
 * "esto vino de guardar una lista completa". */
export async function esGuardadoManual(id: string): Promise<boolean> {
  const db = await abrirDB();
  const reg = await leerRegistro(db, id);
  return !!reg?.origenes.includes("manual");
}

/** Estado sin conexión de todos los temas en una sola lectura:
 * `todos` = guardados por cualquier motivo (a mano o por una lista
 * completa) — es lo que pinta el tilde, porque para quien escucha lo que
 * importa es "este tema anda sin conexión" (Edgar lo pidió el 14/12/2026:
 * los temas de sus listas guardadas no mostraban el tilde en el Catálogo).
 * `manual` = los que tocó en un tema suelto — es lo único que el botón de
 * cada tema puede sacar; los que vienen de una lista se sacan quitando la
 * lista. */
export async function listarEstadoOffline(): Promise<{ todos: Set<string>; manual: Set<string> }> {
  const items = await listarGuardados();
  return {
    todos: new Set(items.map((it) => it.meta.id)),
    manual: new Set(items.filter((it) => it.origenes.includes("manual")).map((it) => it.meta.id)),
  };
}

export const AVISO_OFFLINE_POR_LISTA =
  "Este tema está guardado sin conexión porque es parte de una lista que guardaste completa. Para sacarlo, quitá esa lista de sin conexión en Playlists.";

/** Ids con origen "manual" — para que el ícono de cada tema en pantalla
 * sepa su estado con una sola lectura, en vez de una consulta a
 * IndexedDB por fila visible. */
export async function listarIdsManualOffline(): Promise<Set<string>> {
  const items = await listarGuardados();
  return new Set(items.filter((it) => it.origenes.includes("manual")).map((it) => it.meta.id));
}

/** Ids que tienen guardado el origen de ESTA playlist puntual
 * ("playlist:<id>") — para pintar el ícono de "sin conexión" de cada
 * tema dentro de una playlist desplegada (PlaylistsPage), reflejando
 * de dónde está guardado CADA tema de verdad (no solo "a mano": si la
 * playlist entera se bajó, sus temas también deberían verse guardados,
 * aunque nadie haya tocado el ícono suelto de ninguno). A diferencia
 * de playlistGuardadaOffline (que contesta "¿TODA la playlist está?"
 * para el botón grande), esto es por tema — útil también si se agregó
 * un tema nuevo a una playlist ya bajada y todavía no se volvió a
 * bajar: ese quedaría sin pintar, el resto sí, reflejando la realidad. */
export async function listarIdsConOrigenPlaylist(playlistId: string): Promise<Set<string>> {
  const items = await listarGuardados();
  const origen = `playlist:${playlistId}`;
  return new Set(items.filter((it) => it.origenes.includes(origen)).map((it) => it.meta.id));
}

/** ¿Toda la playlist está guardada offline? Para el botón de PlaylistsPage.
 *
 * Si la lista ya se había guardado (algún tema tiene su origen
 * "playlist:<id>") y los temas que le faltan ese origen YA están en el
 * equipo por otro motivo (p.ej. guardados a mano desde el Catálogo),
 * la lista cuenta como guardada completa y se les suma el origen sin
 * volver a bajar nada. Edgar lo notó el 14/12/2026: sumaba a una lista
 * guardada un tema que ya tenía sin conexión y la lista dejaba de verse
 * completa hasta tocar otra vez el botón. Si NINGÚN tema tiene el
 * origen de la lista, no se la da por guardada aunque todos estén en el
 * equipo: así "Quitar" la lista sigue funcionando (si no, al quitarla
 * se volvería a marcar sola). */
export async function playlistGuardadaOffline(playlistId: string, trackIds: string[]): Promise<boolean> {
  if (trackIds.length === 0) return false;
  const db = await abrirDB();
  const origen = `playlist:${playlistId}`;
  let algunoConOrigen = false;
  const sinOrigen: RegistroOffline[] = [];
  for (const id of trackIds) {
    const reg = await leerRegistro(db, id);
    if (!reg) return false; // falta bajar este tema
    if (reg.origenes.includes(origen)) algunoConOrigen = true;
    else sinOrigen.push(reg);
  }
  if (!algunoConOrigen) return false;
  if (sinOrigen.length > 0) {
    const tx = db.transaction(STORE_AUDIOS, "readwrite");
    for (const reg of sinOrigen) {
      tx.objectStore(STORE_AUDIOS).put({ ...reg, origenes: [...reg.origenes, origen] });
    }
    await completarTx(tx);
    notificar();
  }
  return true;
}

/**
 * Guarda un track para escucharlo sin conexión (cifrado). Si ya estaba
 * guardado por otro motivo, no vuelve a bajar nada — solo suma el origen
 * nuevo a la lista existente.
 */
export async function guardarOffline(track: TrackParaOffline, origen: string): Promise<void> {
  const db = await abrirDB();
  const existente = await leerRegistro(db, track.id);

  if (existente) {
    if (existente.origenes.includes(origen)) return; // ya estaba, nada que hacer
    existente.origenes = [...existente.origenes, origen];
    const tx = db.transaction(STORE_AUDIOS, "readwrite");
    tx.objectStore(STORE_AUDIOS).put(existente);
    await completarTx(tx);
    notificar();
    return;
  }

  const [clave, { url, duracion_seg, peaks }] = await Promise.all([
    obtenerClave(db),
    // registrar=false: es la misma llamada que ya usa el player para
    // escuchar — no cuenta como descarga real ni exige licencia DJ.
    obtenerUrlDescarga(track.id, false),
  ]);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo bajar el audio (${res.status}).`);
  const datos = await res.arrayBuffer();

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, clave, datos);
  const audioCifrado = new Blob([cifrado]);

  const registro: RegistroOffline = {
    id: track.id,
    meta: metaDesde({ ...track, duracion_seg: duracion_seg ?? track.duracion_seg }),
    iv: iv.buffer,
    audioCifrado,
    bytes: audioCifrado.size,
    peaks: peaks ?? null,
    fecha_guardado: new Date().toISOString(),
    origenes: [origen],
  };

  const tx = db.transaction(STORE_AUDIOS, "readwrite");
  tx.objectStore(STORE_AUDIOS).put(registro);
  await completarTx(tx);
  notificar();
}

async function quitarOrigenDe(db: IDBDatabase, id: string, origen: string): Promise<void> {
  const reg = await leerRegistro(db, id);
  if (!reg) return;
  const restantes = reg.origenes.filter((o) => o !== origen);
  const tx = db.transaction(STORE_AUDIOS, "readwrite");
  if (restantes.length === 0) {
    tx.objectStore(STORE_AUDIOS).delete(id);
  } else {
    tx.objectStore(STORE_AUDIOS).put({ ...reg, origenes: restantes });
  }
  await completarTx(tx);
}

/** Saca el origen "manual" de un track (lo borra del todo si no le quedan otros origenes). */
export async function quitarOffline(id: string): Promise<void> {
  const db = await abrirDB();
  await quitarOrigenDe(db, id, "manual");
  notificar();
}

/** Guarda offline todos los tracks de una playlist de una sola vez. */
export async function guardarOfflinePlaylist(playlistId: string, tracks: TrackParaOffline[]): Promise<void> {
  const origen = `playlist:${playlistId}`;
  for (const t of tracks) {
    await guardarOffline(t, origen);
  }
}

/** Saca el origen de una playlist de TODOS los tracks que lo tengan — se
 * llama al borrar la playlist (o al desmarcar "Guardar offline" sin
 * borrarla). Los tracks que además estén guardados a mano (u otra
 * playlist) no se tocan, solo pierden este origen puntual. */
export async function quitarOfflinePlaylist(playlistId: string): Promise<void> {
  const db = await abrirDB();
  const origen = `playlist:${playlistId}`;
  const tx = db.transaction(STORE_AUDIOS, "readonly");
  const filas = await prom(tx.objectStore(STORE_AUDIOS).getAll() as IDBRequest<RegistroOffline[]>);
  const afectados = filas.filter((f) => f.origenes.includes(origen));
  for (const f of afectados) {
    await quitarOrigenDe(db, f.id, origen);
  }
  if (afectados.length > 0) notificar();
}

/** Borra un item entero sin importar qué origenes tuviera — para el
 * botón "Quitar" de la pantalla "Sin conexión" (gestión directa). */
export async function borrarOfflineDelTodo(id: string): Promise<void> {
  const db = await abrirDB();
  const tx = db.transaction(STORE_AUDIOS, "readwrite");
  tx.objectStore(STORE_AUDIOS).delete(id);
  await completarTx(tx);
  notificar();
}

// Blob URLs de audio offline creadas acá y todavía vivas. Ya NO se
// libera la anterior apenas se pide una nueva (como se hacía antes): la
// precarga del tema siguiente arranca apenas empieza a sonar el actual,
// así que eso liberaba justo la URL del tema QUE ESTABA SONANDO. Ahora el
// reproductor avisa cuándo una URL ya no la usa nadie (ver
// liberarUrlReproduccion y su uso en lib/player.tsx).
const blobUrlsVivas = new Set<string>();

/** Libera una URL que devolvió obtenerUrlReproduccion, si era un blob:
 * local de audio offline. Con una URL firmada normal (o cualquier otra
 * que no haya creado este archivo) no hace nada. */
export function liberarUrlReproduccion(url: string | null | undefined): void {
  if (!url || !blobUrlsVivas.has(url)) return;
  blobUrlsVivas.delete(url);
  URL.revokeObjectURL(url);
}

/**
 * Punto único de resolución de URL para reproducir: si el track está
 * guardado offline (por cualquier origen), descifra en memoria y
 * devuelve un blob: URL local, SIN pegarle a la red — ahorra datos haya
 * o no haya wifi. Si no está guardado, cae en la resolución normal
 * (misma forma de respuesta que obtenerUrlDescarga).
 *
 * Quien recibe un blob: URL de acá es responsable de devolverlo con
 * liberarUrlReproduccion cuando ya no lo use (el reproductor lo hace solo).
 */
/**
 * URLs firmadas pedidas hace poco (por un toque o por la precarga del
 * tema siguiente), para que elegir a mano un tema que ya se pidió arranque
 * sin esperar al servidor (23/12/2026, Edgar: "tarda unos 2 segundos para
 * arrancar el tema"). Solo se reusan si tienen menos de 10 minutos: la URL
 * vale 30, así que le quedan 20 o más para sonar entera. La precarga y el
 * avance solo (resolverUrl del reproductor) siempre piden una nueva, porque
 * el reproductor la guarda hasta 25 minutos (ver VIGENCIA_PRECARGA_MS).
 */
const REUSO_URL_MS = 10 * 60 * 1000;
/** peaks undefined = la URL vino de la precarga de pantalla (sin onda):
 * al tocar el tema se trae la onda directo de la base, que está cerca. */
interface UrlReciente {
  url: string;
  duracion_seg: number | null;
  peaks: number[] | null | undefined;
  pedidaEn: number;
}
const urlsRecientes = new Map<string, UrlReciente>();

function guardarReciente(id: string, entrada: UrlReciente) {
  urlsRecientes.delete(id); // reinsertar al final: el más viejo queda primero
  urlsRecientes.set(id, entrada);
  // Que no crezca sin límite en una sesión larga (una página son 40).
  while (urlsRecientes.size > 150) {
    const masVieja = urlsRecientes.keys().next().value;
    if (masVieja === undefined) break;
    urlsRecientes.delete(masVieja);
  }
}

/**
 * Precarga de pantalla (24/12/2026, Edgar: después de unificar las consultas
 * del servidor "casi no se nota la mejoría"). En los logs, el pedido de la
 * URL al servidor (Render, en EE.UU., con CPU mínima) seguía llevando ~0,7-1,1 s
 * por toque. Ahora las páginas avisan qué temas hay en pantalla y se piden
 * todas sus URLs juntas en UN pedido; al tocar uno ya está, y solo falta su
 * onda, que se trae de la base (São Paulo) en ~0,1 s. Las URLs valen 30
 * minutos y se reusan 10 (REUSO_URL_MS); pasado eso se vuelven a pedir.
 */
const pendientesPrecarga = new Set<string>();
const enCaminoPrecarga = new Set<string>();
let timerPrecarga: ReturnType<typeof setTimeout> | null = null;

export function precargarUrlsEscucha(ids: string[]): void {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  const ahora = Date.now();
  for (const id of ids) {
    const e = urlsRecientes.get(id);
    // Un minuto de margen: que no venza justo entre la precarga y el toque.
    if (e && ahora - e.pedidaEn < REUSO_URL_MS - 60_000) continue;
    if (enCaminoPrecarga.has(id)) continue;
    pendientesPrecarga.add(id);
  }
  if (pendientesPrecarga.size === 0) return;
  // Espera un momento: al filtrar o pasar de página la lista cambia varias
  // veces seguidas y alcanza con pedir la última.
  if (timerPrecarga) clearTimeout(timerPrecarga);
  timerPrecarga = setTimeout(() => {
    timerPrecarga = null;
    void enviarPrecarga();
  }, 400);
}

async function enviarPrecarga() {
  const lote = Array.from(pendientesPrecarga).slice(-60);
  pendientesPrecarga.clear();
  if (lote.length === 0) return;
  lote.forEach((id) => enCaminoPrecarga.add(id));
  try {
    const r = await obtenerUrlsEscucha(lote);
    const ahora = Date.now();
    for (const [id, u] of Object.entries(r.urls)) {
      const previa = urlsRecientes.get(id);
      guardarReciente(id, {
        url: u.url,
        duracion_seg: u.duracion_seg ?? previa?.duracion_seg ?? null,
        peaks: previa?.peaks,
        pedidaEn: ahora,
      });
    }
  } catch {
    // Sin precarga no pasa nada: al tocar se pide como siempre.
  } finally {
    lote.forEach((id) => enCaminoPrecarga.delete(id));
  }
}

export async function obtenerUrlReproduccion(
  id: string,
  opciones?: { reusarReciente?: boolean },
): Promise<{ url: string; duracion_seg: number | null; peaks: number[] | null }> {
  const db = await abrirDB();
  const reg = await leerRegistro(db, id);
  if (reg) {
    const clave = await obtenerClave(db);
    const datosCifrados = await reg.audioCifrado.arrayBuffer();
    const datos = await crypto.subtle.decrypt({ name: "AES-GCM", iv: reg.iv }, clave, datosCifrados);
    const blobUrl = URL.createObjectURL(new Blob([datos], { type: "audio/mpeg" }));
    blobUrlsVivas.add(blobUrl);
    return { url: blobUrl, duracion_seg: reg.meta.duracion_seg, peaks: reg.peaks };
  }
  if (opciones?.reusarReciente) {
    const reciente = urlsRecientes.get(id);
    if (reciente && Date.now() - reciente.pedidaEn < REUSO_URL_MS) {
      if (reciente.peaks !== undefined) {
        return { url: reciente.url, duracion_seg: reciente.duracion_seg, peaks: reciente.peaks };
      }
      // Vino de la precarga de pantalla, sin onda: se trae directo de la
      // base. Si falla, sigue el camino de siempre (abajo).
      const { data, error } = await supabase
        .from("tracks")
        .select("peaks, duracion_seg")
        .eq("id", id)
        .maybeSingle();
      if (!error && data) {
        const fila = data as { peaks: number[] | null; duracion_seg: number | null };
        const peaks = fila.peaks ?? null;
        const duracion_seg = fila.duracion_seg ?? reciente.duracion_seg;
        reciente.peaks = peaks;
        reciente.duracion_seg = duracion_seg;
        return { url: reciente.url, duracion_seg, peaks };
      }
    }
  }
  const r = await obtenerUrlDescarga(id, false);
  const resultado = { url: r.url, duracion_seg: r.duracion_seg, peaks: r.peaks };
  guardarReciente(id, { ...resultado, pedidaEn: Date.now() });
  return resultado;
}

/** Cuando el admin le cambia el nombre a un género, los temas guardados
 * sin conexión EN ESTE equipo guardaron el nombre viejo (se copia al
 * guardar, para poder mostrarlo sin internet) — esto lo pone al día. */
export async function renombrarGeneroOffline(viejo: string, nuevo: string): Promise<void> {
  if (viejo === nuevo) return;
  const db = await abrirDB();
  const tx = db.transaction(STORE_AUDIOS, "readonly");
  const filas = await prom(tx.objectStore(STORE_AUDIOS).getAll() as IDBRequest<RegistroOffline[]>);
  const afectados = filas.filter((f) => f.meta.genero_nombre === viejo);
  if (afectados.length === 0) return;
  const txw = db.transaction(STORE_AUDIOS, "readwrite");
  for (const f of afectados) {
    txw.objectStore(STORE_AUDIOS).put({ ...f, meta: { ...f.meta, genero_nombre: nuevo } });
  }
  await new Promise<void>((resolve, reject) => {
    txw.oncomplete = () => resolve();
    txw.onerror = () => reject(txw.error);
  });
  notificar();
}
