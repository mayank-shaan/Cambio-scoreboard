import { useCallback, useEffect, useState } from "react";
import type { Data } from "./model";

const KEY = "cambio-scoreboard-v1";
const empty: Data = { version: 1, players: [], games: [] };

function load(): Data {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...empty, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return empty;
}

export function useData() {
  const [data, setData] = useState<Data>(load);
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* ignore */ }
  }, [data]);
  // Ask the browser not to evict our data.
  useEffect(() => { navigator.storage?.persist?.().catch(() => {}); }, []);
  const update = useCallback((fn: (d: Data) => Data) => setData((d) => fn(d)), []);
  return [data, update] as const;
}
