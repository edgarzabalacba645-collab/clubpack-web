import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import WaveSurfer from "wavesurfer.js";
import { supabase } from "./supabase";
import { liberarUrlReproduccion, obtenerUrlReproduccion } from "./offline";
import { urlImagen, urlImagenCacheada } from "./api";

/**
 * "Seguir donde estabas" (pedido de Edgar, 19/12/2026): Android/HyperOS a
 * veces cierra Chrome entero a mitad de un tema (memoria, ahorro de
 * batería) y al volver a abrir la app arrancaba de cero. Mientras suena
 * algo se guarda en localStorage la cola, el tema y el segundo; si la app
 * se vuelve a abrir sin nada sonando, la barra de abajo ofrece retomar
 * con un toque (hace falta el toque: Chrome no deja arrancar audio solo).
 * Se borra cuando el usuario cierra el reproductor o la cola termina.
 */
const CLAVE_SEGUIR = "playlist_seguir_donde_estabas";
const VIGENCIA_SEGUIR_MS = 24 * 60 * 60 * 1000;
const MAX_COLA_GUARDADA = 300;

export interface SesionGuardada {
  track: TrackCola;
  cola: TrackCola[];
  seg: number;
  guardado: number;
}

function soloCamposCola(t: TrackCola): TrackCola {
  return {
    id: t.id,
    titulo: t.titulo,
    artista_original: t.artista_original,
    remixer: t.remixer,
    duracion_seg: t.duracion_seg,
    portada_url: t.portada_url,
    bpm: t.bpm ?? null,
    key_armonica: t.key_armonica ?? null,
  };
}

function leerSesionGuardada(): SesionGuardada | null {
  try {
    const crudo = localStorage.getItem(CLAVE_SEGUIR);
    if (!crudo) return null;
    const s = JSON.parse(crudo) as SesionGuardada;
    if (!s?.track?.id || !Array.isArray(s.cola) || Date.now() - s.guardado > VIGENCIA_SEGUIR_MS) {
      localStorage.removeItem(CLAVE_SEGUIR);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

function escribirSesionGuardada(s: SesionGuardada | null) {
  try {
    if (s) localStorage.setItem(CLAVE_SEGUIR, JSON.stringify(s));
    else localStorage.removeItem(CLAVE_SEGUIR);
  } catch {
    /* sin localStorage no hay "seguir donde estabas", nada más */
  }
}

/** Imagen de la pantalla bloqueada cuando el tema no tiene portada propia
 * (o todavía no llegó su URL firmada): el ícono de la app. */
const ARTWORK_POR_DEFECTO: MediaImage[] = [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
];

/** Las URLs firmadas de R2 para escuchar vencen a los 30 minutos (ver
 * /tracks/{id}/descarga en el backend). Una precarga más vieja que esto
 * no se usa: con un tema largo (un set de más de media hora) la URL
 * precargada llegaba vencida al final y la cola se cortaba ahí. */
const VIGENCIA_PRECARGA_MS = 25 * 60 * 1000;

// Clave de localStorage para recordar la preferencia de "reproducción
// continua" (ver modoContinuo más abajo) de un navegador al otro — mismo
// patrón que clubpack-tema en lib/theme.tsx. A pedido de Edgar la
// reproducción continua arranca ACTIVADA por defecto para quien nunca la
// tocó; quien la apaga explícitamente mantiene esa elección.
const CLAVE_MODO_CONTINUO = "clubpack-modo-continuo";

function modoContinuoInicial(): boolean {
  try {
    const guardado = localStorage.getItem(CLAVE_MODO_CONTINUO);
    if (guardado === "1") return true;
    if (guardado === "0") return false;
  } catch {
    /* localStorage puede no estar disponible — se sigue con el default */
  }
  return true;
}

/**
 * Datos livianos de un track para la cola de reproducción continua —
 * sin URL: la URL firmada de cada uno se pide recién cuando le toca el
 * turno (vencen rápido, no tiene sentido pedirlas todas de una).
 */
export interface TrackCola {
  id: string;
  titulo: string;
  artista_original: string | null;
  remixer: string | null;
  duracion_seg: number | null;
  /** Key en R2 (ver components/Portada.tsx) — null si el track no tiene
   * carátula propia, en cuyo caso Portada ya muestra la genérica. */
  portada_url: string | null;
  /** Opcionales: para mostrar BPM y tonalidad en el reproductor (ver
   * lib/bpmKey.ts). Si faltan, se piden a la base. */
  bpm?: number | null;
  key_armonica?: string | null;
}

/** Lo que hace falta para reproducir un track puntual: la URL firmada
 * más, si ya se calcularon (ver audio.py::calcular_peaks en el backend),
 * la envolvente de volumen y la duración real — con esas dos, wavesurfer
 * puede dibujar la onda y arrancar en streaming nativo SIN tener que
 * bajar y decodificar el archivo entero primero. Si peaks viene null
 * (temas viejos todavía sin backfill), el player simplemente tarda lo de
 * siempre para ESE tema puntual — no rompe nada. */
export interface ResolucionTrack {
  url: string;
  duracion_seg?: number | null;
  peaks?: number[] | null;
}

export interface TrackReproduccion extends TrackCola {
  url: string;
  peaks?: number[] | null;
}

export type EstadoReproduccion = "cargando" | "sonando" | "pausado";

/**
 * Audio de silencio digital puro, para sonar en loop mientras haya
 * reproducción activa.
 *
 * Por qué hace falta: investigando por qué la notificación/controles de
 * la pantalla de bloqueo desaparecen en Android durante reproducción
 * continua, encontramos reportes de otros devs con el mismo síntoma
 * exacto — la causa es que ANDROID/CHROME CORTA LA SESIÓN DE AUDIO EN
 * SEGUNDO PLANO APENAS SE CAMBIA EL "src" DEL <audio>, que es
 * EXACTAMENTE lo que hacemos en cada cambio de tema (ver ws.load() más
 * abajo). El arreglo documentado (mismo mecanismo que usan varios
 * reproductores web): mantener un SEGUNDO <audio>, de puro silencio,
 * sonando en loop todo el tiempo que haya reproducción activa, para que
 * en el hueco entre temas la pestaña siga teniendo una reproducción en
 * curso. No le cambiamos el src nunca, así que nunca sufre el corte.
 *
 * DURACIÓN: 10 segundos, y NO los 0.2s que tenía antes (arreglo del
 * cierre de la app entera tras 6-7 temas en el POCO M6 Pro / HyperOS de
 * Edgar). Chrome clasifica cada <audio> según su duración: los de 5
 * segundos o menos los trata como un sonido "pasajero" (tipo aviso), no
 * como música — y una sesión que solo tiene audios pasajeros deja de
 * ser "controlable": Chrome saca la notificación de reproducción y suelta
 * el servicio en primer plano que le avisa a Android "esta app está
 * reproduciendo música, no la mates". Con el silencio de 0.2s, en CADA
 * cambio de tema (el tema principal deja de existir un instante mientras
 * cambia de src) lo único que quedaba sonando era ese audio pasajero, así
 * que la sesión dejaba de contar como música justo ahí. Con el celular
 * bloqueado, Android no siempre deja volver a levantar ese servicio desde
 * segundo plano — por eso la notificación desaparecía después de unos
 * temas y, ya sin esa protección, HyperOS terminaba cerrando la app
 * entera al rato. Con más de 5s, Chrome lo trata como música y la sesión
 * sigue siendo controlable (con notificación y servicio) también en el
 * hueco entre temas.
 *
 * Se arma en el momento (encabezado WAV + ceros: 8kHz, mono, 16 bits) en
 * vez de embeberlo en base64 — 10s pesarían ~210KB de texto en el bundle;
 * así ocupa 160KB en memoria una sola vez y nada en la descarga. Todo
 * ceros, así que el salto del loop no tiene ningún click posible (el
 * WAV embebido anterior además venía truncado — ver el historial).
 */
const SILENCIO_SEGUNDOS = 10;
// PAUSA BLANDA (12/12/2026): con el celular bloqueado, una pausa NO pausa
// el <audio> del tema: lo deja corriendo con el volumen en 0 y guarda la
// posición; al reanudar vuelve a esa posición y sube el volumen. Motivo:
// en el POCO M6 Pro de Edgar, Android no deja volver a ARRANCAR un tema
// pausado con la pantalla bloqueada (se probó incluso con la app
// reteniendo el audio: igual no sonó), así que la única forma de reanudar
// ahí es no haberlo frenado nunca. Pasados estos minutos se hace la pausa
// real, para no gastar batería ni seguir bajando datos de más. Con la app
// a la vista la pausa es la normal de siempre.
const MINUTOS_PAUSA_BLANDA = 3;
// Volumen de la pausa blanda: casi nada (unos -66 dB, no se oye), pero NO
// cero. Con volumen 0 Chrome trata el tema como "mudo": lo saca de la
// sesión de audio de Android y, al subirle el volumen con el celular
// bloqueado, no vuelve a sonar hasta desbloquear (lo que vio Edgar el
// 13/12/2026: play no arrancaba y arrancaba solo al abrir la app).
const VOLUMEN_PAUSA_BLANDA = 0.0005;
// PAUSA CON EL CELULAR BLOQUEADO, versión 14/12/2026 (Edgar: desde el
// estéreo del auto, por Bluetooth, la pausa andaba pero play no). Con la
// pausa blanda el tema sigue corriendo mudo, así que para Chrome la música
// "sigue sonando": la notificación muestra el botón de pausa (por eso ahí
// andaba, tocarlo reanudaba) pero un PLAY explícito, como el que manda el
// estéreo, Chrome lo descarta sin avisarle a la página (en su código de
// Android, onPlay solo pasa si la sesión figura en pausa). Ahora, con la
// página oculta, la pausa es real y además se saca nuestro manejador de
// "play": así el play del estéreo o de la notificación lo resuelve Chrome
// mismo, reanudando el tema por su cuenta igual que cuando termina una
// llamada (eso ya se probó que funciona con el celular bloqueado). Para
// volver a la pausa blanda, poner esto en true.
const USAR_PAUSA_BLANDA = false;
let urlSilencio: string | null = null;

function obtenerUrlSilencio(): string {
  if (urlSilencio) return urlSilencio;
  const sampleRate = 8000;
  const bytesDatos = sampleRate * SILENCIO_SEGUNDOS * 2; // mono, 16 bits
  const buf = new ArrayBuffer(44 + bytesDatos); // el resto queda en cero = silencio
  const v = new DataView(buf);
  const texto = (pos: number, t: string) => {
    for (let i = 0; i < t.length; i++) v.setUint8(pos + i, t.charCodeAt(i));
  };
  texto(0, "RIFF");
  v.setUint32(4, 36 + bytesDatos, true);
  texto(8, "WAVE");
  texto(12, "fmt ");
  v.setUint32(16, 16, true); // tamaño del chunk fmt
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // bytes por segundo
  v.setUint16(32, 2, true); // bytes por muestra
  v.setUint16(34, 16, true); // bits por muestra
  texto(36, "data");
  v.setUint32(40, bytesDatos, true);
  urlSilencio = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  return urlSilencio;
}

/**
 * Fundido de SALIDA corto (~200ms) antes de cortar el tema actual para
 * pasar al siguiente/anterior — para el "Pick!!" que reportó Edgar en
 * cada cambio de tema. Pista clave que dio: el ruido parece venir
 * específicamente del BOTÓN de pasar de tema, no de que un tema termine
 * solo. Tiene sentido: wavesurfer reutiliza el MISMO <audio> toda la
 * sesión (ver el comentario grande, más abajo, en el useEffect que crea
 * wavesurfer) — ws.load() le cambia el "src" para el próximo tema, lo que
 * interrumpe DE GOLPE lo que estuviera sonando en ese instante. Si el
 * usuario tocó "siguiente" a mitad de un tema, ese corte cae en cualquier
 * punto de la onda — podía ser justo el instante más fuerte del tema — y
 * un corte abrupto así es, por sí solo, un click/pop. Dos intentos
 * anteriores con un FUNDIDO DE ENTRADA (ver el historial de este
 * archivo, ambos revertidos) no tocaban esto para nada: atacaban el
 * arranque del tema NUEVO, nunca el corte del que se estaba yendo.
 *
 * Cuando el tema termina SOLO (evento "finish"), en cambio, ya llegó a su
 * fin natural antes de que esto corra — wsRef.current.isPlaying() ya da
 * false en ese caso, así que esta función no tiene nada que atenuar y no
 * agrega ninguna demora (el "if" de abajo sale al toque).
 *
 * Al terminar, vuelve el volumen a 1 — el tema nuevo arranca con su
 * propio "ready"/"play" asumiendo volumen normal, así que nunca debe
 * quedar mudo por un fundido de salida que haya corrido antes.
 *
 * Con 60ms, Edgar confirmó que el ruido "desapareció casi completo,
 * en algunos temas no se escucha" — y pidió ampliar la duración para
 * taparlo del todo. Subido acá a 200ms (10 pasos, 20ms cada uno): sigue
 * corriendo en paralelo con el pedido/uso de la URL del próximo tema
 * (ver avanzarSiguiente/retrocederAnterior), así que no se siente como
 * demora extra salvo que la URL ya estuviera precargada y la red
 * respondiera en menos de 200ms — un margen que vale la pena para
 * tapar el corte del todo.
 */
async function fundirSalidaSiEstaSonando(ws: WaveSurfer | null, duracionMs = 200, pasos = 10) {
  if (!ws || !ws.isPlaying()) return;
  const intervaloMs = duracionMs / pasos;
  // Arranca desde el volumen actual (en una pausa blanda es casi 0).
  const inicial = ws.getVolume();
  for (let paso = pasos - 1; paso >= 0; paso--) {
    ws.setVolume((inicial * paso) / pasos);
    await new Promise<void>((resolve) => setTimeout(resolve, intervaloMs));
  }
  ws.setVolume(1);
}

interface ReproducirOpciones {
  /** Lista ordenada de la que forma parte este track (p.ej. el catálogo
   * filtrado tal cual se ve en pantalla en ese momento) — define qué
   * sigue cuando está activa la reproducción continua. Si no se pasa,
   * sigue valiendo la cola que ya hubiera. */
  cola?: TrackCola[];
  /** Cómo conseguir la URL firmada (+ peaks/duración si ya existen) de
   * cualquier track de la cola, dado su id — el reproductor la necesita
   * para avanzar solo al siguiente tema sin que la pantalla que lo inició
   * sea quien lo pida. */
  resolverUrl?: (id: string) => Promise<ResolucionTrack>;
}

interface PlayerContextValue {
  trackActual: TrackReproduccion | null;
  estado: EstadoReproduccion;
  error: string | null;
  /** Reproducción continua: al terminar un tema, sigue con el próximo
   * de la cola (la lista filtrada desde la que se arrancó) en vez de
   * parar. Se puede prender/apagar en cualquier momento. */
  modoContinuo: boolean;
  toggleModoContinuo: () => void;
  /** Ref callback para el <div> donde wavesurfer dibuja la onda — lo usa la barra del reproductor (ver AppShell). */
  contenedorRef: (el: HTMLDivElement | null) => void;
  reproducir: (track: TrackReproduccion, opciones?: ReproducirOpciones) => void;
  togglePlay: () => void;
  /** Pasar al siguiente/anterior tema de la cola activa (misma cola que
   * usa la reproducción continua y los botones de la pantalla de
   * bloqueo/auriculares — ver avanzarSiguiente/retrocederAnterior más
   * abajo) — para los botones ⏮ ⏭ de la barra del reproductor. Si no hay
   * siguiente/anterior en la cola, no hacen nada (siguiente() es la
   * excepción: igual que el control de la pantalla de bloqueo, si no hay
   * más temas después corta la reproducción). */
  siguiente: () => void;
  anterior: () => void;
  cerrar: () => void;
  /** Copia de solo lectura de la cola activa, para dibujar el panel
   * "A continuación" (ver BarraReproductor) — colaRef sigue siendo la
   * fuente de verdad que usan avanzarSiguiente/retrocederAnterior (no se
   * tocó nada de eso), esto es solo para que la UI se entere de cambios. */
  cola: TrackCola[];
  /** Suma temas al final de la cola activa sin interrumpir lo que suena
   * (botón "Agregar a la cola" del menú contextual). */
  agregarACola: (tracks: TrackCola[]) => void;
  /** Mezcla el orden de lo que sigue en la cola (todo lo que viene
   * DESPUÉS del tema actual) — el tema que está sonando no se toca. */
  mezclarCola: () => void;
  /** Vacía lo que sigue en la cola, dejando sonando (si hay) el tema
   * actual nada más — la reproducción continua simplemente corta al
   * terminarlo, como si esa fuera toda la cola. */
  vaciarCola: () => void;
  /** Saca un tema puntual de lo que sigue en la cola (no se puede sacar
   * el que está sonando ahora mismo). */
  quitarDeCola: (id: string) => void;
  /** Duración real del tema actual (ver el estado del mismo nombre) — para
   * la barra de progreso de ReproductorExpandido. null hasta que wavesurfer
   * la reporta (evento "ready"). */
  duracionRealSeg: number | null;
  /** Suscribe un callback a la posición de reproducción en vivo (en
   * segundos, varias veces por segundo mientras suena un tema) — devuelve
   * la función para desuscribirse. A propósito NO es parte reactiva del
   * contexto (ver progresoListenersRef en el Provider): solo se entera
   * quien llama a esto explícitamente. */
  suscribirseProgreso: (cb: (seg: number) => void) => () => void;
  /** Posición actual, leída una sola vez (no reactiva) — valor inicial
   * correcto antes del primer "timeupdate" tras suscribirse. */
  obtenerProgresoActual: () => number;
  /** Salta la reproducción a un segundo puntual del tema actual. */
  buscarPosicion: (seg: number) => void;
  /** Lo que sonaba cuando la app se cerró sola (ver CLAVE_SEGUIR) — null
   * si no hay nada para retomar o ya hay algo sonando. */
  sesionGuardada: SesionGuardada | null;
  /** Retoma la sesión guardada (mismo tema, cola y segundo). Devuelve un
   * mensaje de error si no se pudo, o null. */
  retomarSesion: () => Promise<string | null>;
  descartarSesion: () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

/**
 * Reproductor global de previews.
 *
 * Antes el <audio> (vía wavesurfer.js) lo creaba y destruía CatalogoPage
 * directamente, montado adentro de la fila del track activo. Eso significa
 * que al navegar a otra pantalla (por ejemplo a "Subir Temas" para seguir
 * cargando temas mientras se escucha algo), React desmonta CatalogoPage y
 * con él el reproductor — el tema se corta.
 *
 * Este contexto vive por encima de las rutas (se monta una sola vez en
 * App.tsx, envolviendo AppShell) para que un tema sonando sobreviva a la
 * navegación entre pantallas: cualquier página solo le pide "reproducí
 * este track" y el audio en sí sigue sonando en la barra fija de abajo,
 * sin importar a qué pantalla se navegue después.
 */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const [trackActual, setTrackActual] = useState<TrackReproduccion | null>(null);
  const [estado, setEstado] = useState<EstadoReproduccion>("pausado");
  const [error, setError] = useState<string | null>(null);
  const [modoContinuo, setModoContinuo] = useState(modoContinuoInicial);
  // Duración real del tema actual, tal como la reporta wavesurfer al
  // quedar lista (evento "ready" más abajo) — se usa como respaldo de
  // trackActual.duracion_seg (que en teoría debería coincidir, pero esto
  // es la fuente real) para la barra de progreso de la vista expandida
  // (ver ReproductorExpandido). null mientras no hay nada listo todavía.
  const [duracionRealSeg, setDuracionRealSeg] = useState<number | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const contenedorElRef = useRef<HTMLDivElement | null>(null);
  // Suscriptores a la posición de reproducción en curso (ver
  // suscribirseProgreso más abajo) — a propósito NO es un useState: la
  // posición cambia varias veces por segundo mientras suena un tema, y
  // ponerla en el contexto obligaría a re-renderizar TODO lo que use
  // usePlayer() (la barra, cualquier página montada, etc.) a ese ritmo.
  // Con un Set de callbacks sueltos, solo se entera quien de verdad
  // necesita la posición en vivo (la vista expandida, mientras está
  // montada) y nadie más vuelve a renderizar por esto.
  const progresoListenersRef = useRef<Set<(seg: number) => void>>(new Set());
  // Cola + resolver de URL: colaRef es la fuente de verdad que usan
  // avanzarSiguiente/retrocederAnterior/la precarga (nunca debería disparar
  // un re-render por sí solo, solo importa en el momento de avanzar).
  // colaVisible es una COPIA en state, que solo existe para que el panel
  // "A continuación" (ver BarraReproductor) se entere de cambios y se
  // vuelva a dibujar — se actualiza a mano, junto con colaRef, en
  // setCola() más abajo. Nunca se lee colaVisible para decidir qué sigue
  // sonando, solo para mostrarlo en pantalla.
  const colaRef = useRef<TrackCola[]>([]);
  const [colaVisible, setColaVisible] = useState<TrackCola[]>([]);
  const setCola = useCallback((nueva: TrackCola[]) => {
    colaRef.current = nueva;
    setColaVisible(nueva);
  }, []);
  const resolverUrlRef = useRef<((id: string) => Promise<ResolucionTrack>) | null>(null);
  const [sesionGuardada, setSesionGuardada] = useState<SesionGuardada | null>(() => leerSesionGuardada());
  // Segundo al que saltar cuando cargue el tema retomado (ver retomarSesion).
  const saltoPendienteRef = useRef<{ id: string; seg: number } | null>(null);
  const ultimoGuardadoRef = useRef(0);
  const modoContinuoRef = useRef(modoContinuo);
  modoContinuoRef.current = modoContinuo;
  // El id del track actual, en un ref aparte: lo necesita el handler de
  // "finish" (ver más abajo, se registra UNA sola vez y si leyera
  // trackActual directamente quedaría con el valor del primer tema para
  // siempre — closure obsoleta).
  const trackActualIdRef = useRef<string | null>(null);
  trackActualIdRef.current = trackActual?.id ?? null;
  // Mismo motivo que trackActualIdRef, pero con el track completo — lo
  // necesita "repintarMetadata" (ver más abajo) para reconstruir la
  // metadata de Media Session desde los handlers nativos play/pause, que
  // también se registran una sola vez.
  const trackActualRef = useRef<TrackReproduccion | null>(null);
  trackActualRef.current = trackActual;

  // "Seguir donde estabas" (ver CLAVE_SEGUIR): anota tema, cola y segundo.
  const guardarSesion = useCallback((seg: number) => {
    const actual = trackActualRef.current;
    if (!actual) return;
    const cola = colaRef.current;
    const idx = cola.findIndex((t) => t.id === actual.id);
    const tramo = idx >= 0 ? cola.slice(idx, idx + MAX_COLA_GUARDADA) : [actual];
    escribirSesionGuardada({
      track: soloCamposCola(actual),
      cola: tramo.map(soloCamposCola),
      seg: Math.max(0, Math.floor(seg)),
      guardado: Date.now(),
    });
    ultimoGuardadoRef.current = Date.now();
  }, []);
  const guardarSesionRef = useRef(guardarSesion);
  guardarSesionRef.current = guardarSesion;
  // Tema nuevo: se anota en el segundo 0 (el timeupdate lo va corriendo).
  // Sin tema después de haber tenido uno (cerró el reproductor o terminó
  // la cola): ya no hay nada que retomar. El null del arranque no borra
  // nada — justamente es lo que hay que ofrecer retomar.
  const huboTrackRef = useRef(false);
  useEffect(() => {
    if (trackActual) {
      huboTrackRef.current = true;
      setSesionGuardada(null);
      guardarSesion(0);
    } else if (huboTrackRef.current) {
      escribirSesionGuardada(null);
    }
  }, [trackActual?.id, guardarSesion]); // eslint-disable-line react-hooks/exhaustive-deps
  // URL del PRÓXIMO tema de la cola, pedida de antemano (ver el effect más
  // abajo) — para que al terminar un tema no haya que esperar un fetch de
  // red justo en ese instante. Con la pantalla bloqueada, ese hueco async
  // cae justo en el momento en que el celular puede llegar a congelar la
  // pestaña en segundo plano antes de que termine — precargar la URL
  // mientras el tema actual todavía suena achica ese hueco a (casi) cero.
  const proximaUrlRef = useRef<({ id: string; resueltaEn: number } & ResolucionTrack) | null>(null);
  // URL que tiene cargada wavesurfer ahora mismo, y las de temas
  // anteriores que ya no se usan pero todavía no se soltaron. Importa
  // para los temas guardados sin conexión: su URL es un blob: local con
  // el audio entero descifrado en memoria, y hay que liberarlo cuando ya
  // no hace falta (ver liberarUrlReproduccion en lib/offline.ts) — ni
  // antes (cortaría el tema que suena), ni nunca (se acumularía un tema
  // entero en memoria por cada uno que pasa). Se sueltan recién en el
  // "ready" del tema siguiente, cuando el <audio> ya cambió de src seguro.
  const urlCargadaRef = useRef<string | null>(null);
  const urlsPorLiberarRef = useRef<string[]>([]);
  const liberarUrlsViejas = useCallback((tambienLaActual: boolean) => {
    const actual = urlCargadaRef.current;
    for (const url of urlsPorLiberarRef.current) {
      if (url !== actual) liberarUrlReproduccion(url);
    }
    urlsPorLiberarRef.current = [];
    if (tambienLaActual) {
      liberarUrlReproduccion(actual);
      urlCargadaRef.current = null;
      liberarUrlReproduccion(proximaUrlRef.current?.url);
      proximaUrlRef.current = null;
    }
  }, []);
  // Segundo <audio> aparte, de silencio puro en loop — ver el comentario
  // grande más abajo (donde se arranca) sobre por qué hace falta.
  const audioSilencioRef = useRef<HTMLAudioElement | null>(null);
  // ¿Ya se anotó la reproducción del tema cargado actualmente? Se anota
  // UNA vez por carga de tema, en el primer "play" real (no al pedir la
  // URL firmada: esa se precarga para el tema siguiente antes de saber
  // si va a llegar a sonar, y reanudar después de una pausa tampoco
  // cuenta como escucha nueva). Ver sql/014_actividad_por_usuario.sql.
  const reproduccionRegistradaRef = useRef(false);
  // Timer para pausar el audio de silencio en loop con demora (ver el
  // handler nativo "pause" más abajo) — para distinguir una pausa GENUINA
  // (el usuario pausa de verdad) de la pausa transitoria que pasa sola al
  // cambiar de tema (ws.load() pausa el <audio> como efecto secundario del
  // cambio de src, y enseguida vuelve a sonar con el tema nuevo). Si
  // llega un "play" antes de que venza la demora, se cancela y el
  // silencio nunca se pausa — eso es lo que protege el cambio de tema.
  const pausarSilencioTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pausa blanda en curso (ver MINUTOS_PAUSA_BLANDA): posición guardada y
  // desde cuándo. null = no hay pausa blanda.
  const pausaBlandaRef = useRef<{ posicion: number; desde: number } | null>(null);
  const pausaBlandaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // true = pausamos con la página oculta y el próximo play lo resuelve
  // Chrome solo (ver USAR_PAUSA_BLANDA): mientras tanto, sin manejador de
  // "play" en la Media Session.
  const reanudaChromeRef = useRef(false);
  // Los handlers de wavesurfer se registran una sola vez: leen la función
  // por ref para usar siempre la versión actual.
  const terminarPausaBlandaRef = useRef<(modo: "reanudar" | "pausaReal") => boolean>(() => false);
  // Descarta una pausa blanda sin tocar el audio (cambio de tema, cierre).
  const descartarPausaBlanda = useCallback(() => {
    pausaBlandaRef.current = null;
    if (pausaBlandaTimerRef.current) {
      clearTimeout(pausaBlandaTimerRef.current);
      pausaBlandaTimerRef.current = null;
    }
  }, []);
  // ¿Esta pausa la pedimos nosotros (el usuario tocó pausa, en la app o
  // en la notificación de la pantalla de bloqueo)? Se marca ACÁ, justo
  // antes de llamar wsRef.current.pause() a propósito, y se lee (y
  // resetea) al toque en el handler nativo "pause" de más abajo. Sirve
  // para distinguir esa pausa pedida de una "pausa fantasma" que el
  // navegador/Android fuerza solo, en segundo plano, sin que nadie la
  // haya pedido ni el tema haya llegado a su fin natural (eso dispara
  // "finish", no "pause") — ver el porqué completo en el handler "pause".
  const pausaIntencionalRef = useRef(false);
  // Reintentos CONSECUTIVOS de pausa fantasma ya gastados para el tema
  // actual (ver el reintento automático en el handler "pause" más abajo)
  // — se resetea a 0 apenas un "play" de verdad llega a buen puerto (sea
  // el arranque normal de un tema o un reintento que sí funcionó). Sin
  // este tope, una pausa impuesta por el sistema que NO es transitoria
  // (por ejemplo, Android/MIUI directamente revocando el foco de audio en
  // segundo plano por batería/Doze, no un hueco de un instante) dispararía
  // reanudarConCebado() una y otra vez sin límite — y reintentar tomar
  // foco de audio en loop, en segundo plano, es exactamente el patrón de
  // actividad que un sistema operativo (MIUI/HyperOS en particular, ya
  // identificado como agresivo acá — ver "ícono pegado"/"audio mudo" más
  // abajo) usa para decidir matar el proceso entero de la app, no solo
  // pausar el audio. Un tope bajo sigue arreglando el síntoma original
  // (una pausa fantasma suelta, puntual) sin arriesgar ese loop.
  const intentosPausaFantasmaRef = useRef(0);
  // true desde que un tema termina (o se salta a otro) hasta que el
  // siguiente arranca a sonar ("play"). En ese hueco el <audio> se pausa
  // solo (al llegar al final, y al cambiarle el src en ws.load()), y esa
  // pausa NO es una pausa de verdad: el handler "pause" la ignora — no
  // baja la sesión a "paused", no corta el audio de silencio y no
  // dispara el reintento de pausa fantasma. Antes, si pedir el tema
  // siguiente tardaba más de medio segundo (backend dormido, señal
  // floja), se cortaba el silencio justo en el hueco que tiene que tapar
  // y el reintento hacía play() sobre el tema que ya había terminado.
  const cambiandoTemaRef = useRef(false);
  // Portada para la pantalla bloqueada (Media Session) del tema actual —
  // la usan el efecto de metadata y repintarMetadata, para que repintar
  // no la borre.
  const artworkRef = useRef<MediaImage[]>(ARTWORK_POR_DEFECTO);
  const LIMITE_REINTENTOS_PAUSA_FANTASMA = 3;

  // Intento de forzar a Android a repintar la notificación de la pantalla
  // bloqueada (para corregir el ícono de play/pausa que se le queda
  // pegado en pausa — ver el comentario grande en el handler "pause" de
  // wavesurfer más abajo). Pista real: con el ícono pegado, tocar
  // "Siguiente" (que cambia de tema, audio incluido) destrababa todo y
  // volvía a sonar. La hipótesis era que alcanzaba con repintar la
  // metadata (sin tocar el audio) para lograr el mismo efecto — PROBADO
  // en el celular de Edgar (POCO M6 Pro, HyperOS) y NO FUE SUFICIENTE: el
  // ícono siguió pegado igual. Tampoco fue timing (el repintado corre en
  // el mismo instante del pause nativo, confirmado con logs). Revisados
  // también los ajustes de batería/autostart/apps bloqueadas específicos
  // de MIUI/HyperOS — ya estaban bien puestos, así que tampoco es eso.
  // Conclusión por ahora: parece una limitación de la plataforma en este
  // equipo en particular, no arreglable desde acá — se deja esta función
  // (es inocua y podría ayudar en otros Android) pero sin seguir
  // invirtiendo tiempo en el síntoma del ícono pegado.
  const repintarMetadata = useCallback(() => {
    if (!("mediaSession" in navigator)) return;
    const t = trackActualRef.current;
    if (!t) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.titulo,
      artist: t.remixer ?? t.artista_original ?? "PLAYLIST",
      album: "PLAYLIST",
      artwork: artworkRef.current,
    });
  }, []);

  // Busca el siguiente track de la cola después de `actualId` y, si hay
  // uno y tenemos cómo pedir su URL, pasa a reproducirlo — si no, se
  // comporta como el final de siempre (para la reproducción).
  const avanzarSiguiente = useCallback(async (actualId: string) => {
    const cola = colaRef.current;
    const idx = cola.findIndex((t) => t.id === actualId);
    const siguiente = idx >= 0 ? cola[idx + 1] : undefined;
    const resolver = resolverUrlRef.current;
    if (!siguiente || !resolver) {
      cambiandoTemaRef.current = false;
      setTrackActual(null);
      return;
    }
    try {
      cambiandoTemaRef.current = true;
      setEstado("cargando");
      const enRef = proximaUrlRef.current;
      const vencida =
        !!enRef && Date.now() - enRef.resueltaEn > VIGENCIA_PRECARGA_MS && !enRef.url.startsWith("blob:");
      // Vencida (ver VIGENCIA_PRECARGA_MS): no se usa, se pide de nuevo.
      if (vencida) proximaUrlRef.current = null;
      const precargada = vencida ? null : enRef;
      // El fundido de salida (ver fundirSalidaSiEstaSonando, arriba de
      // todo del archivo) corre EN PARALELO con el pedido/uso de la URL,
      // no antes — así un salto manual a mitad de tema no se siente más
      // lento que antes: los ~200ms del fundido quedan tapados por el
      // tiempo que ya tarda resolver() (o, con la URL ya precargada, por
      // esos mismos ~200ms nada más, que es lo que de verdad hace falta
      // para no cortar el audio de golpe).
      const usarPrecargada = !!precargada && precargada.id === siguiente.id;
      // Una vez usada, la precarga pasa a ser "la URL del tema actual" —
      // se saca de acá para que la próxima precarga no la libere creyendo
      // que quedó sin usar.
      if (usarPrecargada) proximaUrlRef.current = null;
      const resueltoPromise = usarPrecargada ? Promise.resolve(precargada) : resolver(siguiente.id);
      const [resuelto] = await Promise.all([resueltoPromise, fundirSalidaSiEstaSonando(wsRef.current)]);
      setTrackActual({ ...siguiente, url: resuelto.url, peaks: resuelto.peaks ?? null });
    } catch (e) {
      // OJO: antes acá también se hacía setTrackActual(null) — pero eso
      // desmonta la barra entera (ver BarraReproductor: "if (!trackActual)
      // return null"), ¡incluido el <p> del error que se acababa de
      // setear! Por eso nunca se veía ningún aviso cuando esto fallaba
      // con la pantalla bloqueada: el error se seteaba y se escondía en
      // el mismo instante. Dejando trackActual como estaba (el tema que
      // recién terminó, en pausa), el error queda visible de verdad.
      cambiandoTemaRef.current = false;
      const detalle = e instanceof Error ? e.message : String(e);
      setError(`No se pudo reproducir el siguiente tema (${detalle}).`);
      setEstado("pausado");
    }
  }, []);

  // Busca el track ANTERIOR al actual en la cola — para el botón "anterior"
  // de la pantalla de bloqueo / auriculares / etc. A diferencia de
  // avanzarSiguiente, no hay precarga (proximaUrlRef solo guarda el que
  // sigue): pide la URL fresca en el momento, como cualquier salto que no
  // sea el avance natural hacia adelante.
  const retrocederAnterior = useCallback(async (actualId: string) => {
    const cola = colaRef.current;
    const idx = cola.findIndex((t) => t.id === actualId);
    const anterior = idx > 0 ? cola[idx - 1] : undefined;
    const resolver = resolverUrlRef.current;
    if (!anterior || !resolver) return;
    try {
      cambiandoTemaRef.current = true;
      setEstado("cargando");
      // Ver el comentario grande en avanzarSiguiente sobre por qué el
      // fundido de salida corre en paralelo con resolver(), no antes.
      const [resuelto] = await Promise.all([resolver(anterior.id), fundirSalidaSiEstaSonando(wsRef.current)]);
      setTrackActual({ ...anterior, url: resuelto.url, peaks: resuelto.peaks ?? null });
    } catch (e) {
      cambiandoTemaRef.current = false;
      const detalle = e instanceof Error ? e.message : String(e);
      setError(`No se pudo reproducir el tema anterior (${detalle}).`);
      setEstado("pausado");
    }
  }, []);

  // Reanudar un tema que estuvo PAUSADO (no uno que recién arranca) puede
  // quedar "fantasma" en Android: el navegador reporta que arrancó bien
  // (play() resuelve sin error, se dispara el evento "play", el ícono
  // cambia) pero no sale ningún sonido de verdad — le pasó a Edgar
  // reanudando desde la notificación de la pantalla bloqueada. Es un
  // patrón de bug conocido de la capa de audio nativa de Android al
  // reactivar un audio que estuvo pausado y en segundo plano un rato: el
  // primer pedacito de datos de ese nuevo "AudioTrack" se pierde si el
  // pipeline todavía no está listo del todo — y como play() ya resolvió
  // para cuando pasa, no hay ningún error que atrapar.
  //
  // El workaround documentado para el mismo tipo de síntoma en otros
  // reproductores: "cebar" el play mudo un instante antes de destaparlo,
  // para que ESE primer pedacito (potencialmente perdido) sea silencio
  // de todos modos y lo que sí se escuche arranque ya con el pipeline
  // despierto. No es una garantía — es un bug de la plataforma, no
  // nuestro — pero es de bajo riesgo (en el peor caso no cambia nada) y
  // vale la pena probarlo.
  const reanudarConCebado = useCallback(async () => {
    const ws = wsRef.current;
    if (!ws) return;
    try {
      ws.setMuted(true);
      await ws.play();
      // Destapar el audio recién cuando el navegador confirma que avanzó
      // de verdad (evento nativo "timeupdate"), NO después de un tiempo
      // fijo con setTimeout como se hacía antes. Motivo: con la pantalla
      // bloqueada, Chrome puede frenar/demorar los timers de una pestaña
      // en segundo plano mucho más que esos 150ms — y si ese setTimeout
      // nunca llega a disparar, el audio queda mudo para siempre (suena,
      // reproduce, pero sin volumen) hasta que se desbloquea el celular
      // y se reintenta desde la app. Esto explica el síntoma reportado:
      // "pausa funciona, pero play no vuelve a sonar hasta desbloquear".
      // timeupdate en cambio sí sigue llegando en segundo plano (ya se
      // usa más abajo para setPositionState mientras el tema suena con
      // la pantalla bloqueada), así que no depende de que un timer
      // dispare puntual — y si por algo rarísimo no llegara, el setTimeout
      // de 1.5s es solo una red de seguridad, no el camino principal.
      await new Promise<void>((resolve) => {
        let resuelto = false;
        const destapar = () => {
          if (resuelto) return;
          resuelto = true;
          cancelarSuscripcion();
          resolve();
        };
        const cancelarSuscripcion = ws.once("timeupdate", () => destapar());
        setTimeout(destapar, 1500);
      });
      ws.setMuted(false);
    } catch {
      ws.setMuted(false);
      setError("El navegador bloqueó la reproducción — tocá play de nuevo.");
      setEstado("pausado");
    }
  }, []);

  // Termina una pausa blanda (ver MINUTOS_PAUSA_BLANDA). "reanudar": vuelve
  // a la posición guardada y sube el volumen, sin llamar play(). "pausaReal":
  // pausa el <audio> de verdad en la posición guardada. Devuelve false si
  // no había pausa blanda.
  const terminarPausaBlanda = useCallback(
    (modo: "reanudar" | "pausaReal"): boolean => {
      const pb = pausaBlandaRef.current;
      if (!pb) return false;
      descartarPausaBlanda();
      const ws = wsRef.current;
      if (!ws) return true;
      if (modo === "reanudar") {
        try {
          ws.setTime(pb.posicion);
        } catch {
          /* si no se puede volver atrás, sigue desde donde esté */
        }
        ws.setVolume(1);
        if (!ws.isPlaying()) {
          // Android lo frenó igual en el medio: queda el camino de siempre.
          void reanudarConCebado();
          return true;
        }
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
        setError(null);
        setEstado("sonando");
      } else {
        if (ws.isPlaying()) {
          pausaIntencionalRef.current = true;
          ws.pause();
        }
        try {
          ws.setTime(pb.posicion);
        } catch {
          /* ídem */
        }
        ws.setVolume(1);
        setEstado("pausado");
      }
      return true;
    },
    [reanudarConCebado, descartarPausaBlanda],
  );
  terminarPausaBlandaRef.current = terminarPausaBlanda;

  // Con la página oculta (celular bloqueado u otra app al frente), pausa
  // "en blando" en vez de pausar el <audio>. Devuelve false si no aplica
  // (página a la vista, nada sonando o en pleno cambio de tema): ahí va la
  // pausa normal.
  const pausarBlandoSiOculta = useCallback((): boolean => {
    const ws = wsRef.current;
    if (!ws || !ws.isPlaying() || cambiandoTemaRef.current) return false;
    if (document.visibilityState !== "hidden") return false;
    pausaBlandaRef.current = { posicion: ws.getCurrentTime(), desde: Date.now() };
    ws.setVolume(VOLUMEN_PAUSA_BLANDA);
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    setEstado("pausado");
    if (pausaBlandaTimerRef.current) clearTimeout(pausaBlandaTimerRef.current);
    pausaBlandaTimerRef.current = setTimeout(() => {
      terminarPausaBlandaRef.current("pausaReal");
    }, MINUTOS_PAUSA_BLANDA * 60_000);
    return true;
  }, []);

  // Con la página oculta, pausa de verdad dejando que el próximo play lo
  // resuelva Chrome (ver USAR_PAUSA_BLANDA). El silencio se pausa ANTES que
  // el tema: Chrome saca de su sesión al reproductor que se pausa mientras
  // queda otro sonando, y el que se pausa último es el que después retoma.
  // Así el que retoma es el tema, no el silencio. Devuelve false si no
  // aplica (página a la vista, nada sonando o en pleno cambio de tema).
  const pausarOcultaReanudaChrome = useCallback((): boolean => {
    const ws = wsRef.current;
    if (!ws || !ws.isPlaying() || cambiandoTemaRef.current) return false;
    if (document.visibilityState !== "hidden" || !("mediaSession" in navigator)) return false;
    reanudaChromeRef.current = true;
    navigator.mediaSession.setActionHandler("play", null);
    if (pausarSilencioTimeoutRef.current) {
      clearTimeout(pausarSilencioTimeoutRef.current);
      pausarSilencioTimeoutRef.current = null;
    }
    audioSilencioRef.current?.pause();
    pausaIntencionalRef.current = true;
    ws.pause();
    return true;
  }, []);

  // Si se desbloquea el celular con una pausa blanda en curso, pasa a
  // pausa real: con la app a la vista la pausa es la normal. Y si la pausa
  // era de las que reanuda Chrome, vuelve nuestro manejador de "play".
  useEffect(() => {
    const alCambiarVisibilidad = () => {
      if (document.visibilityState !== "visible") return;
      terminarPausaBlandaRef.current("pausaReal");
      if (reanudaChromeRef.current) {
        reanudaChromeRef.current = false;
        reasignarControlesRef.current();
      }
    };
    document.addEventListener("visibilitychange", alCambiarVisibilidad);
    return () => document.removeEventListener("visibilitychange", alCambiarVisibilidad);
  }, []);

  // Registra (o vuelve a registrar) los controles de la notificación de la
  // pantalla bloqueada. Además de llamarse al montar (ver el useEffect de
  // más abajo), se vuelve a llamar DESDE los eventos nativos play/pause
  // (ver más abajo, dentro del efecto que crea wavesurfer) — es un
  // intento de forzar a Chrome/Android a reconstruir el SET de botones de
  // la notificación (no solo repintar la metadata, que ya se probó y no
  // alcanzó — ver el comentario grande en el handler nativo de "pause")
  // para el bug reportado por Edgar de que el botón de la notificación se
  // queda mostrando "pausa" después de pausar, así que tocarlo de nuevo
  // vuelve a pausar (ya pausado) en vez de reanudar — nunca llega a
  // dispararse "play". No es una garantía (puede seguir siendo una
  // limitación de la plataforma en ese equipo), pero es de bajo riesgo:
  // no toca nada de la lógica de avance de temas.
  const reasignarControlesMediaSession = useCallback(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.setActionHandler(
      "play",
      reanudaChromeRef.current
        ? null
        : () => {
            if (terminarPausaBlanda("reanudar")) return;
            void reanudarConCebado();
          },
    );
    navigator.mediaSession.setActionHandler("pause", () => {
      // En pausa blanda el tema sigue corriendo (mudo), así que la
      // notificación muestra el botón de pausa: tocarlo reanuda.
      if (terminarPausaBlanda("reanudar")) return;
      if (USAR_PAUSA_BLANDA ? pausarBlandoSiOculta() : pausarOcultaReanudaChrome()) return;
      pausaIntencionalRef.current = true;
      wsRef.current?.pause();
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      const actualId = trackActualIdRef.current;
      if (actualId) void avanzarSiguiente(actualId);
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      const actualId = trackActualIdRef.current;
      if (actualId) void retrocederAnterior(actualId);
    });
  }, [reanudarConCebado, avanzarSiguiente, retrocederAnterior, terminarPausaBlanda, pausarBlandoSiOculta, pausarOcultaReanudaChrome]);
  const reasignarControlesRef = useRef(reasignarControlesMediaSession);
  reasignarControlesRef.current = reasignarControlesMediaSession;

  // Precarga la URL del tema que sigue apenas arranca el actual (no hace
  // falta esperar a que termine) — así ya está lista cuando "finish" la
  // necesita. Si falla (red, token vencido, etc.) no pasa nada: queda
  // null y avanzarSiguiente la pide de nuevo en el momento, como antes.
  useEffect(() => {
    if (!trackActual || !modoContinuo) return;
    const cola = colaRef.current;
    const idx = cola.findIndex((t) => t.id === trackActual.id);
    const siguiente = idx >= 0 ? cola[idx + 1] : undefined;
    const resolver = resolverUrlRef.current;
    if (!siguiente || !resolver) return;
    let cancelado = false;
    resolver(siguiente.id)
      .then((resuelto) => {
        if (cancelado) {
          // Ya cambió de tema antes de que llegara: nadie la va a usar.
          if (resuelto.url !== trackActualRef.current?.url) liberarUrlReproduccion(resuelto.url);
          return;
        }
        const previa = proximaUrlRef.current;
        proximaUrlRef.current = { id: siguiente.id, resueltaEn: Date.now(), ...resuelto };
        // Una precarga anterior que quedó sin usar (p.ej. se saltó a otro
        // tema a mano) — se suelta, salvo que sea justo la que suena.
        if (previa && previa.url !== resuelto.url && previa.url !== trackActualRef.current?.url) {
          liberarUrlReproduccion(previa.url);
        }
        // OJO: acá antes también se disparaba un fetch() aparte para bajar
        // el archivo de audio completo de antemano. Se sacó: wavesurfer YA
        // baja el archivo entero por su cuenta en cada ws.load() (lo
        // necesita para poder dibujar la onda, no solo reproducir — ver
        // Fetcher.fetchBlob en su código), así que esa precarga manual
        // terminaba compitiendo por el mismo ancho de banda limitado del
        // celular justo con la descarga del tema que SÍ hace falta ya
        // mismo — probablemente la causa de que de repente nada cargara.
      })
      .catch(() => {
        /* no pasa nada, se vuelve a intentar al llegar el momento */
      });
    // De paso, la URL de su portada: así la pantalla bloqueada la muestra
    // apenas cambia de tema, sin esperar otro pedido al backend.
    if (siguiente.portada_url) void urlImagen(siguiente.portada_url).catch(() => {});
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackActual?.id, modoContinuo]);

  useEffect(() => {
    if (!trackActual || !contenedorElRef.current) return;
    // Tema nuevo: una pausa blanda del anterior ya no aplica.
    if (pausaBlandaRef.current) {
      descartarPausaBlanda();
      wsRef.current?.setVolume(1);
    }
    cambiandoTemaRef.current = true;
    setEstado("cargando");
    setError(null);
    setDuracionRealSeg(null);
    // Tema nuevo (o el mismo recargado): su escucha todavía no se anotó.
    reproduccionRegistradaRef.current = false;
    // Tema nuevo: los reintentos de pausa fantasma del tema anterior no
    // cuentan para este (ver intentosPausaFantasmaRef más arriba).
    intentosPausaFantasmaRef.current = 0;

    // Reproducción continua en el celular: antes cada tema destruía la
    // instancia de wavesurfer y creaba una nueva — eso crea un <audio> del
    // DOM distinto por cada tema. iOS Safari (y Chrome en Android, más
    // flexible pero no siempre) solo permite reproducir SIN que el usuario
    // vuelva a tocar la pantalla cuando es el MISMO elemento <audio> que ya
    // arrancó una vez con un toque real — uno nuevo necesita su propio
    // toque. Como el "finish" del tema anterior dispara el play() del
    // siguiente por código (no por un tap), ese <audio> nuevo quedaba
    // bloqueado y la cola se cortaba en el celular, aunque en la compu
    // anduviera bien. Por eso ahora se crea la instancia una sola vez (al
    // arrancar el primer tema de una sesión de escucha) y los temas
    // siguientes se cargan con ws.load(), reutilizando el mismo <audio> —
    // una vez destrabado por el primer toque, se queda destrabado.
    let ws = wsRef.current;
    if (!ws) {
      // Audio de silencio en loop — ver el comentario grande en
      // obtenerUrlSilencio (arriba del todo del archivo) para el por qué.
      // Se crea y arranca en el mismo momento que wavesurfer (dentro del
      // mismo toque real del usuario que arranca el primer tema), igual
      // que éste — así queda "destrabado" para reproducir por código de
      // ahí en adelante, sin necesitar un toque nuevo.
      if (!audioSilencioRef.current) {
        const silencio = new Audio(obtenerUrlSilencio());
        silencio.loop = true;
        audioSilencioRef.current = silencio;
        silencio.play().catch(() => {
          // Si por lo que sea el navegador lo bloquea, no pasa nada: el
          // resto sigue andando igual, solo sin este colchón extra.
        });
      }

      ws = WaveSurfer.create({
        container: contenedorElRef.current,
        height: 36,
        waveColor: "#c7c3b8",
        progressColor: "#ff3366",
        cursorColor: "#0a0a0c",
        cursorWidth: 1,
        barWidth: 2,
        barGap: 1,
        barRadius: 1,
        normalize: true,
      });
      wsRef.current = ws;

      ws.on("ready", (duracion) => {
        setDuracionRealSeg(duracion);
        // Retomar donde estaba (ver retomarSesion): salta al segundo guardado.
        const salto = saltoPendienteRef.current;
        if (salto) {
          saltoPendienteRef.current = null;
          if (salto.id === trackActualIdRef.current && salto.seg < duracion - 3) ws!.setTime(salto.seg);
        }
        // El <audio> ya tiene el src del tema nuevo: las URLs de temas
        // anteriores ya no las usa nadie (ver urlsPorLiberarRef).
        liberarUrlsViejas(false);
        // setPositionState: lo que le falta a la sesión para que el
        // sistema (pantalla de bloqueo, auriculares, etc.) la trate como
        // una reproducción "completa" de verdad, con posición y duración
        // reales en vez de quedarse en 00:00/00:00 — además de prolijo,
        // es parte de lo que un sistema operativo mira para decidir si
        // una sesión en segundo plano es legítima o no.
        if ("mediaSession" in navigator && "setPositionState" in navigator.mediaSession) {
          try {
            navigator.mediaSession.setPositionState({ duration: duracion, position: 0 });
          } catch {
            /* algunos navegadores tiran si duration es 0/NaN — no pasa nada */
          }
        }
        // Por si el navegador igual lo bloquea en algún caso raro (pestaña
        // en segundo plano, modo ahorro de datos, etc.) — así no se queda
        // colgado en "cargando" para siempre sin avisar nada.
        ws?.play().catch(() => {
          cambiandoTemaRef.current = false;
          setError("El navegador bloqueó la reproducción automática — tocá play para seguir.");
          setEstado("pausado");
        });
      });
      ws.on("play", () => {
        // Limpia cualquier error de un intento anterior (p.ej. "el
        // navegador pausó la reproducción en segundo plano") — si no, un
        // mensaje viejo se quedaba pegado en pantalla aunque la
        // reproducción ya se hubiera recuperado y estuviera sonando bien
        // (confundía: "¿por qué dice que se cortó si está sonando?").
        // Setear playbackState ACÁ, directo, y no solo dejarlo en manos
        // del useEffect de más abajo que lo deriva de "estado" (React) —
        // ver el mismo razonamiento en el "pause" de abajo. Es lo que el
        // sistema operativo lee para decidir qué ícono mostrar en la
        // notificación de la pantalla de bloqueo.
        cambiandoTemaRef.current = false;
        // Volvió a sonar (lo haya reanudado Chrome o no): vuelve nuestro
        // manejador de "play" — reasignarControlesMediaSession, más abajo.
        reanudaChromeRef.current = false;
        // En pausa blanda un "play" (p.ej. Android reanudando solo) no
        // cambia nada para el usuario: sigue "en pausa", mudo.
        if (pausaBlandaRef.current) {
          if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
          return;
        }
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
        // Un "play" de verdad es la señal de que se recuperó del todo —
        // resetea el contador de reintentos de pausa fantasma (ver el
        // tope en el handler "pause" más abajo), sea porque este es el
        // arranque normal de un tema o porque un reintento automático
        // SÍ funcionó.
        intentosPausaFantasmaRef.current = 0;
        // Cancela cualquier pausa-del-silencio pendiente (ver el "pause"
        // de acá abajo) y reanuda el silencio si ya se había pausado de
        // verdad (pausa genuina seguida de reanudar).
        if (pausarSilencioTimeoutRef.current) {
          clearTimeout(pausarSilencioTimeoutRef.current);
          pausarSilencioTimeoutRef.current = null;
        }
        audioSilencioRef.current?.play().catch(() => {});
        // Repintar metadata además de playbackState — ver el comentario
        // grande de "repintarMetadata" y el del handler "pause" de acá
        // abajo: a este Android/Chrome el playbackState solo no le
        // alcanza para refrescar el ícono de la notificación.
        repintarMetadata();
        // Intento adicional (ver comentario grande en "reasignarControlesMediaSession"):
        // volver a registrar los botones, no solo repintar metadata.
        reasignarControlesMediaSession();
        setError(null);
        setEstado("sonando");
        // Anotar la escucha para el visor de actividad del admin — una
        // sola vez por tema cargado (ver reproduccionRegistradaRef). Si
        // falla, no pasa nada: es un log, nunca debe afectar el audio.
        const idSonando = trackActualIdRef.current;
        if (idSonando && !reproduccionRegistradaRef.current) {
          reproduccionRegistradaRef.current = true;
          supabase
            .rpc("registrar_reproduccion", { p_track_id: idSonando })
            .then(({ error: errRegistro }) => {
              if (errRegistro) console.warn("No se pudo registrar la reproducción:", errRegistro.message);
            });
        }
      });
      ws.on("timeupdate", (posicion) => {
        // En pausa blanda el tema avanza mudo: no se muestra ese avance, y
        // si ya pasó el tiempo límite (por si el timer se demoró con la
        // pantalla bloqueada) se hace la pausa real.
        const pb = pausaBlandaRef.current;
        if (pb) {
          if (Date.now() - pb.desde > MINUTOS_PAUSA_BLANDA * 60_000) {
            terminarPausaBlandaRef.current("pausaReal");
          }
          return;
        }
        if ("mediaSession" in navigator && "setPositionState" in navigator.mediaSession) {
          try {
            navigator.mediaSession.setPositionState({ duration: ws!.getDuration(), position: posicion });
          } catch {
            /* ídem arriba */
          }
        }
        // Avisa a quien se haya suscrito (ver suscribirseProgreso) sin
        // pasar por React — ver el comentario grande en
        // progresoListenersRef sobre por qué.
        progresoListenersRef.current.forEach((fn) => fn(posicion));
        if (Date.now() - ultimoGuardadoRef.current > 5000) guardarSesionRef.current(posicion);
      });
      ws.on("pause", () => {
        // ¿Esta pausa la pedimos nosotros (ver pausaIntencionalRef, seteado
        // justo antes de togglePlay/reproducir/el botón de pausa de la
        // notificación) o la forzó el navegador/sistema por su cuenta? Se
        // lee y resetea ACÁ, al toque, antes de que nada async (el
        // setTimeout de más abajo) pueda leerla ya resetada por una pausa
        // siguiente — por eso se guarda en una const del closure.
        const fuePausaIntencional = pausaIntencionalRef.current;
        pausaIntencionalRef.current = false;
        // Se lee acá y no dentro del setTimeout: al terminar un tema en
        // pausa blanda, "finish" la cierra antes de que venza la demora.
        const enPausaBlanda = !!pausaBlandaRef.current;
        // Pausa de paso entre un tema y el siguiente (ver cambiandoTemaRef):
        // no es una pausa, la sesión sigue "playing" y el silencio sigue
        // sonando hasta que arranque el tema nuevo.
        if (cambiandoTemaRef.current && !fuePausaIntencional) return;
        //
        // NOTA sobre el bug de "ícono de pausa pegado" en la notificación
        // de pantalla bloqueada (reportado por Edgar, POCO M6 Pro /
        // HyperOS): se probaron acá, en orden, (1) setear playbackState
        // directo y sincrónico con el evento nativo en vez de dejarlo en
        // manos del useEffect que lo deriva de "estado" (React podía
        // tardar en correrlo con la pantalla bloqueada) y (2) repintar la
        // metadata (repintarMetadata) además de playbackState, ya que
        // tocar "Siguiente" con el ícono pegado sí lo destrababa. NINGUNA
        // de las dos alcanzó en ese equipo — confirmado con logs que
        // corrían en el instante correcto, y con los ajustes de batería/
        // autostart de MIUI ya puestos en "sin restricciones". Quedan
        // las dos igual (no hacen daño y podrían ayudar en otros
        // Android), pero el síntoma en sí parece ser una limitación de
        // la plataforma en ese equipo puntual, no arreglable desde acá.
        //
        // NUEVA HIPÓTESIS (con el registro técnico de Edgar, que mostró
        // que el botón de la notificación se queda pegado en "pausa" y ni
        // siquiera llega a dispararse "play"): el audio de silencio en
        // loop (ver obtenerUrlSilencio, arriba del todo del archivo) sigue
        // sonando aunque el tema principal esté en pausa — nunca se
        // pausaba a él. Para Android, eso significa que ESTA pestaña
        // sigue teniendo audio activo de verdad incluso con el tema
        // pausado, lo que podría ser justo lo que confunde al ícono de la
        // notificación (¿para qué mostrar "reanudar" si el sistema
        // detecta que todavía hay sonido?). Se pausa acá también — el
        // riesgo que el silencio existía para evitar (Android cortando la
        // sesión de audio en segundo plano) era específicamente durante
        // el cambio de "src" de ws.load() entre temas, no durante una
        // pausa común y corriente (eso sí lo maneja bien cualquier app de
        // música: una sesión "paused" declarada por Media Session puede
        // quedarse así el tiempo que haga falta).
        //
        // Se pausa con una demora corta (ver pausarSilencioTimeoutRef) y
        // no de inmediato: esta misma pausa nativa también se dispara
        // solo-de-paso en CADA cambio de tema (ws.load() pausa el <audio>
        // como efecto colateral del cambio de src, antes de que el tema
        // nuevo arranque solo). Si se pausara el silencio en el acto,
        // quedaría un hueco sin NINGÚN audio sonando justo en esos
        // cambios de tema — exactamente el escenario que el silencio
        // existe para evitar. Con la demora, un cambio de tema normal
        // dispara "play" del tema siguiente mucho antes de que venza y la
        // cancela — el silencio nunca llega a pausarse ahí. Solo se
        // pausa de verdad cuando la pausa dura (una pausa genuina).
        //
        // PAUSA FANTASMA (reportado por Edgar: reproducción continua con
        // la pantalla bloqueada se corta sola después de unos pocos temas
        // — la barra queda con el tema anterior en pausa, sin ningún
        // error ni haber llegado a su fin natural, que dispara "finish",
        // no "pause"): el navegador/Android puede forzar una pausa real
        // de la que no avisa con ningún evento distinto a este mismo
        // "pause" nativo — y como antes no se distinguía de una pausa
        // genuina del usuario, quedaba así para siempre hasta que alguien
        // volviera a abrir la app y tocara play a mano. Reusando esta
        // misma demora (que ya separa una pausa que se queda de la
        // transitoria del cambio de tema): si la pausa SIGUE firme a los
        // 500ms, NO la pedimos nosotros (fuePausaIntencional) y la
        // reproducción continua está activa, se reintenta reanudar sola
        // — mismo camino que reanudar a mano (reanudarConCebado), con su
        // mismo cebado mudo para el bug de "arranca pero no suena".
        //
        // TOPE a esos reintentos (ver intentosPausaFantasmaRef más arriba):
        // esto es nuevo a partir de que Edgar reportó cierres de LA APP
        // ENTERA (no solo la reproducción) con música sonando y el celular
        // bloqueado — sospecha fundada: una pausa fantasma que NO es un
        // hueco transitorio sino el sistema cortando el foco de audio en
        // segundo plano de verdad (batería/Doze) dispara este reintento,
        // que vuelve a pausarse igual, que vuelve a reintentar… sin tope,
        // eso es un loop pidiendo foco de audio en segundo plano sin
        // parar, que es justo el patrón que un Android agresivo con la
        // batería (MIUI/HyperOS, ya documentado acá como más estricto que
        // el promedio) usa para decidir matar el proceso entero. Con un
        // tope bajo, una pausa fantasma SUELTA (el caso original) se sigue
        // arreglando sola; una racha de pausas seguidas se abandona y
        // queda pausado de verdad, avisando por qué.
        if (pausarSilencioTimeoutRef.current) clearTimeout(pausarSilencioTimeoutRef.current);
        pausarSilencioTimeoutRef.current = setTimeout(() => {
          pausarSilencioTimeoutRef.current = null;
          if (!wsRef.current?.isPlaying()) {
            // PAUSA DEL SISTEMA CON EL CELULAR BLOQUEADO (13/12/2026, Edgar:
            // una llamada pausó la música y al cortar, play no la retomaba;
            // arrancaba sola recién al desbloquear). Una llamada u otra app
            // que toma el audio pausa a Chrome, y Chrome mismo la retoma
            // cuando Android le devuelve el audio al cortar. Pero si acá
            // pedimos play() mientras tanto (el reintento de pausa
            // fantasma), Android rechaza ese pedido desde segundo plano y
            // Chrome da la sesión por terminada: ya no la retoma, y el play
            // queda colgado hasta que la app vuelve a estar a la vista.
            // Por eso, con la página oculta y una pausa que no pedimos,
            // no se toca nada (ni el tema ni el silencio): se deja que
            // Chrome la retome solo.
            if (!fuePausaIntencional && !enPausaBlanda && document.visibilityState === "hidden") return;
            audioSilencioRef.current?.pause();
            if (!fuePausaIntencional && modoContinuoRef.current && !enPausaBlanda) {
              if (intentosPausaFantasmaRef.current < LIMITE_REINTENTOS_PAUSA_FANTASMA) {
                intentosPausaFantasmaRef.current += 1;
                void reanudarConCebado();
              } else {
                setError(
                  "La reproducción en segundo plano se cortó varias veces seguidas — abrí la app y tocá play para seguir.",
                );
              }
            }
          }
        }, 500);
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
        repintarMetadata();
        // PAUSA QUE NO PEDIMOS CON LA PÁGINA OCULTA (22/12/2026, Edgar: al
        // terminar una llamada el tema no siguió y el play de la pantalla
        // bloqueada no respondía). Una llamada u otra app que se queda con
        // el audio pausa a Chrome. Si la toma "de paso", Chrome retoma solo
        // al cortar; pero si la toma del todo (pasa con algunas llamadas,
        // sobre todo las que hace uno), Chrome ya no retoma solo y queda el
        // botón play de la pantalla bloqueada. Con nuestro manejador de
        // "play" puesto, ese botón llamaba a play() desde segundo plano, que
        // Android rechaza (ver USAR_PAUSA_BLANDA) — por eso no respondía.
        // Igual que en pausarOcultaReanudaChrome: se saca el manejador y el
        // play lo resuelve Chrome por su cuenta, que sí anda bloqueado.
        // Vuelve el manejador al sonar de nuevo o al desbloquear.
        if (
          !fuePausaIntencional &&
          !enPausaBlanda &&
          document.visibilityState === "hidden" &&
          "mediaSession" in navigator
        ) {
          reanudaChromeRef.current = true;
        }
        // Intento adicional (ver comentario grande en "reasignarControlesMediaSession"):
        // volver a registrar los botones, no solo repintar metadata — para
        // el bug del ícono de la notificación que se queda pegado en
        // "pausa" y no deja tocar "play" nunca.
        reasignarControlesMediaSession();
        if (!enPausaBlanda && modoContinuoRef.current && document.visibilityState === "hidden") {
          setError("El navegador pausó la reproducción en segundo plano.");
        }
        setEstado("pausado");
      });
      ws.on("finish", () => {
        // El tema terminó mudo durante una pausa blanda: no se avanza, se
        // queda en pausa real donde el usuario lo había pausado.
        if (terminarPausaBlandaRef.current("pausaReal")) return;
        const actualId = trackActualIdRef.current;
        if (modoContinuoRef.current && actualId) {
          cambiandoTemaRef.current = true;
          void avanzarSiguiente(actualId);
        } else {
          setTrackActual(null);
        }
      });
      ws.on("error", (err) => {
        // Lo más común acá (cuando NO hay peaks precalculados, así que
        // wavesurfer todavía tiene que bajar+decodificar el archivo él
        // mismo) es que falte CORS en el bucket de R2.
        //
        // OJO: a propósito NO se hace setTrackActual(null) acá — eso
        // desmonta la barra entera (ver BarraReproductor: "if
        // (!trackActual) return null"), incluido el <p> de este mismo
        // error, así que nunca se llegaba a VER ningún aviso. Dejando el
        // track puesto (en pausa), el mensaje queda visible de verdad.
        console.error("wavesurfer error:", err);
        cambiandoTemaRef.current = false;
        setError("No se pudo reproducir (probablemente falta CORS en el bucket de R2).");
        setEstado("pausado");
      });
    }

    // Pasarle peaks + duración ya calculados (ver audio.py::calcular_peaks)
    // hace que wavesurfer se salte su descarga+decodificación completa del
    // archivo (lo que hace por su cuenta si no le pasamos esto — necesita
    // esos datos para poder dibujar la onda) y use streaming nativo en su
    // lugar: la onda aparece al toque y el audio arranca mucho más rápido,
    // sobre todo con señal floja. Si el track todavía no tiene peaks
    // (temas viejos sin backfill), quedan undefined y wavesurfer hace lo
    // de siempre para ESE tema puntual — no se rompe nada.
    // wavesurfer espera un array POR CANAL (aunque sea uno solo) — el
    // backend manda un solo array plano (mono, alcanza para dibujar la
    // onda), así que se envuelve acá en un array de un solo canal.
    const channelData = trackActual.peaks ? [trackActual.peaks] : undefined;
    if (urlCargadaRef.current && urlCargadaRef.current !== trackActual.url) {
      urlsPorLiberarRef.current.push(urlCargadaRef.current);
    }
    urlCargadaRef.current = trackActual.url;
    ws.load(trackActual.url, channelData, trackActual.duracion_seg ?? undefined);
    // Por si Android llegó a pausar el audio de silencio por su cuenta
    // (p.ej. en algún ciclo previo de throttling) — lo reafirma en cada
    // cambio de tema, no solo al crearlo.
    audioSilencioRef.current?.play().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackActual?.id, trackActual?.url]);

  // Se destruye la instancia recién cuando la barra del reproductor
  // desaparece de verdad (se cerró o terminó la cola sin continuar) — no en
  // cada cambio de tema, que es justo lo que había que dejar de hacer (ver
  // el comentario de arriba). La próxima vez que arranque algo, el
  // contenedor vuelve a existir recién por un toque real, así que una
  // instancia nueva en ese momento no tiene el problema.
  const contenedorRef = useCallback((el: HTMLDivElement | null) => {
    contenedorElRef.current = el;
    if (!el && wsRef.current) {
      wsRef.current.destroy();
      wsRef.current = null;
      cambiandoTemaRef.current = false;
      liberarUrlsViejas(true);
      descartarPausaBlanda();
      // Se pausa (no se destruye): si se arranca otro tema más tarde en
      // la misma sesión de la pestaña, lo reutilizamos ya "destrabado"
      // en vez de crear uno nuevo que necesitaría su propio toque.
      audioSilencioRef.current?.pause();
    }
  }, [liberarUrlsViejas, descartarPausaBlanda]);

  // Media Session: sin esto, el navegador no tiene forma de saber que esta
  // pestaña está reproduciendo audio "de verdad" cuando la pantalla está
  // bloqueada o el celular pasó a otra app — y en ese estado, Chrome/Safari
  // bloquean el play() automático del siguiente tema de la cola (aunque sea
  // el mismo <audio> de siempre, ver el fix de arriba). Declarar la
  // metadata y los controles acá es lo que hace que el sistema operativo
  // trate esto como una sesión de reproducción legítima en segundo plano
  // (y de paso aparecen los controles en la pantalla de bloqueo).
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    if (!trackActual) {
      navigator.mediaSession.metadata = null;
      artworkRef.current = ARTWORK_POR_DEFECTO;
      return;
    }
    const ponerMetadata = () => {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: trackActual.titulo,
        artist: trackActual.remixer ?? trackActual.artista_original ?? "PLAYLIST",
        album: "PLAYLIST",
        artwork: artworkRef.current,
      });
    };
    // Portada en la pantalla bloqueada: la del tema si ya tenemos su URL
    // firmada (la precarga la pide de antemano), si no el ícono de la app
    // hasta que llegue — nunca la portada del tema anterior.
    const path = trackActual.portada_url;
    const yaPedida = path ? urlImagenCacheada(path) : null;
    artworkRef.current = yaPedida ? [{ src: yaPedida }] : ARTWORK_POR_DEFECTO;
    ponerMetadata();
    if (!path || yaPedida) return;
    let activo = true;
    urlImagen(path)
      .then((url) => {
        if (!activo) return;
        artworkRef.current = [{ src: url }];
        ponerMetadata();
      })
      .catch(() => {
        /* sin conexión o sin acceso: queda el ícono de la app */
      });
    return () => {
      activo = false;
    };
  }, [trackActual]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    if (!trackActual) {
      navigator.mediaSession.playbackState = "none";
      return;
    }
    // "cargando" (el hueco entre que termina un tema y arranca el
    // siguiente, en reproducción continua) ANTES cafa acá en "none" —
    // que para el sistema operativo significa "no hay ninguna sesión de
    // reproducción activa". Con eso, cada transición entre temas podía
    // leerse como que la sesión TERMINÓ, y después de unos pocos ciclos
    // así Android dejaba de mostrar la notificación/controles de la
    // pantalla de bloqueo (lo que reportó Edgar: a partir del 3er tema
    // ya no aparecía más, aunque el audio seguía sonando bien). Mientras
    // haya un trackActual puesto, para el sistema esto sigue siendo una
    // sesión activa — "cargando" cuenta como "playing", nunca "none".
    navigator.mediaSession.playbackState = estado === "pausado" ? "paused" : "playing";
  }, [estado, trackActual]);

  useEffect(() => {
    reasignarControlesMediaSession();
    return () => {
      if (!("mediaSession" in navigator)) return;
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
    };
  }, [reasignarControlesMediaSession]);

  // Red de seguridad para cuando el provider en sí se desmonta (en la práctica
  // casi nunca, vive en la raíz de la app) — evita dejar un <audio> colgado.
  useEffect(() => {
    return () => {
      wsRef.current?.destroy();
      wsRef.current = null;
      audioSilencioRef.current?.pause();
      audioSilencioRef.current = null;
      if (pausarSilencioTimeoutRef.current) clearTimeout(pausarSilencioTimeoutRef.current);
      if (pausaBlandaTimerRef.current) clearTimeout(pausaBlandaTimerRef.current);
      liberarUrlsViejas(true);
    };
  }, [liberarUrlsViejas]);

  const reproducir = useCallback((track: TrackReproduccion, opciones?: ReproducirOpciones) => {
    if (opciones?.cola) setCola(opciones.cola);
    if (opciones?.resolverUrl) resolverUrlRef.current = opciones.resolverUrl;
    setTrackActual((actual) => {
      if (actual?.id === track.id) {
        // La URL que se acaba de pedir para este mismo tema no se va a
        // usar (sigue la que ya está cargada) — si era un blob: offline,
        // se suelta acá.
        if (track.url !== actual.url) liberarUrlReproduccion(track.url);
        // Ya es el track activo — togglear en vez de recrear el waveform.
        // Para REANUDAR pasa por reanudarConCebado (ver su comentario) en
        // vez de playPause() directo — para PAUSAR no hace falta nada de
        // eso, pause() no tiene el problema de "éxito fantasma".
        if (terminarPausaBlanda("reanudar")) return actual;
        if (wsRef.current?.isPlaying()) {
          pausaIntencionalRef.current = true;
          wsRef.current.pause();
        } else {
          void reanudarConCebado();
        }
        return actual;
      }
      return track;
    });
  }, [reanudarConCebado, setCola, terminarPausaBlanda]);

  const togglePlay = useCallback(() => {
    if (terminarPausaBlanda("reanudar")) return;
    if (wsRef.current?.isPlaying()) {
      if (pausarBlandoSiOculta()) return;
      pausaIntencionalRef.current = true;
      wsRef.current.pause();
    } else {
      void reanudarConCebado();
    }
  }, [reanudarConCebado, terminarPausaBlanda, pausarBlandoSiOculta]);

  const siguiente = useCallback(() => {
    const actualId = trackActualIdRef.current;
    if (actualId) void avanzarSiguiente(actualId);
  }, [avanzarSiguiente]);

  const anterior = useCallback(() => {
    const actualId = trackActualIdRef.current;
    if (actualId) void retrocederAnterior(actualId);
  }, [retrocederAnterior]);

  const cerrar = useCallback(() => {
    setTrackActual(null);
  }, []);

  const toggleModoContinuo = useCallback(() => {
    setModoContinuo((v) => {
      const nuevo = !v;
      try {
        localStorage.setItem(CLAVE_MODO_CONTINUO, nuevo ? "1" : "0");
      } catch {
        /* no pasa nada si no se puede guardar la preferencia */
      }
      return nuevo;
    });
  }, []);

  // Suma al final, sin duplicar lo que ya estuviera más adelante en la
  // cola (evita que "Agregar a la cola" tocado dos veces en el mismo tema
  // lo deje repetido) — sí permite re-agregar algo que ya pasó, por si se
  // lo quiere escuchar de nuevo más adelante.
  const agregarACola = useCallback(
    (tracks: TrackCola[]) => {
      const actual = colaRef.current;
      const actualId = trackActualIdRef.current;
      const idxActual = actualId ? actual.findIndex((t) => t.id === actualId) : -1;
      const yaDespues = new Set(actual.slice(idxActual + 1).map((t) => t.id));
      const nuevos = tracks.filter((t) => !yaDespues.has(t.id));
      if (nuevos.length === 0) return;
      setCola([...actual, ...nuevos]);
    },
    [setCola],
  );

  // Fisher-Yates, pero solo sobre la parte de la cola que todavía no
  // sonó — lo que ya pasó y el tema actual quedan donde estaban, así
  // mezclar no interrumpe ni "rebobina" lo que se está escuchando.
  const mezclarCola = useCallback(() => {
    const actual = colaRef.current;
    const actualId = trackActualIdRef.current;
    const idxActual = actualId ? actual.findIndex((t) => t.id === actualId) : -1;
    const antes = actual.slice(0, idxActual + 1);
    const resto = actual.slice(idxActual + 1);
    for (let i = resto.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [resto[i], resto[j]] = [resto[j], resto[i]];
    }
    setCola([...antes, ...resto]);
  }, [setCola]);

  // Deja sonando (si hay) el tema actual y corta ahí toda la cola — la
  // reproducción continua ya no tiene a dónde avanzar, así que termina
  // sola al acabar ese tema, en vez de seguir con lo que venía después.
  const vaciarCola = useCallback(() => {
    const actual = trackActualRef.current;
    setCola(
      actual
        ? [
            {
              id: actual.id,
              titulo: actual.titulo,
              artista_original: actual.artista_original,
              remixer: actual.remixer,
              duracion_seg: actual.duracion_seg,
              portada_url: actual.portada_url,
            },
          ]
        : [],
    );
  }, [setCola]);

  // No se puede sacar el tema que está sonando ahora mismo (no tendría
  // sentido: "sacar de la cola" es para lo que todavía no sonó).
  const quitarDeCola = useCallback(
    (id: string) => {
      if (id === trackActualIdRef.current) return;
      setCola(colaRef.current.filter((t) => t.id !== id));
    },
    [setCola],
  );

  // Ver el comentario grande en progresoListenersRef (arriba): esto es la
  // puerta de entrada/salida de ese Set, para quien necesite la posición
  // de reproducción en vivo (hoy, solo ReproductorExpandido mientras está
  // montado) sin que el resto de la app pague ese costo de renderizado.
  const suscribirseProgreso = useCallback((cb: (seg: number) => void) => {
    progresoListenersRef.current.add(cb);
    return () => {
      progresoListenersRef.current.delete(cb);
    };
  }, []);

  // Posición actual, pedida una sola vez (no reactiva) — para que quien se
  // suscribe (ver arriba) tenga un valor inicial correcto en el primer
  // render, en vez de esperar al próximo "timeupdate" (hasta ~250ms de
  // salto visible en la barra de progreso al abrir la vista expandida).
  const obtenerProgresoActual = useCallback(() => wsRef.current?.getCurrentTime() ?? 0, []);

  // Saltar a un segundo puntual — lo usa la barra de progreso arrastrable
  // de la vista expandida (ver ReproductorExpandido).
  const buscarPosicion = useCallback((seg: number) => {
    wsRef.current?.setTime(seg);
  }, []);

  const retomarSesion = useCallback(async (): Promise<string | null> => {
    const s = sesionGuardada;
    if (!s) return null;
    try {
      const r = await obtenerUrlReproduccion(s.track.id);
      saltoPendienteRef.current = s.seg > 3 ? { id: s.track.id, seg: s.seg - 2 } : null;
      reproducir(
        { ...s.track, url: r.url, duracion_seg: r.duracion_seg ?? s.track.duracion_seg, peaks: r.peaks },
        {
          cola: s.cola,
          resolverUrl: async (id) => {
            const x = await obtenerUrlReproduccion(id);
            return { url: x.url, duracion_seg: x.duracion_seg, peaks: x.peaks };
          },
        },
      );
      return null;
    } catch (e) {
      return e instanceof Error && e.message ? e.message : "No se pudo retomar el tema.";
    }
  }, [sesionGuardada, reproducir]);

  const descartarSesion = useCallback(() => {
    escribirSesionGuardada(null);
    setSesionGuardada(null);
  }, []);

  return (
    <PlayerContext.Provider
      value={{
        trackActual,
        estado,
        error,
        modoContinuo,
        toggleModoContinuo,
        contenedorRef,
        reproducir,
        togglePlay,
        siguiente,
        anterior,
        cerrar,
        cola: colaVisible,
        agregarACola,
        mezclarCola,
        vaciarCola,
        quitarDeCola,
        duracionRealSeg,
        suscribirseProgreso,
        obtenerProgresoActual,
        buscarPosicion,
        sesionGuardada: trackActual ? null : sesionGuardada,
        retomarSesion,
        descartarSesion,
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer debe usarse dentro de <PlayerProvider>");
  return ctx;
}
