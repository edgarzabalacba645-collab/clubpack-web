/**
 * Compartir un enlace de PLAYLIST (una lista, un tema) con el menú de
 * compartir del celular: WhatsApp, Telegram, etc. Donde no hay ese menú
 * (algunas compus) copia el texto con el enlace para pegarlo.
 *
 * Devuelve qué pasó, para que quien llama muestre el aviso que
 * corresponda. "cancelado" = cerró el menú sin elegir (no es un error).
 */
export type ResultadoCompartir = "compartido" | "copiado" | "cancelado" | "sinCopiar";

export async function compartirEnlace(titulo: string, texto: string, url: string): Promise<ResultadoCompartir> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: titulo, text: texto, url });
      return "compartido";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelado";
      // Otro error (p.ej. el navegador no deja): se copia el enlace.
    }
  }
  try {
    await navigator.clipboard.writeText(`${texto}: ${url}`);
    return "copiado";
  } catch {
    return "sinCopiar";
  }
}

/** `codigo`: el código propio de la lista (playlists.codigo_compartir,
 * sql/036). Con él, quien recibe el enlace puede abrir la lista aunque
 * sea privada, como en Spotify. */
export function enlaceLista(id: string, codigo?: string | null): string {
  const base = `${window.location.origin}/playlists?lista=${id}`;
  return codigo ? `${base}&c=${codigo}` : base;
}

export function enlaceTema(id: string): string {
  return `${window.location.origin}/catalogo?tema=${id}`;
}
