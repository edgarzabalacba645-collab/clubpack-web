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
 *   - "Sí, cerrar": deja pasar un "atrás" real (sin reponer nada) para
 *     avanzar hacia el fondo de verdad del historial. OJO: una página
 *     web no tiene forma de forzar el cierre de la ventana/app desde
 *     JavaScript si no fue ella quien la abrió (por seguridad del
 *     navegador) — así que esto hace lo más parecido posible, pero en
 *     algunos casos puede hacer falta un toque de atrás más (ya sin
 *     ningún aviso de por medio) para que efectivamente se cierre.
 *
 * Es deliberadamente GLOBAL (vale para toda la app, no distingue en qué
 * pantalla estás ni si hay un tema sonando — Edgar pidió, directamente,
 * que atrás nunca cierre de golpe).
 */

function reponerResguardo() {
  // Sin segundo argumento de url: reusa la url actual tal cual está, así
  // que no se nota ningún cambio de pantalla.
  window.history.pushState({ __avisoSalirResguardo: true }, "");
}

export default function AvisoSalirConAtras() {
  const [confirmando, setConfirmando] = useState(false);
  const saliendoConfirmadoRef = useRef(false);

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
    saliendoConfirmadoRef.current = true;
    // Intento directo (funciona en algunos navegadores/shells cuando la
    // ventana se abrió como PWA instalada) — si no hace nada, no pasa
    // nada malo, seguimos con el camino de abajo.
    window.close();
    window.history.back();
  }

  if (!confirmando) return null;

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
