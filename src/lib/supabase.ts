import { createClient } from "@supabase/supabase-js";
import { detectarEnlaceDeRecuperacion } from "./recuperacion";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;

// Clave pública de Supabase. Supabase retira las claves "legacy" (anon /
// service_role, en formato JWT) a principios de 2027 y las reemplaza por
// la "publishable key" (sb_publishable_...), que cumple el mismo papel que
// la anon key. Se usa la nueva si está (variable de entorno o la constante
// de abajo — no es secreta, igual viaja al navegador) y la anon key vieja
// solo como respaldo mientras siga existiendo.
const SUPABASE_PUBLISHABLE_KEY_POR_DEFECTO = "sb_publishable_rOmf9d8RGfABs76-BhyZUQ_Ev7njWW4";
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  SUPABASE_PUBLISHABLE_KEY_POR_DEFECTO ||
  import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Faltan VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY. Revisá el archivo .env (ver .env.example).",
  );
}

// Nota sobre el tipado: @supabase/supabase-js@2.119 (con su postgrest-js
// nuevo) solo infiere bien los tipos de un Database generado por la CLI
// de Supabase (`supabase gen types typescript`) — un Database escrito a
// mano (el nuestro, en ./types.ts) choca con su inferencia de .insert()/
// .update() y todo termina tipado `never`. Por eso el cliente va sin
// genérico acá: las formas de cada tabla (Track, Perfil, Genero, ...) de
// ./types.ts se siguen usando a mano — como tipo del dato que se manda a
// `.insert()/.update()` y casteando lo que devuelve `.select()` — así
// seguimos teniendo esos tipos como referencia sin pelear con la
// inferencia automática. El día que corran `supabase gen types
// typescript` contra el proyecto real, ese archivo generado sí se puede
// pasar a `createClient<Database>` sin este problema.
// Antes de crear el cliente: él lee el enlace del mail y limpia la URL.
detectarEnlaceDeRecuperacion();

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
});

/** Base URL del backend propio (FastAPI) — transcodificación, BPM, fingerprint, ZIP. */
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

/**
 * Pide TODAS las filas que matchean un filtro, sin toparse con el tope de
 * filas por respuesta que tiene todo proyecto de Supabase (Project
 * Settings > API > Max Rows — 1000 por default). Si una sola consulta se
 * pasa de ese tope, PostgREST NO tira error: devuelve en silencio solo las
 * primeras `tamanoPagina`, como si el catálogo tuviera justo esa cantidad
 * — eso fue justo lo que le pasó al Catálogo y a "Catálogo completo" del
 * panel de admin cuando el grupo creció: el botón "Seleccionar todos los
 * resultados" se quedó pegado en 1000 para siempre, sin ningún aviso, por
 * más que el código ya pidiera `.limit(5000)` — ese límite de PostgREST se
 * aplica ANTES, así que ninguna cantidad de `.limit()` del lado del
 * cliente lo evita.
 *
 * La solución es la misma que ya usa `cargarConteoGeneros` en
 * CatalogoPage: paginar de a `tamanoPagina` con `.range()` hasta que una
 * página vuelva con menos filas de las pedidas — así se junta TODO sin
 * importar cuántas filas haya ni qué tope tenga configurado el proyecto
 * (ni aunque ese tope cambie en el futuro).
 *
 * `construirPagina(desde, hasta)` arma la consulta COMPLETA de esa página
 * (mismos filtros + orden cada vez, más `.range(desde, hasta)`) — se repite
 * la construcción en cada vuelta en vez de reusar un query builder ya
 * ejecutado. El `.order()` de esa consulta tiene que ser siempre el mismo
 * y por una columna estable (id, fecha_subida, etc.): sin un orden fijo,
 * Postgres no garantiza que dos páginas consecutivas no se salteen o
 * repitan filas.
 */
export async function traerTodasLasFilas<T>(
  // El tipo de `data` queda deliberadamente laxo (no T[] | null): el
  // query builder de supabase-js infiere su propio tipo a partir del
  // string de `.select()` (ver el comentario sobre esto más arriba en
  // este archivo) — nunca calza con los tipos a mano de ./types.ts para
  // selects con tablas embebidas (generos(nombre), perfiles(...), etc. le
  // salen como array aunque sean relaciones de uno solo). El cast a T[]
  // de más abajo es el mismo que ya se hacía en cada llamada antes de
  // este helper (`as unknown as TrackFila[]`), ahora centralizado acá.
  construirPagina: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: unknown }>,
  tamanoPagina = 1000,
): Promise<T[]> {
  const resultado: T[] = [];
  let desde = 0;
  for (;;) {
    const { data, error } = await construirPagina(desde, desde + tamanoPagina - 1);
    if (error) throw error;
    const pagina = (data ?? []) as T[];
    if (pagina.length === 0) break;
    resultado.push(...pagina);
    if (pagina.length < tamanoPagina) break;
    desde += tamanoPagina;
  }
  return resultado;
}
