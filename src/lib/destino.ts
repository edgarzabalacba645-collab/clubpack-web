/**
 * Adónde llevar a alguien después de entrar. Se usa con los enlaces
 * compartidos (por ejemplo una lista por WhatsApp): quien lo abre sin
 * sesión ve la pantalla de entrada/registro y, al entrar, llega a esa
 * página en vez de al catálogo. Se guarda en localStorage (no en la
 * navegación) para que también funcione al confirmar la cuenta desde el
 * mail, que vuelve a abrir la app desde el inicio. Vence en un día para
 * no llevar a nadie a un enlace viejo.
 */
const CLAVE = "playlist_destino_tras_entrar";
const VIGENCIA_MS = 24 * 60 * 60 * 1000;

function rutaValida(ruta: string): boolean {
  return ruta.startsWith("/") && !ruta.startsWith("//") && ruta !== "/";
}

export function guardarDestino(ruta: string) {
  if (!rutaValida(ruta)) return;
  try {
    localStorage.setItem(CLAVE, JSON.stringify({ ruta, hasta: Date.now() + VIGENCIA_MS }));
  } catch {
    /* sin almacenamiento: entra al catálogo como siempre */
  }
}

/** El destino guardado, si sigue vigente (no lo borra). */
export function leerDestino(): string | null {
  try {
    const crudo = localStorage.getItem(CLAVE);
    if (!crudo) return null;
    const { ruta, hasta } = JSON.parse(crudo) as { ruta?: unknown; hasta?: unknown };
    if (typeof ruta !== "string" || typeof hasta !== "number" || Date.now() > hasta || !rutaValida(ruta)) {
      localStorage.removeItem(CLAVE);
      return null;
    }
    return ruta;
  } catch {
    return null;
  }
}

/** Devuelve el destino guardado y lo borra (se usa una sola vez). */
export function tomarDestino(): string | null {
  const ruta = leerDestino();
  try {
    localStorage.removeItem(CLAVE);
  } catch {
    /* nada */
  }
  return ruta;
}
