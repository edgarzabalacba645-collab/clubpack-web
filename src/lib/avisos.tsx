import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Mensajes emergentes ("toast") para avisos cortos como "Sumado a …".
 * Antes estos avisos eran un globito pegado a los tres puntos de cada
 * tema, que quedaba recortado dentro de la tarjeta y había que tocar
 * "Ok" para cerrarlo (Edgar no siempre podía, 14/12/2026). Ahora se
 * muestran abajo, sobre toda la pantalla, y se van solos.
 */
type Aviso = { id: number; texto: string; ms: number };
type Escucha = (a: Aviso) => void;

const escuchas = new Set<Escucha>();
let siguienteId = 1;

/** Muestra un aviso emergente. `ms`: cuánto queda en pantalla. */
export function mostrarAviso(texto: string, ms = 3500): void {
  const aviso = { id: siguienteId++, texto, ms };
  for (const cb of escuchas) cb(aviso);
}

/** Se monta una sola vez (en AppShell). */
export function AvisosEmergentes() {
  const [aviso, setAviso] = useState<Aviso | null>(null);

  useEffect(() => {
    const cb: Escucha = (a) => setAviso(a);
    escuchas.add(cb);
    return () => {
      escuchas.delete(cb);
    };
  }, []);

  useEffect(() => {
    if (!aviso) return;
    const t = window.setTimeout(() => setAviso((actual) => (actual?.id === aviso.id ? null : actual)), aviso.ms);
    return () => window.clearTimeout(t);
  }, [aviso]);

  if (!aviso) return null;
  return createPortal(
    <div
      className="fixed inset-x-0 z-[60] flex justify-center px-4 pointer-events-none"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 8.5rem)" }}
    >
      <div
        role="status"
        aria-live="polite"
        onClick={() => setAviso(null)}
        className="pointer-events-auto max-w-md w-fit bg-ink text-cream text-sm font-medium rounded-xl px-4 py-3 shadow-lg break-words cursor-pointer"
      >
        {aviso.texto}
      </div>
    </div>,
    document.body,
  );
}
