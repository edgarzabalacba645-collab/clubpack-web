import { useEffect, useState } from "react";

/**
 * Aviso "PLAYLIST tiene app para Android", para quien abre la web desde
 * Chrome en un celu Android. No sale en la compu, en iPhone ni dentro de
 * la app instalada (la app agrega "PLAYLISTApp" a su user agent). "Ahora
 * no" lo esconde 7 días; "No mostrar más" para siempre en ese equipo.
 *
 * El APK está en el Drive de Edgar, compartido con quien tenga el link.
 * Cuando haya una versión nueva de la app, cambiar acá el enlace.
 */
export const ENLACE_APP_ANDROID = "https://drive.google.com/file/d/10oUYahcy4g_RlaN09yg76u_5KfDXkfpe/view?usp=drivesdk";

const CLAVE = "playlist-aviso-app-android";
const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;

function corresponde(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (!/Android/i.test(ua) || /PLAYLISTApp/i.test(ua)) return false;
  try {
    const guardado = localStorage.getItem(CLAVE);
    if (guardado === "nunca") return false;
    const hasta = Number(guardado);
    if (hasta && Date.now() < hasta) return false;
  } catch {
    /* sin localStorage: se muestra igual */
  }
  return true;
}

function guardar(valor: string) {
  try {
    localStorage.setItem(CLAVE, valor);
  } catch {
    /* sin localStorage: no pasa nada */
  }
}

export default function AvisoAppAndroid() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!corresponde()) return;
    const t = setTimeout(() => setVisible(true), 2500);
    return () => clearTimeout(t);
  }, []);

  if (!visible) return null;

  const ahoraNo = () => {
    guardar(String(Date.now() + SIETE_DIAS_MS));
    setVisible(false);
  };
  const noMostrarMas = () => {
    guardar("nunca");
    setVisible(false);
  };

  return (
    <div className="fixed inset-0 bg-overlay flex items-end sm:items-center justify-center z-50 px-4 pb-4">
      <div className="bg-card rounded-2xl p-6 max-w-sm w-full flex flex-col gap-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex flex-col items-center text-center gap-2">
          <span className="text-3xl" aria-hidden="true">
            📱
          </span>
          <h2 className="font-display font-bold text-lg m-0">PLAYLIST ya tiene app para Android</h2>
          <p className="text-sm text-body leading-relaxed m-0">
            Es la misma PLAYLIST, con tu misma cuenta. La música sigue sonando con el celu bloqueado, con los controles
            de PLAYLIST en la pantalla bloqueada.
          </p>
        </div>

        <a
          href={ENLACE_APP_ANDROID}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-semibold bg-accent text-white px-6 py-3 rounded-full no-underline w-full text-center"
        >
          Bajar la app
        </a>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold m-0">Cómo instalarla</p>
          <ol className="text-sm text-body leading-relaxed m-0 pl-5 flex flex-col gap-1">
            <li>Tocá Bajar la app y, en Drive, tocá Descargar.</li>
            <li>
              Abrí el archivo que bajaste. Si el celu lo pide, permití instalar apps de esa fuente: la app no viene de
              la Play Store.
            </li>
            <li>Abrí PLAYLIST y entrá con tu mail y tu contraseña (una sola vez).</li>
            <li>Cuando aparezca el aviso de batería, tocá Permitir, así la música no se corta.</li>
          </ol>
        </div>

        <div className="flex justify-between gap-3">
          <button
            type="button"
            onClick={ahoraNo}
            className="text-sm font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
          >
            Ahora no
          </button>
          <button
            type="button"
            onClick={noMostrarMas}
            className="text-sm font-semibold text-muted hover:text-ink appearance-none bg-transparent border-none cursor-pointer"
          >
            No mostrar más
          </button>
        </div>
      </div>
    </div>
  );
}
