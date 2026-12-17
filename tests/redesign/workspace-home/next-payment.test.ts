import { describe, expect, it } from "vitest";
import { nextPaymentView, type BillingSummary } from "@/lib/view/workspace-home-billing";

const state: BillingSummary = {
  mode:"managed", planName:"Builder", account:{status:"active"}, invoices:[], whatSuspensionMeans:"No new work.",
  currentPeriodEstimate:{period:"2026-12",amountCents:2900,currency:"usd"},
};

describe("test-mode next payment", () => {
  it("uses the earliest outstanding invoice, never a paid or void receipt or the estimate", () => {
    expect(nextPaymentView({...state,invoices:[
      {id:"later",period:"2026-10",status:"open",currency:"usd",subtotalCents:4500,dueAt:"2026-12-18"},
      {id:"paid",period:"2026-08",status:"paid",currency:"usd",subtotalCents:900,dueAt:"2026-12-13"},
      {id:"first",period:"2026-09",status:"open",currency:"usd",subtotalCents:8200,dueAt:"2026-12-15"},
      {id:"void",period:"2026-07",status:"void",currency:"usd",subtotalCents:3000,dueAt:"2026-12-01"},
    ]})).toEqual({kind:"open",period:"2026-09",amountCents:8200,currency:"usd",dueAt:"2026-12-15"});
  });

  it("labels in-period estimates and never invents a due date or payment on unknown/disabled billing", () => {
    expect(nextPaymentView(state)).toEqual({kind:"estimate",period:"2026-12",amountCents:2900,currency:"usd"});
    expect(nextPaymentView({...state,currentPeriodEstimate:undefined})).toMatchObject({kind:"unavailable"});
    expect(nextPaymentView({mode:"disabled"})).toMatchObject({kind:"unavailable"});
    expect(nextPaymentView({mode:"error",message:"Read failed"})).toEqual({kind:"unavailable",message:"Read failed"});
  });
});
