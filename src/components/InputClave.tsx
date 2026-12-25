import { useState, type InputHTMLAttributes } from "react";

/**
 * Campo de contraseña con el ojito para mostrarla u ocultarla. Muestra lo
 * que la persona está escribiendo en este campo, nada más: las claves
 * guardadas siguen sin poder verse (Supabase las guarda cifradas).
 */
export default function InputClave({
  className = "",
  style,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={visible ? "text" : "password"} className={`${className} w-full`} style={{ ...style, paddingRight: 44 }} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
        title={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
        className="absolute inset-y-0 right-0 w-11 flex items-center justify-center appearance-none bg-transparent border-none cursor-pointer text-muted hover:text-ink"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12 C5 6, 19 6, 22 12 C19 18, 5 18, 2 12 Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="M4 4 L20 20" />}
        </svg>
      </button>
    </div>
  );
}
