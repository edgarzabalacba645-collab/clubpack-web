/**
 * Listas privadas (pedido de Edgar, 25/12/2026; sql/035 y 036 en
 * clubpack-api). Una lista con es_publica = false no aparece para los
 * demás; la ven quien la creó, el Admin y quien la abrió con el enlace
 * de Compartir (como en Spotify). Lo hace cumplir la base (RLS): esto de acá es solo
 * la pantalla.
 *
 * Con qué valor arranca la casilla al crear una lista nueva. Cambiar
 * acá si Edgar elige otro valor por defecto.
 */
export const LISTA_NUEVA_PRIVADA = false;

export function IconoCandado({ abierto = false, className = "" }: { abierto?: boolean; className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      {abierto ? <path d="M8 11V7a4 4 0 0 1 7.5-2" /> : <path d="M8 11V7a4 4 0 0 1 8 0v4" />}
    </svg>
  );
}

/** Casilla "Privada" para los formularios que crean una lista nueva. */
export function CasillaPrivada({
  privada,
  onChange,
  id = "lista-privada",
}: {
  privada: boolean;
  onChange: (v: boolean) => void;
  id?: string;
}) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm cursor-pointer select-none">
      <input
        id={id}
        type="checkbox"
        checked={privada}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-4 h-4 accent-current cursor-pointer"
      />
      <span className="flex flex-col">
        <span className="font-semibold flex items-center gap-1">
          <IconoCandado className="w-3.5 h-3.5" /> Lista privada
        </span>
        <span className="text-xs text-muted">
          {privada ? "Solo vos y quien tenga el enlace." : "La ven todos los usuarios de PLAYLIST."}
        </span>
      </span>
    </label>
  );
}
