import { describe, expect, it } from "vitest";
import { isChunkLoadError } from "./chunkReload";

describe("chunk reload", () => {
  it("recognises a missing split chunk and ignores other errors", () => {
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module: /assets/Stock-abc.js"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Not allowed."))).toBe(false);
  });
});
