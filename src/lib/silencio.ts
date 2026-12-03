/**
 * Detección de silencio final + generación de la "onda" (envolvente de
 * picos de amplitud) para el editor de recorte de Admin/Subir Track —
 * ver components/EditorRecorteSilencio.tsx. A pedido de Edgar: hay
 * temas grabados con 1-2 minutos de silencio pegados al final, como
 * parte del mismo archivo, y esto deja verlos y recortarlos antes (o
 * después) de que entren al catálogo.
 */

/**
 * Umbral de amplitud de pico (escala 0..1, mismo rango que `peaks` acá
 * abajo y en audio.py::calcular_peaks) por debajo del cual un tramo del
 * audio se considera "silencio" a los fines de SUGERIR un corte — no es
 * cero exacto porque cualquier grabación real trae algo de ruido de
 * piso. -50dBFS de pico es conservador a propósito: un fade-out suave o
 * un final con cola de reverb todavía se nota (no dispara el corte
 * antes de tiempo), pero el silencio "de verdad" que se cuela al final
 * de algunas grabaciones (el caso que reportó Edgar) queda bien por
 * debajo. Es solo una SUGERENCIA — el admin siempre puede arrastrar el
 * punto de corte a mano si esto se equivoca.
 */
const UMBRAL_PICO_SILENCIO = 10 ** (-50 / 20); // ≈ 0.00316

/**
 * A cuántos puntos se reduce la onda completa — mismo valor que
 * PEAKS_CANTIDAD_PUNTOS en el backend (app/audio.py::calcular_peaks),
 * para que la resolución de un track que ya trae `peaks` calculado y la
 * de un archivo recién elegido (ver generarPeaksDesdeArchivo) queden
 * parejas.
 */
export const CANTIDAD_PUNTOS_ONDA = 1200;

/**
 * Por encima de esta duración no se intenta decodificar el audio
 * entero en el navegador para generar la onda (ver
 * generarPeaksDesdeArchivo) — mismo umbral que NIVELADO_DURACION_MAX_SEG
 * en el backend: da de sobra para cualquier tema/remix normal (lo
 * habitual son 3-10 min) y deja afuera a los megamixes, que son justo
 * los que podrían tardar varios segundos o pesar demasiada memoria para
 * decodificar del todo como PCM en un celular (una mezcla de 60 minutos
 * decodificada pesa más de 1GB en memoria).
 */
export const UMBRAL_ONDA_COMPLETA_SEG = 25 * 60;

/**
 * Recorre `peaks` (picos de amplitud 0..1, parejos en el tiempo a lo
 * largo de `duracionSeg`) de atrás para adelante y devuelve el segundo
 * donde empieza el silencio final: el primer tramo (contando desde el
 * final) que YA tiene señal por encima del umbral marca dónde termina
 * el contenido real, así que el corte sugerido es justo después de ese
 * tramo. Devuelve null si TODO el archivo quedó por debajo del umbral
 * (no hay un corte razonable para sugerir — el admin ajusta a mano).
 */
export function detectarCorteSilencioFinal(peaks: number[], duracionSeg: number): number | null {
  for (let i = peaks.length - 1; i >= 0; i--) {
    if (peaks[i] > UMBRAL_PICO_SILENCIO) {
      const proporcion = (i + 1) / peaks.length;
      return Math.min(duracionSeg, proporcion * duracionSeg);
    }
  }
  return null;
}

/**
 * Duración de un archivo de audio local SIN decodificarlo entero — solo
 * lee los metadatos del contenedor vía un <audio> oculto (rápido y
 * liviano incluso con archivos grandes, a diferencia de
 * generarPeaksDesdeArchivo), para decidir si vale la pena el decode
 * completo. null si no se pudo leer (archivo corrupto, formato no
 * soportado por el navegador, etc.) — quien llama degrada con gracia al
 * modo manual en ese caso.
 */
export function leerDuracionLiviana(archivo: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(archivo);
    const el = new Audio();
    const limpiar = () => {
      el.removeEventListener("loadedmetadata", alCargar);
      el.removeEventListener("error", alFallar);
      URL.revokeObjectURL(url);
    };
    const alCargar = () => {
      const d = el.duration;
      limpiar();
      resolve(Number.isFinite(d) ? d : null);
    };
    const alFallar = () => {
      limpiar();
      resolve(null);
    };
    el.addEventListener("loadedmetadata", alCargar);
    el.addEventListener("error", alFallar);
    el.preload = "metadata";
    el.src = url;
  });
}

/**
 * Decodifica un archivo de audio local ENTERO en el navegador (Web
 * Audio API) y lo reduce a la misma envolvente de picos que calcula el
 * backend (audio.py::calcular_peaks), para poder dibujar la onda y
 * sugerir un corte ANTES de subir nada. A propósito solo se llama para
 * archivos de duración moderada (ver leerDuracionLiviana +
 * UMBRAL_ONDA_COMPLETA_SEG en EditorRecorteSilencio, que decide cuándo
 * vale la pena esto): decodificar audio completo implica tenerlo entero
 * en memoria como PCM sin comprimir, que para una mezcla larga puede
 * pesar más de 1GB — demasiado para intentarlo siempre, incluso en
 * desktop, y bastante más riesgoso en el navegador de un celular.
 *
 * Devuelve null si no se pudo decodificar (formato no soportado por el
 * navegador, archivo corrupto) — quien llama degrada con gracia al modo
 * manual en ese caso, igual que si el archivo fuera demasiado largo.
 */
export async function generarPeaksDesdeArchivo(
  archivo: File,
): Promise<{ peaks: number[]; duracionSeg: number } | null> {
  try {
    const arrayBuffer = await archivo.arrayBuffer();
    const ContextoAudio =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const contexto = new ContextoAudio();
    let buffer: AudioBuffer;
    try {
      buffer = await contexto.decodeAudioData(arrayBuffer);
    } finally {
      // No hace falta esperar a que cierre — es solo liberar el
      // AudioContext del navegador, no afecta el resultado ya decodificado.
      void contexto.close().catch(() => {});
    }

    const canales = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const totalMuestras = buffer.length;
    const tamanoTramo = Math.max(1, Math.ceil(totalMuestras / CANTIDAD_PUNTOS_ONDA));
    const peaks: number[] = [];
    for (let inicio = 0; inicio < totalMuestras; inicio += tamanoTramo) {
      const fin = Math.min(inicio + tamanoTramo, totalMuestras);
      let pico = 0;
      for (const canal of canales) {
        for (let i = inicio; i < fin; i++) {
          const v = Math.abs(canal[i]);
          if (v > pico) pico = v;
        }
      }
      peaks.push(Math.min(1, pico));
    }
    return { peaks, duracionSeg: buffer.duration };
  } catch {
    return null;
  }
}
