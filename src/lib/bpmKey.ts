import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/**
 * BPM y tonalidad (Camelot) del tema que suena, para el reproductor
 * (pedido de Edgar, 19/12/2026). Casi todas las listas ya pasan esos
 * datos en el track; si el que suena no los trae (por ejemplo, desde
 * Sin conexión), se piden una vez a la base y quedan en memoria. Sin
 * conexión y sin datos, simplemente no se muestran.
 */
const cache = new Map<string, { bpm: number | null; key: string | null }>();

export function useBpmKey(
  track: { id: string; bpm?: number | null; key_armonica?: string | null } | null,
): { bpm: number | null; key: string | null } {
  const traeDatos = !!track && track.bpm !== undefined && track.key_armonica !== undefined;
  const [pedido, setPedido] = useState<{ id: string; bpm: number | null; key: string | null } | null>(null);

  useEffect(() => {
    if (!track || traeDatos) return;
    const id = track.id;
    if (cache.has(id)) return;
    let cancelado = false;
    void (async () => {
      try {
        const { data } = await supabase.from("tracks").select("bpm, key_armonica").eq("id", id).maybeSingle();
        if (!data) return;
        const valor = { bpm: (data.bpm as number | null) ?? null, key: (data.key_armonica as string | null) ?? null };
        cache.set(id, valor);
        if (!cancelado) setPedido({ id, ...valor });
      } catch {
        // sin conexión: no se muestra
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [track, traeDatos]);

  if (!track) return { bpm: null, key: null };
  if (traeDatos) return { bpm: track.bpm ?? null, key: track.key_armonica ?? null };
  const guardado = cache.get(track.id);
  if (guardado) return guardado;
  if (pedido?.id === track.id) return { bpm: pedido.bpm, key: pedido.key };
  return { bpm: null, key: null };
}
