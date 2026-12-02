import { describe, expect, it } from "vitest";
import { missingRelation, turnedOff } from "./rpcError";

describe("turnedOff", () => {
  it("matches only a missing function of that name", () => {
    expect(turnedOff({
      code: "PGRST202",
      message: "Could not find the function public.set_stock_flag(p_site, p_sku, p_status, p_key) in the schema cache",
    }, "set_stock_flag")).toBe(true);
    expect(turnedOff({
      message: "function public.set_stock_flag(uuid, uuid, text, uuid) does not exist",
    }, "set_stock_flag")).toBe(true);
    expect(turnedOff({
      code: "PGRST202",
      message: "Could not find the function public.record_stock(p_sku) in the schema cache",
    }, "set_stock_flag")).toBe(false);
  });

  it("leaves real database messages alone", () => {
    expect(turnedOff({ message: "Not allowed." }, "set_stock_flag")).toBe(false);
    expect(turnedOff({ message: "Practice cannot change live stock." }, "set_stock_flag")).toBe(false);
    expect(turnedOff({ message: "Switch Practice mode so it matches this site." }, "set_stock_flag")).toBe(false);
    expect(turnedOff({ message: "permission denied for function set_stock_flag" }, "set_stock_flag")).toBe(false);
    expect(turnedOff({
      code: "PGRST205",
      message: "Could not find the table 'public.stock_flags' in the schema cache",
    }, "stock_flags")).toBe(false);
  });
});

describe("missingRelation", () => {
  it("matches a missing table and not a missing function", () => {
    expect(missingRelation({
      code: "PGRST205",
      message: "Could not find the table 'public.stock_flags' in the schema cache",
    }, "stock_flags")).toBe(true);
    expect(missingRelation({
      message: "relation \"stock_flags\" does not exist",
    }, "stock_flags")).toBe(true);
    expect(missingRelation({
      code: "PGRST202",
      message: "Could not find the function public.set_stock_flag(p_site) in the schema cache",
    }, "set_stock_flag")).toBe(false);
  });
});
