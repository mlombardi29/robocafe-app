/** Finish a stock write: the button always clears, and a failed reload is shown. */

export type WriteError = { message?: string } | null;

export async function settleStockWrite(input: {
  write: () => PromiseLike<{ error: WriteError }>;
  reload: () => Promise<void>;
  turnedOff: (error: { message?: string } | null, name: string) => boolean;
  name: string;
  notTurnedOn: string;
}): Promise<{ error: string }> {
  try {
    const { error } = await input.write();
    if (error) {
      return { error: input.turnedOff(error, input.name) ? input.notTurnedOn : (error.message ?? "Could not save.") };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save." };
  }
  try {
    await input.reload();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not reload stock." };
  }
  return { error: "" };
}
