import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatCtx } from "./api.js";

/**
 * Reads data and reads it again when it may have changed: after one of this
 * Applet's write methods ran (page, agent or rprp: `ctx.sdk.dataChanges`) and
 * after another device's changes arrived (`resourceSync.onChanged`). The last
 * good result stays visible while a new read runs or fails.
 */
export function useLive<T>(ctx: ChatCtx, read: (() => Promise<T>) | null): { data: T | undefined; error: unknown; loading: boolean; reload: () => Promise<void> } {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(undefined);
  const [loading, setLoading] = useState(!!read);
  const turn = useRef(0);
  const readRef = useRef(read);
  readRef.current = read;

  /** Settles once the read has, whatever its outcome. */
  const reload = useCallback(async (): Promise<void> => {
    const fn = readRef.current;
    if (!fn) return;
    const mine = ++turn.current;
    await fn().then(
      (value) => {
        if (mine !== turn.current) return;
        setData(value);
        setError(undefined);
        setLoading(false);
      },
      (err) => {
        if (mine !== turn.current) return;
        setError(err);
        setLoading(false);
      },
    );
  }, []);

  // A new read function (other channel, other thread) starts from nothing.
  useEffect(() => {
    turn.current++;
    setData(undefined);
    setError(undefined);
    setLoading(!!read);
    void reload();
  }, [read, reload]);

  useEffect(() => {
    let stopped = false;
    const stops: Array<() => void> = [];
    const keep = (stop: (() => void) | undefined) => {
      if (typeof stop !== "function") return;
      if (stopped) stop();
      else stops.push(stop);
    };
    void ctx.sdk?.dataChanges?.subscribe(() => void reload()).then(keep, () => {});
    void ctx.sdk?.resourceSync?.onChanged?.(() => void reload())?.then(keep, () => {});
    return () => {
      stopped = true;
      for (const stop of stops) stop();
    };
  }, [ctx, reload]);

  return { data, error, loading, reload };
}
