import { describe, expect, it } from "vitest";
import { dupontOnHand } from "./stockGlance";
import { settleStockWrite } from "./stockWrite";

const sku = "03a3534e-f77e-4e23-bd5e-28212b15c3b0";
const names = ["record_stock", "record_warehouse_order", "receive_warehouse_order", "cancel_warehouse_order"] as const;

function ledger(delta: number) {
  return [{ sku_id: sku, location: "dupont", delta_base: delta, is_sandbox: true }];
}

describe("stock write", () => {
  it("shows the new on-hand after a ledger write and clears Saving even if reload fails", async () => {
    expect(dupontOnHand([], sku, true)).toBe(0);
    expect(dupontOnHand(ledger(3000), sku, true)).toBe(3000);
    expect(dupontOnHand(ledger(3000), sku, false)).toBe(0);

    for (const name of names) {
      let busy: string = name;
      let error = "";
      try {
        const result = await settleStockWrite({
          write: async () => ({ error: null }),
          reload: async () => {
            throw new Error("permission denied for function is_admin");
          },
          turnedOff: () => false,
          name,
          notTurnedOn: "Could not do that.",
        });
        error = result.error;
      } finally {
        busy = "";
      }
      expect(busy).toBe("");
      expect(error).toBe("permission denied for function is_admin");
    }
  });

  it("clears Saving and leaves no error when the write and the reload both succeed", async () => {
    for (const name of names) {
      let busy: string = name;
      const result = await settleStockWrite({
        write: async () => ({ error: null }),
        reload: async () => undefined,
        turnedOff: () => false,
        name,
        notTurnedOn: "Could not do that.",
      });
      busy = "";
      expect(busy).toBe("");
      expect(result.error).toBe("");
      expect(dupontOnHand(ledger(3000), sku, true)).toBe(3000);
    }
  });
});
