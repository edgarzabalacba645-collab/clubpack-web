import { useEffect, useRef, useState } from "react";
import { EVENTO_IMAGEN_ACTUALIZADA, urlImagen, urlImagenCacheada } from "../lib/api";

const GENERICA = "/portada-generica.svg";

/**
 * Carátula de un track (o imagen de herramienta DJ, mismo patrón):
 * `path` es la key en R2 (p.ej. "portadas/{id}.jpg"), que requiere pedir
 * una URL firmada al backend — si no hay portada, muestra la genérica
 * de ClubPack sin pedir nada.
 *
 * Esa URL firmada NO se pide apenas se monta el componente: se espera a
 * que la imagen esté a punto de entrar en pantalla (IntersectionObserver,
 * con 200px de margen para que llegue lista un poco antes). El atributo
 * `loading="lazy"` del <img> solo demora la DESCARGA de los bytes una
 * vez que `src` ya está puesto — no evita el pedido al backend, que
 * además dispara un chequeo de suscripción contra Supabase en cada
 * llamada (ver requiere_acceso_activo). Sin este freno, una página con
 * muchas tarjetas montadas de una (el catálogo completo, o un carrusel
 * con tarjetas fuera de vista a los costados) le pega al backend una
 * vez por cada portada aunque el usuario nunca llegue a verla.
 */
export default function Portada({
  path,
  alt,
  className,
}: {
  path: string | null;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string>(GENERICA);
  const [enVista, setEnVista] = useState(false);
  // Sube cuando se reemplaza la imagen de este mismo path (misma key en
  // R2): fuerza a pedir una URL firmada nueva en vez de quedarse con la
  // de la imagen anterior.
  const [version, setVersion] = useState(0);
  const reemplazandoRef = useRef(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (!path) return;
    const alActualizar = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== path) return;
      reemplazandoRef.current = true;
      setVersion((v) => v + 1);
    };
    window.addEventListener(EVENTO_IMAGEN_ACTUALIZADA, alActualizar);
    return () => window.removeEventListener(EVENTO_IMAGEN_ACTUALIZADA, alActualizar);
  }, [path]);

  useEffect(() => {
    const el = imgRef.current;
    if (!el || enVista) return;
    if (!("IntersectionObserver" in window)) {
      // Navegador sin soporte (rarísimo hoy): mejor pedirla siempre que
      // no mostrar nunca la portada real.
      setEnVista(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entradas) => {
        if (entradas[0]?.isIntersecting) {
          setEnVista(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enVista]);

  useEffect(() => {
    if (!enVista) return;
    if (!path) {
      setSrc(GENERICA);
      return;
    }
    // Cambió el tema (p.ej. el reproductor pasó al siguiente): no dejar
    // la portada anterior mientras llega la nueva — la nueva al toque si
    // ya estaba pedida, si no la genérica hasta que llegue.
    const yaPedida = urlImagenCacheada(path);
    // Si se acaba de reemplazar la imagen, dejar la anterior a la vista
    // mientras llega la nueva (en vez de saltar a la genérica).
    const reemplazando = reemplazandoRef.current;
    reemplazandoRef.current = false;
    if (yaPedida || !reemplazando) setSrc(yaPedida ?? GENERICA);
    if (yaPedida) return;
    let activo = true;
    urlImagen(path)
      .then((url) => {
        if (activo) setSrc(url);
      })
      .catch(() => {
        if (activo) setSrc(GENERICA);
      });
    return () => {
      activo = false;
    };
  }, [path, enVista, version]);

  return <img ref={imgRef} src={src} alt={alt} className={className} loading="lazy" />;
}
