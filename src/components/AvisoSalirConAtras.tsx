import { useEffect, useRef, useState } from "react";

/**
 * Evita que la PWA se cierre de GOLPE con el botón/gesto de "atrás" del
 * celular (a pedido de Edgar, que la encontró cerrada en seco mientras
 * sonaba un tema, apretando el botón de atrás del SISTEMA — no un botón
 * de la propia app).
 *
 * Por qué pasa: la app está instalada como PWA en modo "standalone"
 * (ver public/manifest.webmanifest) y usa rutas internas con
 * BrowserRouter. El "atrás" del sistema navega el historial del
 * navegador como cualquier página web — y en cuanto ese historial se
 * queda sin nada más para sacar (por ejemplo, apenas se abre la app y
 * sin haber navegado a ningún lado todavía), Android no tiene otra cosa
 * que hacer que cerrar la app directo. No hay ningún evento que la app
 * pueda atajar en ESE instante puntual — por eso no alcanza con "escuchar
 * el botón atrás", hay que ADELANTARSE dejando siempre una entrada de
 * resguardo en el historial.
 *
 * La solución (la misma que usan WhatsApp y la mayoría de las apps
 * Android con esta pantalla única / navegación por pestañas, no por
 * "iself apilado"): mantener siempre UNA entrada de más en el historial,
 * con la MISMA url que la actual (pushState sin url = no se nota ningún
 * cambio de pantalla). Cuando el usuario toca atrás y consume esa
 * entrada, en vez de dejar que se note:
 *   - si es la PRIMERA vez (o ya pasó el margen de los últimos ~2.5s):
 *     mostramos el aviso "Tocá atrás de nuevo para salir" y reponemos
 *     la entrada de resguardo — la salida real queda pospuesta.
 *   - si el usuario insiste y toca atrás DE NUEVO dentro de ese margen:
 *     esta vez no reponemos nada, y se deja que el "atrás" corra de
 *     verdad (puede terminar cerrando la app, o yendo a la pantalla
 *     anterior real si todavía quedaba alguna más abajo).
 *
 * Es deliberadamente GLOBAL (vale para toda la app, no distingue en qué
 * pantalla estás ni si hay un tema sonando — Edgar pidió, directamente,
 * que atrás nunca cierre de golpe) y deliberadamente SIMPLE: no intenta
 * reconstruir con precisión "cuántas pantallas reales visitadas quedan
 * abajo" (eso requeriría llevar la cuenta en sincronía con cada
 * navegación de React Router, mucho más frágil de mantener bien). La
 * consecuencia de esta simpleza: el aviso puede aparecer también en
 * algún toque de atrás que SÍ tenía una pantalla real a la que volver
 * (no solo cuando se está por cerrar la app del todo) — un aviso de más
 * no rompe nada, perder un tema sonando de golpe si lo hace.
 */

const DURACION_AVISO_MS = 2500;

function reponerResguardo() {
  // Sin segundo argumento de url: reusa la url actual tal cual está, así
  // que no se nota ningún cambio de pantalla.
  window.history.pushState({ __avisoSalirResguardo: true }, "");
}

export default function AvisoSalirConAtras() {
  const [mostrarAviso, setMostrarAviso] = useState(false);
  const avisadoRef = useRef(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Entrada de resguardo inicial, apenas arranca la app — así, aunque
    // el usuario toque atrás ni bien la abre (sin haber navegado a
    // ningún lado todavía), ya hay algo que atajar antes de cerrarse.
    reponerResguardo();

    function alTocarAtras() {
      if (avisadoRef.current) {
        // Ya habíamos avisado hace poco y el usuario insistió: dejamos
        // que esta vez corra de verdad (no reponemos nada).
        avisadoRef.current = false;
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        return;
      }
      // Primera vez (o ya venció el margen anterior): neutralizamos este
      // "atrás" reponiendo YA MISMO una entrada de resguardo nueva — no
      // se nota ningún cambio — y avisamos.
      reponerResguardo();
      avisadoRef.current = true;
      setMostrarAviso(true);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => {
        avisadoRef.current = false;
        setMostrarAviso(false);
      }, DURACION_AVISO_MS);
    }

    window.addEventListener("popstate", alTocarAtras);
    return () => {
      window.removeEventListener("popstate", alTocarAtras);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  if (!mostrarAviso) return null;

  return (
    <div className="fixed bottom-24 inset-x-0 z-40 flex justify-center px-4 pointer-events-none">
      <div
        role="status"
        className="bg-ink text-cream text-sm font-medium rounded-full px-5 py-2.5 shadow-lg text-center"
      >
        Tocá atrás de nuevo para salir
      </div>
    </div>
  );
}
