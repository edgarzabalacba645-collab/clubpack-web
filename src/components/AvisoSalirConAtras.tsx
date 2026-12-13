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
 * pueda atajar en ESE instante puntual — por eso no alcanza con
 * "escuchar el botón atrás", hay que ADELANTARSE dejando siempre una
 * entrada de resguardo en el historial.
 *
 * PRIMER INTENTO (ya descartado): un aviso tipo "tocá atrás de nuevo
 * para salir" que se autoocultaba solo a los ~2.5s. Edgar lo probó:
 * esperó más de esos 2.5s, tocó atrás de nuevo, y la app se cerró
 * igual — osea que el margen por tiempo no era confiable (Android
 * puede frenar/demorar los timers de la pestaña en segundo plano o con
 * la pantalla bloqueada, así que ese cronómetro no es de fiar). Edgar
 * mismo pidió algo "más grande y definitivo": un cartel de confirmación
 * que se quede ahí, sin vencimiento por tiempo, con botones "Sí"/"No".
 *
 * ESTA VERSIÓN: sin ningún timer. Cada vez que se consume la entrada de
 * resguardo (cualquier toque de atrás que la gaste), SIEMPRE se repone
 * una entrada nueva al toque (así nunca queda desprotegido) y se
 * muestra un modal fijo "¿Querés cerrar PLAYLIST?" que se queda ahí
 * hasta que el usuario responde:
 *   - "No, quedarme": cierra el modal nomás — ya quedó repuesto el
 *     resguardo, así que el próximo toque de atrás vuelve a preguntar.
 *   - "Sí, cerrar": vacía TODO el historial que se haya ido acumulando
 *     de navegar dentro de la app (no solo la entrada de resguardo),
 *     con una tanda de "atrás" reales uno atrás del otro hasta que no
 *     quede ninguno más. LIMITACIÓN DE LA PLATAFORMA, no de esta app:
 *     una página web no tiene ninguna forma de forzar el cierre de la
 *     ventana/app desde JavaScript si no fue ella quien la abrió (por
 *     seguridad del navegador) — y como PLAYLIST es una PWA instalada
 *     "a secas" (sin empaquetado nativo tipo TWA/Capacitor), esto vale
 *     también acá. Lo más parecido que se puede hacer sin eso es dejar
 *     a la app ya parada en el fondo real del historial apenas se
 *     confirma — así, de ahí en más, CUALQUIER toque de atrás más
 *     (incluso sin querer) cierra la app de una, sin volver a mostrar
 *     ningún aviso en el medio.
 *
 * Es deliberadamente GLOBAL (vale para toda la app, no distingue en qué
 * pantalla estás ni si hay un tema sonando — Edgar pidió, directamente,
 * que atrás nunca cierre de golpe).
 */

/**
 * Ventanas que se cierran con "atrás" en vez de preguntar si salir de la
 * app (p. ej. la hoja de opciones de un tema, ver MenuContextualTrack).
 * Se registran al abrirse y se sacan al cerrarse; el "atrás" cierra la
 * última que se abrió.
 */
const cierresPorAtras: Array<() => void> = [];

export function cerrarConAtras(cerrar: () => void): () => void {
  cierresPorAtras.push(cerrar);
  return () => {
    const i = cierresPorAtras.lastIndexOf(cerrar);
    if (i >= 0) cierresPorAtras.splice(i, 1);
  };
}

function reponerResguardo() {
  // Sin segundo argumento de url: reusa la url actual tal cual está, así
  // que no se nota ningún cambio de pantalla.
  window.history.pushState({ __avisoSalirResguardo: true }, "");
}

export default function AvisoSalirConAtras() {
  const [confirmando, setConfirmando] = useState(false);
  // Aviso "tocá atrás una vez más para salir", después de "Sí, cerrar"
  // (Chrome no deja que la app se cierre sola: ese último atrás lo tiene
  // que dar el usuario — ver el comentario de arriba).
  const [avisoUltimoAtras, setAvisoUltimoAtras] = useState(false);
  const saliendoConfirmadoRef = useRef(false);
  // true cuando ya se terminó de vaciar el historial tras "Sí, cerrar".
  const historialVaciadoRef = useRef(false);

  // Si después de "Sí, cerrar" el usuario sigue usando la app (toca la
  // pantalla en vez de atrás), se saca el aviso y se vuelve a poner el
  // resguardo, para que el próximo atrás vuelva a preguntar en vez de
  // cerrar de golpe.
  useEffect(() => {
    if (!avisoUltimoAtras) return;
    function alTocarPantalla() {
      setAvisoUltimoAtras(false);
      if (historialVaciadoRef.current) {
        historialVaciadoRef.current = false;
        reponerResguardo();
      }
    }
    window.addEventListener("pointerdown", alTocarPantalla);
    return () => window.removeEventListener("pointerdown", alTocarPantalla);
  }, [avisoUltimoAtras]);

  useEffect(() => {
    // Entrada de resguardo inicial, apenas arranca la app — así, aunque
    // el usuario toque atrás ni bien la abre (sin haber navegado a
    // ningún lado todavía), ya hay algo que atajar antes de cerrarse.
    reponerResguardo();

    function alTocarAtras() {
      if (saliendoConfirmadoRef.current) {
        // Este "atrás" lo disparamos nosotros mismos, después de que el
        // usuario tocó "Sí, cerrar" en el modal — lo dejamos correr tal
        // cual, sin volver a interceptarlo.
        saliendoConfirmadoRef.current = false;
        return;
      }
      // Hay una hoja/ventana abierta que se cierra con atrás: se cierra
      // esa y se repone el resguardo, sin preguntar si salir.
      const cerrarHoja = cierresPorAtras.pop();
      if (cerrarHoja) {
        reponerResguardo();
        cerrarHoja();
        return;
      }
      // Cualquier otro toque de atrás (el primero, o cualquiera
      // posterior mientras el modal ya estuviera abierto): reponemos el
      // resguardo YA MISMO — no se nota ningún cambio de pantalla — y
      // mostramos el modal. Sin cronómetro: se queda ahí hasta que el
      // usuario responda.
      reponerResguardo();
      setConfirmando(true);
    }

    window.addEventListener("popstate", alTocarAtras);
    return () => window.removeEventListener("popstate", alTocarAtras);
  }, []);

  function quedarme() {
    setConfirmando(false);
  }

  function cerrarDeVerdad() {
    setConfirmando(false);
    // Intento directo (solo funciona si esta ventana la abrió un script
    // — no es el caso de una PWA instalada, pero no hace daño probar).
    window.close();
    historialVaciadoRef.current = false;
    vaciarHistorialYsalir();
    setAvisoUltimoAtras(true);
  }

  /**
   * Hace "atrás" real, uno atrás del otro, hasta vaciar TODO lo que se
   * haya acumulado en el historial (no solo la entrada de resguardo) —
   * en vez de un único salto grande con `history.go(-N)`, que en los
   * navegadores no tiene un comportamiento garantizado al pasarse de
   * rango (puede no hacer nada). Cada paso es un `history.back()` común
   * y silencioso: se nota, si acaso, como un parpadeo rapidísimo por
   * pantallas anteriores, nunca como que la app "se re-abre".
   *
   * Cada paso vuelve a marcar `saliendoConfirmadoRef` en true JUSTO
   * antes de disparar el "atrás", para que el listener de más arriba
   * (que escucha TODOS los popstate, incluidos estos) lo siga ignorando
   * paso a paso, en vez de volver a mostrar el aviso a mitad de camino.
   *
   * Para saber cuándo ya no queda más para atrás: si un paso no dispara
   * ningún popstate en un ratito, es que `history.back()` no tenía nada
   * que hacer — ahí paramos. `TOPE` es solo un resguardo de seguridad
   * para nunca quedar en un loop infinito por algún caso raro.
   */
  function vaciarHistorialYsalir() {
    let intentos = 0;
    const TOPE = 50;

    function siguientePaso() {
      intentos += 1;
      if (intentos > TOPE) return;

      let avanzo = false;
      function alAvanzar() {
        avanzo = true;
        window.removeEventListener("popstate", alAvanzar);
        setTimeout(siguientePaso, 0);
      }
      window.addEventListener("popstate", alAvanzar);

      saliendoConfirmadoRef.current = true;
      window.history.back();

      setTimeout(() => {
        if (!avanzo) {
          // No hubo popstate: no quedaba más historial para atrás — ya
          // estamos en el fondo de verdad, dejamos de intentar.
          window.removeEventListener("popstate", alAvanzar);
          saliendoConfirmadoRef.current = false;
          historialVaciadoRef.current = true;
        }
      }, 200);
    }

    siguientePaso();
  }

  if (!confirmando) {
    if (!avisoUltimoAtras) return null;
    return (
      <div
        role="status"
        className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 bg-ink-fixed text-white text-sm font-semibold px-5 py-3 rounded-full shadow-lg pointer-events-none text-center max-w-[90vw]"
      >
        Listo, tocá atrás una vez más para salir
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-overlay flex items-center justify-center z-50 px-4">
      <div className="bg-card rounded-2xl p-6 max-w-sm w-full flex flex-col gap-4 text-center items-center">
        <span className="text-3xl" aria-hidden="true">
          👋
        </span>
        <h2 className="font-display font-bold text-lg m-0">¿Querés cerrar PLAYLIST?</h2>
        <p className="text-sm text-body leading-relaxed m-0">
          Si hay un tema sonando, se va a cortar.
        </p>
        <button
          type="button"
          onClick={quedarme}
          className="text-sm font-semibold bg-accent text-white px-6 py-3 rounded-full w-full appearance-none border-none cursor-pointer"
        >
          No, quedarme
        </button>
        <button
          type="button"
          onClick={cerrarDeVerdad}
          className="text-sm font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
        >
          Sí, cerrar
        </button>
      </div>
    </div>
  );
}
