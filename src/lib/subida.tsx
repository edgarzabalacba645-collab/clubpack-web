import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase } from "./supabase";
import {
  ApiError,
  analizarDesdeChat,
  analizarTrack,
  chequearRepetido,
  confirmarSubida,
  type AnalisisTrack,
  type DuplicadoCandidato,
} from "./api";
import { datosDesdeNombreArchivo, mensajeErrorAmigable } from "./format";
import { ordenarGenerosAlfabetico, type Genero } from "./types";
import type { ValorRecorte } from "../components/EditorRecorteSilencio";

export type FaseSubida = "formulario" | "analizando" | "revision" | "confirmando" | "listo";
export type ModoSubida = "individual" | "masivo";

interface SubidaContextValue {
  modo: ModoSubida;
  setModo: (m: ModoSubida) => void;
  fase: FaseSubida;
  generos: Genero[];

  archivo: File | null;
  setArchivo: (f: File | null) => void;
  // Punto de recorte de silencio final elegido en EditorRecorteSilencio
  // para `archivo` — ver SubirTrackPage. null = no recortar nada (lo de
  // siempre). Vive acá (no como estado local de la página) por el mismo
  // motivo que el resto de este contexto: sobrevive a la navegación.
  recorte: ValorRecorte | null;
  setRecorte: (v: ValorRecorte | null) => void;
  titulo: string;
  setTitulo: (v: string) => void;
  artistaOriginal: string;
  setArtistaOriginal: (v: string) => void;
  remixer: string;
  setRemixer: (v: string) => void;
  generoId: string;
  setGeneroId: (v: string) => void;
  keyArmonica: string;
  setKeyArmonica: (v: string) => void;
  bpmManual: string;
  setBpmManual: (v: string) => void;
  tags: string;
  setTags: (v: string) => void;

  analisis: AnalisisTrack | null;
  usarCaratulaOriginal: boolean;
  setUsarCaratulaOriginal: (v: boolean) => void;
  confirmoDuplicado: boolean;
  setConfirmoDuplicado: (v: boolean) => void;
  /** Temas iguales (mismo remixer + artista + tema + versión) encontrados ANTES de mandar el archivo. */
  repetidosPrevios: DuplicadoCandidato[] | null;
  subirIgualRepetido: () => Promise<void>;
  descartarRepetido: () => void;
  error: string | null;
  tituloSubido: string;

  reiniciarTodo: () => void;
  volverAFormulario: () => void;
  recargarGeneros: () => Promise<void>;
  handleAnalizar: () => Promise<void>;
  handleAnalizarDesdeChat: (mensajeId: string, nombreOriginal: string) => Promise<void>;
  handleConfirmar: () => Promise<void>;
}

const SubidaContext = createContext<SubidaContextValue | null>(null);

/**
 * Todo el estado de "Subir Track" en modo individual (archivo elegido,
 * formulario, resultado del análisis, fase en la que está) vive acá.
 *
 * Antes esto era estado local de SubirTrackPage: al navegar a otra
 * pantalla (por ejemplo para escuchar algo en el Catálogo mientras se
 * decide qué tonalidad poner) React desmontaba la página y se perdía
 * todo — el archivo elegido, el análisis ya hecho, todo. Este contexto
 * se monta una sola vez por encima de las rutas (ver App.tsx) para que
 * sobreviva a la navegación; SubirTrackPage ahora solo lo consume y
 * dibuja la pantalla.
 */
export function SubidaProvider({ children }: { children: ReactNode }) {
  const [modo, setModo] = useState<ModoSubida>("individual");
  const [fase, setFase] = useState<FaseSubida>("formulario");
  const [generos, setGeneros] = useState<Genero[]>([]);

  const [archivo, setArchivoBase] = useState<File | null>(null);
  const [recorte, setRecorte] = useState<ValorRecorte | null>(null);
  // Envuelve setArchivo para limpiar el recorte elegido cada vez que
  // cambia el archivo — un corte pensado para un audio no tiene sentido
  // para otro (EditorRecorteSilencio igual recalcula todo solo al
  // recibir un `archivo` distinto, esto es solo para no quedarse con un
  // valor viejo en el medio, mientras se genera la vista previa nueva).
  function setArchivo(f: File | null) {
    setArchivoBase(f);
    setRecorte(null);
  }
  const [titulo, setTitulo] = useState("");
  const [artistaOriginal, setArtistaOriginal] = useState("");
  const [remixer, setRemixer] = useState("");
  const [generoId, setGeneroId] = useState("");
  const [keyArmonica, setKeyArmonica] = useState("");
  const [bpmManual, setBpmManual] = useState("");
  const [tags, setTags] = useState("");

  const [analisis, setAnalisis] = useState<AnalisisTrack | null>(null);
  const [usarCaratulaOriginal, setUsarCaratulaOriginal] = useState(true);
  const [confirmoDuplicado, setConfirmoDuplicado] = useState(false);
  const [repetidosPrevios, setRepetidosPrevios] = useState<DuplicadoCandidato[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tituloSubido, setTituloSubido] = useState("");

  // Extraído a función aparte (y expuesto como recargarGeneros) porque este
  // contexto se monta una sola vez, arriba de todas las rutas (ver App.tsx),
  // así que un useEffect con [] solo trae los géneros UNA vez por sesión.
  // Antes eso significaba que un género recién creado en Admin > Géneros no
  // aparecía en el selector de "Subir Track" hasta recargar toda la página
  // (sí se veía en Catálogo porque esa pantalla se desmonta/remonta y
  // vuelve a pedir los géneros cada vez que se entra). Ahora SubirTrackPage
  // llama a recargarGeneros() cada vez que se monta, así siempre trae la
  // lista al día sin depender de un refresh completo.
  async function cargarGeneros() {
    try {
      const { data, error } = await supabase
        .from("generos")
        .select("*")
        .eq("activo", true)
        .order("orden");
      if (!error && data) setGeneros(ordenarGenerosAlfabetico(data));
    } catch {
      // el selector de género simplemente queda con lo que ya tenía si esto falla
    }
  }

  useEffect(() => {
    cargarGeneros();
  }, []);

  function reiniciarTodo() {
    setArchivo(null);
    setRecorte(null);
    setTitulo("");
    setArtistaOriginal("");
    // Arranca vacío a propósito — ver el mismo motivo en cargaMasiva.tsx:
    // no todos los temas subidos son remixes propios de quien está
    // logueado, y precargar el nombre llevaba a subir temas ajenos con
    // ese nombre como remixer sin querer.
    setRemixer("");
    setGeneroId("");
    setKeyArmonica("");
    setBpmManual("");
    setTags("");
    setAnalisis(null);
    setUsarCaratulaOriginal(true);
    setConfirmoDuplicado(false);
    setRepetidosPrevios(null);
    setError(null);
    setFase("formulario");
  }

  function volverAFormulario() {
    // Vuelve a editar sin perder lo ya tipeado, pero descarta el análisis
    // (el archivo en staging en el backend queda ahí hasta que venza, no pasa nada).
    setAnalisis(null);
    setUsarCaratulaOriginal(true);
    setConfirmoDuplicado(false);
    setFase("formulario");
  }

  async function handleAnalizar() {
    await analizar(false);
  }

  async function subirIgualRepetido() {
    await analizar(true);
  }

  function descartarRepetido() {
    setRepetidosPrevios(null);
  }

  async function analizar(aunqueEsteRepetido: boolean) {
    setError(null);
    setRepetidosPrevios(null);
    if (!archivo) {
      setError("Elegí un archivo de audio primero.");
      return;
    }
    if (!titulo.trim()) {
      setError("Poné un título para el track.");
      return;
    }

    setFase("analizando");
    // Antes de mandar el archivo: si ya está el mismo tema y versión
    // (mismo remixer + artista + tema + versión), se avisa y no se sube
    // nada salvo que el usuario elija subirlo igual. Si el chequeo falla
    // (servidor viejo, sin conexión) se sigue como siempre.
    if (!aunqueEsteRepetido) {
      try {
        const { repetidos } = await chequearRepetido(titulo.trim(), artistaOriginal.trim(), remixer.trim());
        if (repetidos.length > 0) {
          setRepetidosPrevios(repetidos);
          setFase("formulario");
          return;
        }
      } catch {
        // sigue con la subida normal
      }
    }
    try {
      const resultado = await analizarTrack(
        archivo,
        titulo.trim(),
        remixer.trim(),
        recorte?.finSeg ?? null,
        artistaOriginal.trim() || null,
      );
      setAnalisis(resultado);
      if (resultado.bpm_detectado != null) {
        setBpmManual(
          resultado.bpm_detectado % 1 === 0
            ? String(resultado.bpm_detectado)
            : resultado.bpm_detectado.toFixed(1),
        );
      }
      if (resultado.key_detectada) {
        setKeyArmonica(resultado.key_detectada);
      }
      setFase("revision");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
      setFase("formulario");
    }
  }

  async function handleAnalizarDesdeChat(mensajeId: string, nombreOriginal: string) {
    // Puente admin (ver ChatPage): no hay un File local elegido acá, el
    // audio ya está en R2 — se analiza directo desde ahí (ver
    // api.analizarDesdeChat) y se arranca en "revision" con el título
    // sugerido a partir del nombre del archivo, igual que al elegir un
    // archivo a mano.
    setError(null);
    setArchivo(null);
    const datos = datosDesdeNombreArchivo(nombreOriginal);
    setTitulo(datos.titulo);
    setArtistaOriginal(datos.artistaOriginal);
    setRemixer(datos.remixer);
    setGeneroId("");
    setKeyArmonica("");
    setBpmManual("");
    setTags("");
    setUsarCaratulaOriginal(true);
    setConfirmoDuplicado(false);

    setFase("analizando");
    try {
      const resultado = await analizarDesdeChat(mensajeId);
      setAnalisis(resultado);
      if (resultado.bpm_detectado != null) {
        setBpmManual(
          resultado.bpm_detectado % 1 === 0
            ? String(resultado.bpm_detectado)
            : resultado.bpm_detectado.toFixed(1),
        );
      }
      if (resultado.key_detectada) {
        setKeyArmonica(resultado.key_detectada);
      }
      setFase("revision");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
      setFase("formulario");
    }
  }

  async function handleConfirmar() {
    if (!analisis) return;
    setError(null);
    setFase("confirmando");
    try {
      const tagsArr = tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      await confirmarSubida({
        staging_id: analisis.staging_id,
        titulo: titulo.trim(),
        artista_original: artistaOriginal.trim() || null,
        remixer: remixer.trim() || null,
        genero_id: generoId || null,
        bpm: bpmManual ? Number(bpmManual) : null,
        key_armonica: keyArmonica || null,
        tags: tagsArr,
        usar_caratula_original: usarCaratulaOriginal,
      });

      setTituloSubido(titulo.trim());
      setFase("listo");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // El staging venció (ver STAGING_TTL_SEG en el backend) — hay que
        // volver a analizar el archivo. El tiempo real lo manda el backend
        // en e.message, así que no lo repetimos hardcodeado acá.
        setError(`${e.message} Volvé a analizarlo.`);
        setAnalisis(null);
        setFase("formulario");
      } else {
        setError(e instanceof ApiError ? e.message : mensajeErrorAmigable(e));
        setFase("revision");
      }
    }
  }

  return (
    <SubidaContext.Provider
      value={{
        modo,
        setModo,
        fase,
        generos,
        archivo,
        setArchivo,
        recorte,
        setRecorte,
        titulo,
        setTitulo,
        artistaOriginal,
        setArtistaOriginal,
        remixer,
        setRemixer,
        generoId,
        setGeneroId,
        keyArmonica,
        setKeyArmonica,
        bpmManual,
        setBpmManual,
        tags,
        setTags,
        analisis,
        usarCaratulaOriginal,
        setUsarCaratulaOriginal,
        confirmoDuplicado,
        setConfirmoDuplicado,
        repetidosPrevios,
        subirIgualRepetido,
        descartarRepetido,
        error,
        tituloSubido,
        reiniciarTodo,
        volverAFormulario,
        recargarGeneros: cargarGeneros,
        handleAnalizar,
        handleAnalizarDesdeChat,
        handleConfirmar,
      }}
    >
      {children}
    </SubidaContext.Provider>
  );
}

export function useSubida(): SubidaContextValue {
  const ctx = useContext(SubidaContext);
  if (!ctx) throw new Error("useSubida debe usarse dentro de <SubidaProvider>");
  return ctx;
}
