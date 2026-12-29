import { describe, expect, it } from "vitest";
import { useTransaction } from "./useTransaction";

describe("useTransaction", () => {
  it("始める前は、トランザクションがない", () => {
    const t = useTransaction();
    expect([t.transactionId.value, t.transactionTabId.value, t.commitUncertain.value, t.rollbackFailed.value]).toEqual([
      null,
      null,
      false,
      false,
    ]);
  });

  it("始めると ID とタブを持ち、印を付けられる。終えると印も消える", () => {
    const t = useTransaction();
    t.startTransaction("tx-1", "tab-1");
    expect([t.transactionId.value, t.transactionTabId.value]).toEqual(["tx-1", "tab-1"]);

    t.markTransaction("commitUncertain");
    t.markTransaction("rollbackFailed");
    expect([t.commitUncertain.value, t.rollbackFailed.value]).toEqual([true, true]);

    t.endTransaction();
    expect([t.transactionId.value, t.commitUncertain.value, t.rollbackFailed.value]).toEqual([null, false, false]);
  });

  it("新しく始めたトランザクションには、前の印を引き継がない", () => {
    const t = useTransaction();
    t.startTransaction("tx-1", "tab-1");
    t.markTransaction("commitUncertain");
    t.startTransaction("tx-2", "tab-2");
    expect([t.transactionId.value, t.commitUncertain.value]).toEqual(["tx-2", false]);
  });

  it("トランザクションがないときに印を付けても、トランザクションは始まらない", () => {
    const t = useTransaction();
    t.markTransaction("commitUncertain");
    expect([t.transactionId.value, t.commitUncertain.value]).toEqual([null, false]);
  });
});
