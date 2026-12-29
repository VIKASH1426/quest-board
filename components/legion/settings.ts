"use client";
// Per-browser Legion preferences: active skin, renamed soldiers, sound. localStorage only (no database
// change for Part A); every read and write is wrapped, so blocked storage can't break the room.
import { useCallback, useEffect, useState } from "react";

export interface LegionSettings {
  skin: string; // "default" = the built-in silhouettes
  names: Record<string, string>; // agent → display name
  sound: boolean; // off by default
}

const KEY = "legion.settings.v1";
export const DEFAULT_SETTINGS: LegionSettings = { skin: "default", names: {}, sound: false };

function load(): LegionSettings {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const v = JSON.parse(raw) as Partial<LegionSettings>;
    return {
      skin: typeof v.skin === "string" && /^[a-z0-9-]+$/.test(v.skin) ? v.skin : "default",
      names: v.names && typeof v.names === "object" ? Object.fromEntries(Object.entries(v.names).filter(([, n]) => typeof n === "string").map(([a, n]) => [a, String(n).slice(0, 24)])) : {},
      sound: v.sound === true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useLegionSettings() {
  // Read after mount (not during the first render), so server and browser HTML match.
  const [settings, setSettings] = useState<LegionSettings>(DEFAULT_SETTINGS);
  useEffect(() => { setSettings(load()); }, []);
  const update = useCallback((patch: Partial<LegionSettings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked: keep it for this visit only */ }
      return next;
    });
  }, []);
  return [settings, update] as const;
}
