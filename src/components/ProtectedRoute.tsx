import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { BloqueoBiometrico } from "./BloqueoBiometrico";
import { guardarDestino } from "../lib/destino";
import { enRecuperacion } from "../lib/recuperacion";

function PantallaCargando() {
  return (
    <div className="min-h-screen bg-cream flex items-center justify-center">
      <div className="font-display font-extrabold text-lg tracking-[-0.5px] text-ink">
        PLAYLIST
      </div>
    </div>
  );
}

/**
 * Requiere sesión iniciada. Si no hay, manda a /.
 *
 * Además, si el usuario activó el bloqueo biométrico en este
 * dispositivo (ver BloqueoBiometrico.tsx y Mi Cuenta), no deja pasar
 * al resto de la app sin confirmar huella/rostro primero.
 */
export function RutaProtegida() {
  const { session, cargando } = useAuth();
  const location = useLocation();
  if (cargando) return <PantallaCargando />;
  if (!session) {
    // Un enlace compartido (una lista o un tema): después de entrar o crear la
    // cuenta, que llegue ahí y no al catálogo (ver lib/destino.ts).
    if (/[?&](lista|tema)=/.test(location.search)) guardarDestino(location.pathname + location.search);
    return <Navigate to="/" replace />;
  }
  // Entró con el enlace de "Olvidé mi contraseña": primero la clave nueva.
  if (enRecuperacion()) return <Navigate to="/nueva-clave" replace />;
  return (
    <BloqueoBiometrico>
      <Outlet />
    </BloqueoBiometrico>
  );
}

/** Requiere además rol admin. Asume que ya está dentro de RutaProtegida. */
export function RutaAdmin() {
  const { perfil, cargando } = useAuth();
  if (cargando) return <PantallaCargando />;
  if (perfil && perfil.rol !== "admin") return <Navigate to="/catalogo" replace />;
  return <Outlet />;
}
