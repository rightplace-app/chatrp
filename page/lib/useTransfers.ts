import { useCallback, useEffect, useRef, useState } from "react";
import type { Api, ChatCtx, Transfer } from "./api.js";

/** How often progress is read while something moves. */
const BUSY_MS = 700;
/** And otherwise: a file may wait for the network or for Sync to start. */
const QUIET_MS = 60_000;

/**
 * Keeps this device's uploads and downloads going while the page is open, and
 * gives their progress by attachment id. A pass runs at the start, when rows
 * changed, after `kick`, and in a loop while a transfer runs.
 */
export function useTransfers(ctx: ChatCtx, api: Api): { transfers: ReadonlyMap<string, Transfer>; kick: () => void } {
  const [transfers, setTransfers] = useState<ReadonlyMap<string, Transfer>>(new Map());
  const kickRef = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let running = false;
    let again = false;
    let timer: number | undefined;
    const pass = async () => {
      window.clearTimeout(timer);
      if (running) {
        again = true;
        return;
      }
      running = true;
      let active: Transfer[] = [];
      try {
        active = (await api.syncFiles()).active;
        if (!stopped) setTransfers((prev) => (active.length === 0 && prev.size === 0 ? prev : new Map(active.map((t) => [t.attachmentId, t]))));
      } catch (error) {
        console.warn("[chat] files could not be synced:", error);
      }
      running = false;
      if (stopped) return;
      const next = again ? 0 : active.length > 0 ? BUSY_MS : QUIET_MS;
      again = false;
      timer = window.setTimeout(() => void pass(), next);
    };
    kickRef.current = () => void pass();
    void pass();
    const stops: Array<() => void> = [];
    // Rows from another device: a deleted message, or a sync that started over.
    void ctx.sdk?.resourceSync?.onChanged?.(() => void pass())?.then(
      (stop) => {
        if (typeof stop !== "function") return;
        if (stopped) stop();
        else stops.push(stop);
      },
      () => {},
    );
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, [ctx, api]);

  const kick = useCallback(() => kickRef.current(), []);
  return { transfers, kick };
}
