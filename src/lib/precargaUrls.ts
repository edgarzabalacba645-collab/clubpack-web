import { useEffect } from "react";
import { precargarUrlsEscucha } from "./offline";

/**
 * Pide de antemano, en un solo pedido, las URLs para escuchar de los temas
 * que una lista muestra (ver precargarUrlsEscucha en lib/offline.ts), así
 * al tocar uno arranca sin esperar al servidor. Se renueva sola mientras la
 * lista siga en pantalla (las URLs se reusan 10 minutos) y al volver a la app.
 */
export function usePrecargaUrls(ids: string[]) {
  const clave = ids.slice(0, 40).join(",");
  useEffect(() => {
    if (!clave) return;
    const lista = clave.split(",");
    precargarUrlsEscucha(lista);
    const intervalo = setInterval(() => precargarUrlsEscucha(lista), 4 * 60 * 1000);
    const alVolver = () => {
      if (document.visibilityState === "visible") precargarUrlsEscucha(lista);
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [clave]);
}
