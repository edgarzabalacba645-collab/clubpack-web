import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import FormCambiarClave from "../components/FormCambiarClave";

/**
 * Adonde lleva el mail de "Olvidé mi contraseña". El enlace ya inició
 * sesión (es de un solo uso); acá la persona elige la contraseña nueva.
 * Si llega sin sesión, el enlace venció o ya se usó.
 */
export default function NuevaClavePage() {
  const { session, cargando } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen w-full bg-cream text-ink font-sans flex items-center justify-center px-6 py-12">
      <div className="bg-card rounded-[20px] p-9 w-full max-w-[440px] flex flex-col gap-5 border border-border-soft">
        <div className="font-display font-extrabold text-[22px] tracking-[-0.5px]">PLAYLIST</div>
        {cargando ? (
          <p className="text-sm text-muted m-0">Un momento…</p>
        ) : session ? (
          <>
            <div className="flex flex-col gap-1">
              <h1 className="font-display font-bold text-xl m-0">Elegí tu contraseña nueva</h1>
              <p className="text-sm text-muted m-0">Para {session.user.email}</p>
            </div>
            <FormCambiarClave textoBoton="Guardar y entrar" alTerminar={() => navigate("/catalogo", { replace: true })} />
          </>
        ) : (
          <>
            <h1 className="font-display font-bold text-xl m-0">El enlace venció o ya se usó</h1>
            <p className="text-sm text-muted m-0">
              Cada enlace sirve una sola vez y por un rato. Pedí uno nuevo con "¿Olvidaste tu contraseña?".
            </p>
            <Link to="/" className="text-sm font-semibold underline text-ink self-start">
              Volver al inicio
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
