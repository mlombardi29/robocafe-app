function mentions(message: string, name: string): boolean {
  return message.toLowerCase().includes(name.toLowerCase());
}

function functionMissing(message: string, name: string): boolean {
  if (!mentions(message, name)) return false;
  if (/could not find the function/i.test(message)) return true;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(String.raw`function\s+[^\n]*${escaped}[^\n]*does not exist`, "i").test(message);
}

/**
 * True only when Postgres or PostgREST says this function is not installed.
 * A real refusal, a permission error, or a missing table is not this.
 */
export function turnedOff(error: { code?: string; message?: string } | null, name: string): boolean {
  if (!error || !name.trim()) return false;
  const message = error.message ?? "";
  if (!mentions(message, name)) return false;
  if (error.code === "PGRST202") return true;
  return functionMissing(message, name);
}

/** Table, view, or column is not in the schema yet. A missing function is not this. */
export function missingRelation(error: { code?: string; message?: string } | null, name: string): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (error.code === "PGRST202" || /could not find the function/i.test(message)) return false;
  if (/function\s+[^\n]+does not exist/i.test(message)) return false;
  const generic = error.code === "PGRST205"
    || error.code === "42P01"
    || error.code === "42703"
    || /schema cache|does not exist/i.test(message);
  if (!generic) return false;
  if (!name || name === "schema cache" || name === "does not exist") return true;
  return mentions(message, name);
}

export const NOT_TURNED_ON = "Could not do that.";

export const STOCK_FLAGS_NOT_ON = "Stock flags are not turned on yet.";
