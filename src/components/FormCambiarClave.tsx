import { useState, type FormEvent } from "react";
import { useAuth } from "../lib/auth";

const claseInput =
  "px-3.5 py-3 rounded-[10px] border-[1.5px] border-border text-[15px] font-sans bg-[color:var(--color-cream-soft)] focus:outline-2 focus:outline-accent focus:outline-offset-1";

/**
 * Dos campos (nueva + repetir) y un botón. Lo usan /nueva-clave (después
 * del mail de recuperación) y Mi cuenta. La contraseña la escribe la
 * persona: no se guarda ni se muestra en ningún lado de la app.
 */
export default function FormCambiarClave({
  textoBoton = "Guardar contraseña nueva",
  alTerminar,
}: {
  textoBoton?: string;
  alTerminar?: () => void;
}) {
  const { cambiarClave } = useAuth();
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setListo(false);
    if (nueva.length < 6) {
      setError("La contraseña debe tener al menos 6 caracteres.");
      return;
    }
    if (nueva !== repetida) {
      setError("Las dos contraseñas no coinciden.");
      return;
    }
    setEnviando(true);
    try {
      const { error } = await cambiarClave(nueva);
      if (error) {
        setError(error);
      } else {
        setNueva("");
        setRepetida("");
        setListo(true);
        alTerminar?.();
      }
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="clave-nueva" className="text-[13px] font-semibold text-body">
          Contraseña nueva
        </label>
        <input
          id="clave-nueva"
          type="password"
          required
          minLength={6}
          autoComplete="new-password"
          value={nueva}
          onChange={(e) => setNueva(e.target.value)}
          className={claseInput}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="clave-repetida" className="text-[13px] font-semibold text-body">
          Repetila
        </label>
        <input
          id="clave-repetida"
          type="password"
          required
          minLength={6}
          autoComplete="new-password"
          value={repetida}
          onChange={(e) => setRepetida(e.target.value)}
          className={claseInput}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-accent font-medium m-0">
          {error}
        </p>
      )}
      {listo && <p className="text-sm text-ink font-medium m-0">Listo, la contraseña quedó cambiada.</p>}
      <button
        type="submit"
        disabled={enviando}
        className="py-[13px] rounded-[10px] appearance-none border-none bg-accent text-white text-[15px] font-bold font-sans cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {enviando ? "Un momento…" : textoBoton}
      </button>
    </form>
  );
}
