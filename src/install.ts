import { useSyncExternalStore } from "react";

/** Chrome/Edge/Android fire this when the app can be installed; we hold on to it for our own prompt. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as BeforeInstallPromptEvent; emit(); });
addEventListener("appinstalled", () => { deferred = null; installed = true; emit(); });

export const isStandalone = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** iPhone/iPad Safari can't prompt; users add it from the Share menu. */
export const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export type InstallMode = "prompt" | "ios" | null;

function mode(): InstallMode {
  if (installed || isStandalone()) return null;
  if (deferred) return "prompt";
  if (isIos()) return "ios";
  return null;
}

export function useInstallMode(): InstallMode {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, mode);
}

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  emit();
  await e.prompt();
  return (await e.userChoice).outcome === "accepted";
}

const SNOOZE_KEY = "cambio-install-snoozed";
const SNOOZE_DAYS = 7;

export function installSnoozed(): boolean {
  try { return Date.now() < Number(localStorage.getItem(SNOOZE_KEY) ?? 0); } catch { return false; }
}
export function snoozeInstall() {
  try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_DAYS * 86400_000)); } catch { /* ignore */ }
}

/** Share the app's link via the phone's share sheet, or copy it. Returns what happened. */
export async function shareApp(): Promise<"shared" | "copied" | "cancelled" | "failed"> {
  const url = location.origin + "/";
  const text = "Keeping score for Cambio? Track rounds, who owes whom, and settle up:";
  if (navigator.share) {
    try { await navigator.share({ title: "Cambio Scoreboard", text, url }); return "shared"; }
    catch (e) { if ((e as Error).name === "AbortError") return "cancelled"; }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); return "copied"; } catch { return "failed"; }
}
