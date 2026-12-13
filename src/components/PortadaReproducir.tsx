import Portada from "./Portada";

/**
 * Portada de un tema en una fila de lista, en el lugar donde antes iba
 * el botón redondo de play (pedido de Edgar, 13/12/2026, como en
 * Spotify). Tocar la fila reproduce; acá solo se dibuja el estado encima
 * de la portada: "…" mientras carga, un ecualizador si es el tema actual
 * (animado si suena, quieto en pausa), y
 * un candado chico si el usuario no puede escucharlo. Sin portada propia,
 * Portada ya muestra la genérica.
 */
export default function PortadaReproducir({
  path,
  puede,
  esActual,
  sonando,
  cargando,
}: {
  path: string | null;
  puede: boolean;
  esActual: boolean;
  sonando: boolean;
  cargando: boolean;
}) {
  return (
    <span className="relative shrink-0 w-12 h-12 rounded-md overflow-hidden bg-cream border border-border-soft block">
      <Portada path={path} alt="" className="w-full h-full object-cover" />
      {cargando ? (
        <span className="absolute inset-0 bg-black/50 text-white text-sm flex items-center justify-center">…</span>
      ) : esActual ? (
        // Tema que suena: ecualizador animado; en pausa, quieto.
        <span className="absolute inset-0 bg-black/50 flex items-center justify-center">
          <span className={`flex items-end gap-[3px] h-4 ${sonando ? "eq-anim" : ""}`} aria-hidden="true">
            <span className="eq-barra block w-[3px] h-full rounded-sm bg-accent" />
            <span className="eq-barra block w-[3px] h-full rounded-sm bg-accent" />
            <span className="eq-barra block w-[3px] h-full rounded-sm bg-accent" />
          </span>
        </span>
      ) : !puede ? (
        <span className="absolute right-0.5 bottom-0.5 w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2a4 4 0 0 0-4 4v3H7a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-1V6a4 4 0 0 0-4-4Zm-2 7V6a2 2 0 1 1 4 0v3Z" />
          </svg>
        </span>
      ) : null}
    </span>
  );
}

/** Íconos chiquitos al lado del artista: favorito, guardado sin
 * conexión, y "…" mientras se guarda o se baja. */
export function MarcasFila({
  favorito,
  offline,
  trabajando,
}: {
  favorito: boolean;
  offline: boolean;
  trabajando: boolean;
}) {
  if (!favorito && !offline && !trabajando) return null;
  return (
    <span className="inline-flex items-center gap-1 mr-1.5 align-[-2px]">
      {favorito && (
        <svg width="12" height="12" viewBox="0 0 24 24" className="text-accent-pink" aria-label="Favorito">
          <path
            d="M12 21s-6.7-4.3-9.3-8.1C.6 9.8 1.6 5.6 5 4.3c2.1-.8 4.4 0 5.7 1.7l1.3 1.7 1.3-1.7c1.3-1.7 3.6-2.5 5.7-1.7 3.4 1.3 4.4 5.5 2.3 8.6C18.7 16.7 12 21 12 21Z"
            fill="currentColor"
          />
        </svg>
      )}
      {offline && (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" className="text-accent-lime" aria-label="Guardado sin conexión">
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <path d="m8 12.5 3 3 5-6" stroke="#111" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {trabajando && <span className="text-muted-2">…</span>}
    </span>
  );
}
