import { useEffect, useState } from "react";

/**
 * Aviso "PLAYLIST tiene app para Android", para quien abre la web desde
 * Chrome en un celu Android. No sale en la compu, en iPhone ni dentro de
 * la app instalada (la app agrega "PLAYLISTApp" a su user agent). "Ahora
 * no" lo esconde 7 días; "No mostrar más" para siempre en ese equipo.
 *
 * Si la app ya está instalada (Chrome lo sabe por getInstalledRelatedApps,
 * con la app desde la versión 5), en vez de ofrecer bajarla muestra "Ya
 * tenés la app": en la web agregada a inicio explica cómo quitarla; en el
 * navegador solo ofrece abrir la app.
 *
 * El APK de la última versión está siempre en /app/playlist.apk (carpeta
 * public/app/ de este repo, junto con version.json, que la app lee para
 * avisar que hay versión nueva). Una versión nueva reemplaza esos dos
 * archivos y este enlace no cambia.
 */
export const ENLACE_APP_ANDROID = "/app/playlist.apk";

const CLAVE = "playlist-aviso-app-android";
const CLAVE_YA_WEB = "playlist-aviso-ya-tenes-app-web";
const CLAVE_YA_NAV = "playlist-aviso-ya-tenes-app-navegador";
const PAQUETE = "com.edgarzabala.playlist";
const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;
const UN_DIA_MS = 24 * 60 * 60 * 1000;
/** Abre la app instalada en el catálogo. */
const ABRIR_APP = `intent://clubpack-web.edgarzabalacba645.workers.dev/catalogo#Intent;scheme=https;package=${PAQUETE};end`;

type Modo = "bajar" | "yaTenesWebInstalada" | "yaTenesNavegador";

/** La app avisa a Chrome que está vinculada a esta web (desde la versión 5). */
async function appInstalada(): Promise<boolean> {
  const nav = navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<Array<{ id?: string; platform?: string }>>;
  };
  if (typeof nav.getInstalledRelatedApps !== "function") return false;
  try {
    const apps = await nav.getInstalledRelatedApps();
    return apps.some((a) => a.id === PAQUETE);
  } catch {
    return false;
  }
}

function esWebInstalada(): boolean {
  try {
    return window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

function esAndroidFueraDeLaApp(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android/i.test(ua) && !/PLAYLISTApp/i.test(ua);
}

function permitido(clave: string): boolean {
  try {
    const guardado = localStorage.getItem(clave);
    if (guardado === "nunca") return false;
    const hasta = Number(guardado);
    if (hasta && Date.now() < hasta) return false;
  } catch {
    /* sin localStorage: se muestra igual */
  }
  return true;
}

function guardar(clave: string, valor: string) {
  try {
    localStorage.setItem(clave, valor);
  } catch {
    /* sin localStorage: no pasa nada */
  }
}

export default function AvisoAppAndroid() {
  const [modo, setModo] = useState<Modo | null>(null);

  useEffect(() => {
    if (!esAndroidFueraDeLaApp()) return;
    let cancelado = false;
    const t = setTimeout(async () => {
      const tieneApp = await appInstalada();
      if (cancelado) return;
      if (tieneApp) {
        const web = esWebInstalada();
        if (permitido(web ? CLAVE_YA_WEB : CLAVE_YA_NAV)) setModo(web ? "yaTenesWebInstalada" : "yaTenesNavegador");
      } else if (permitido(CLAVE)) {
        setModo("bajar");
      }
    }, 2500);
    return () => {
      cancelado = true;
      clearTimeout(t);
    };
  }, []);

  if (!modo) return null;

  const clave = modo === "bajar" ? CLAVE : modo === "yaTenesWebInstalada" ? CLAVE_YA_WEB : CLAVE_YA_NAV;
  const ahoraNo = () => {
    guardar(clave, String(Date.now() + (modo === "bajar" ? SIETE_DIAS_MS : UN_DIA_MS)));
    setModo(null);
  };
  const noMostrarMas = () => {
    guardar(clave, "nunca");
    setModo(null);
  };

  const botonesCerrar = (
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
  );

  const botonAbrir = (
    <a
      href={ABRIR_APP}
      className="text-sm font-semibold bg-accent text-white px-6 py-3 rounded-full no-underline w-full text-center"
    >
      Abrir la app
    </a>
  );

  return (
    <div className="fixed inset-0 bg-overlay flex items-end sm:items-center justify-center z-50 px-4 pb-4">
      <div className="bg-card rounded-2xl p-6 max-w-sm w-full flex flex-col gap-4 max-h-[90dvh] overflow-y-auto">
        {modo === "bajar" && (
          <>
            <div className="flex flex-col items-center text-center gap-2">
              <span className="text-3xl" aria-hidden="true">
                📱
              </span>
              <h2 className="font-display font-bold text-lg m-0">PLAYLIST ya tiene app para Android</h2>
              <p className="text-sm text-body leading-relaxed m-0">
                Es la misma PLAYLIST, con tu misma cuenta. La música sigue sonando con el celu bloqueado, con los
                controles de PLAYLIST en la pantalla bloqueada.
              </p>
            </div>
            <a
              href={ENLACE_APP_ANDROID}
              download="PLAYLIST.apk"
              className="text-sm font-semibold bg-accent text-white px-6 py-3 rounded-full no-underline w-full text-center"
            >
              Bajar la app
            </a>
            <div className="flex flex-col gap-2">
              <p className="text-sm font-semibold m-0">Cómo instalarla</p>
              <ol className="text-sm text-body leading-relaxed m-0 pl-5 flex flex-col gap-1">
                <li>Tocá Bajar la app y esperá a que termine la descarga.</li>
                <li>
                  Abrí el archivo que bajaste. Si el celu lo pide, permití instalar apps de esa fuente: la app no viene
                  de la Play Store.
                </li>
                <li>Abrí PLAYLIST y entrá con tu mail y tu contraseña (una sola vez).</li>
                <li>Cuando aparezca el aviso de batería, tocá Permitir, así la música no se corta.</li>
                <li>
                  Si ya tenías PLAYLIST agregada desde Chrome en la pantalla de inicio, abrí ese acceso viejo una vez:
                  te va a decir cómo quitarlo, para que no se te mezclen.
                </li>
              </ol>
            </div>
            {botonesCerrar}
          </>
        )}

        {modo === "yaTenesWebInstalada" && (
          <>
            <div className="flex flex-col items-center text-center gap-2">
              <span className="text-3xl" aria-hidden="true">
                ✅
              </span>
              <h2 className="font-display font-bold text-lg m-0">Ya tenés la app de PLAYLIST</h2>
              <p className="text-sm text-body leading-relaxed m-0">
                Esto que abriste es la versión web que agregaste desde Chrome. Ya no la necesitás: la app hace lo mismo y
                suena mejor con el celu bloqueado.
              </p>
            </div>
            {botonAbrir}
            <div className="flex flex-col gap-2">
              <p className="text-sm font-semibold m-0">Cómo quitar esta versión web</p>
              <ol className="text-sm text-body leading-relaxed m-0 pl-5 flex flex-col gap-1">
                <li>Salí a la pantalla de inicio.</li>
                <li>Mantené apretado el ícono de PLAYLIST que tocaste recién para abrir esto.</li>
                <li>Tocá Desinstalar (o Quitar).</li>
              </ol>
              <p className="text-xs text-muted leading-relaxed m-0">
                Si tenés dos íconos iguales y no sabés cuál es, abrí uno: si te sale este mensaje, ese es el que hay que
                quitar. La app nunca muestra este mensaje.
              </p>
            </div>
            {botonesCerrar}
          </>
        )}

        {modo === "yaTenesNavegador" && (
          <>
            <div className="flex flex-col items-center text-center gap-2">
              <span className="text-3xl" aria-hidden="true">
                ✅
              </span>
              <h2 className="font-display font-bold text-lg m-0">Ya tenés la app de PLAYLIST</h2>
              <p className="text-sm text-body leading-relaxed m-0">
                Estás en el navegador. En la app suena mejor con el celu bloqueado.
              </p>
            </div>
            {botonAbrir}
            {botonesCerrar}
          </>
        )}
      </div>
    </div>
  );
}
