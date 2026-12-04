import Portada from "./Portada";

/**
 * Carátula "collage" de una playlist, al estilo Spotify: un cuadrado
 * armado con las carátulas de hasta 4 de sus temas, en vez de un ícono
 * genérico — así cada playlist se distingue de un vistazo en la lista
 * compacta sin que nadie tenga que subir una imagen a mano.
 *
 * - 4 temas o más con carátula propia → grilla 2x2 con las primeras 4
 *   (sin repetir carátulas iguales, por si varios temas comparten una).
 * - 1 a 3 → se muestra la primera carátula sola, agrandada.
 * - 0 (playlist vacía, o ningún tema tiene carátula todavía) → la
 *   genérica de siempre (Portada ya la resuelve con path null).
 *
 * Reutiliza Portada para cada celda, así cada carátula pide su URL
 * firmada de forma perezosa (IntersectionObserver) igual que en
 * cualquier otra lista de tracks — nada nuevo que mantener ahí.
 */
export default function CaratulaPlaylist({
  tracks,
  nombre,
  className = "",
}: {
  tracks: { portada_url: string | null }[];
  nombre: string;
  className?: string;
}) {
  const unicas = Array.from(new Set(tracks.map((t) => t.portada_url).filter((p): p is string => !!p)));

  if (unicas.length >= 4) {
    return (
      <div className={`${className} grid grid-cols-2 grid-rows-2 overflow-hidden shrink-0`}>
        {unicas.slice(0, 4).map((p, i) => (
          <Portada key={p + i} path={p} alt="" className="w-full h-full object-cover" />
        ))}
      </div>
    );
  }

  return (
    <div className={`${className} overflow-hidden shrink-0`}>
      <Portada path={unicas[0] ?? null} alt={`Carátula de ${nombre}`} className="w-full h-full object-cover" />
    </div>
  );
}
