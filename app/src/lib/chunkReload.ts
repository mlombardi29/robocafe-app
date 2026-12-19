const RELOAD_KEY = "kioskops.chunk-reload";

/** A missing hashed chunk after a deploy. The HTML and the file no longer match. */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|dynamically imported module|vite:preloadError/i.test(message);
}

/** Reload once for this path. A second failure on the same path stays on the screen. */
export function reloadForChunkError(): boolean {
  if (typeof window === "undefined" || typeof sessionStorage === "undefined") return false;
  const path = window.location.pathname;
  if (sessionStorage.getItem(RELOAD_KEY) === path) return false;
  sessionStorage.setItem(RELOAD_KEY, path);
  window.location.reload();
  return true;
}

export function clearChunkReloadFlag(): void {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(RELOAD_KEY);
}
