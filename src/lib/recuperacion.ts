// "Olvidé mi contraseña": Supabase manda un mail con un enlace de un solo
// uso. Al abrirlo, el enlace inicia sesión y trae "type=recovery" en la URL.
// Guardamos una marca en esta pestaña (sessionStorage) para mandar a la
// persona a /nueva-clave y que ponga la contraseña nueva ahí, en vez de
// dejarla entrar directo al catálogo sin cambiarla.

const CLAVE = "playlist_recuperando_clave";

export function marcarRecuperacion() {
  try {
    sessionStorage.setItem(CLAVE, "1");
  } catch {
    /* sin sessionStorage: igual queda el evento PASSWORD_RECOVERY */
  }
}

export function enRecuperacion(): boolean {
  try {
    return sessionStorage.getItem(CLAVE) === "1";
  } catch {
    return false;
  }
}

export function terminarRecuperacion() {
  try {
    sessionStorage.removeItem(CLAVE);
  } catch {
    /* nada */
  }
}

/** Se llama antes de crear el cliente de Supabase (que limpia la URL). */
export function detectarEnlaceDeRecuperacion() {
  if (typeof window === "undefined") return;
  if (/[#&?]type=recovery(&|$)/.test(window.location.hash + window.location.search)) marcarRecuperacion();
}

/** Dirección a la que vuelve el mail de recuperación. */
export function urlNuevaClave(): string {
  return `${window.location.origin}/nueva-clave`;
}
