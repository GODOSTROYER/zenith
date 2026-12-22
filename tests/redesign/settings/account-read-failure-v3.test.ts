import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/client/api";
import { classifyAccountReadFailure } from "@/lib/view/account-read-failure";

describe("workspace account read recovery vocabulary", () => {
  it("uses only the actual numeric read status for sign-in and access remedies", () => {
    expect(classifyAccountReadFailure(new ApiError("Request failed",401,"Untrusted fix"))).toBe("sign-in");
    expect(classifyAccountReadFailure(new ApiError("Sign in",403,"Untrusted URL"))).toBe("forbidden");
    expect(classifyAccountReadFailure({status:403})).toBe("forbidden");
  });
  it("treats a missing or out-of-scope project identically, without exposing its existence", () => {
    for (const cause of ["No such project", "A different workspace owns this project"]) {
      expect(classifyAccountReadFailure(new ApiError(cause,404,"Untrusted fix"))).toBe("forbidden");
    }
  });
  it("does not infer identity, access, or an AWS outage from words or unrelated status codes", () => {
    const unknowns=[undefined,null,"401",new Error("403 Forbidden: try a different account"),
      {status:"401",fix:"Sign in"}, {code:"permission_denied",reason:"Sign in"},
      {status:0},{status:400},{status:429},{status:504}];
    for(const error of unknowns) expect(classifyAccountReadFailure(error)).toBe("transient");
  });
  it("never reads or returns unsanitized message, diagnostic, reference or fix fields", () => {
    const untouched=()=>{throw new Error("Opaque provider diagnostics must not be touched");};
    const error=Object.defineProperties({status:503},{message:{get:untouched},fix:{get:untouched},requestId:{get:untouched}});
    expect(classifyAccountReadFailure(error)).toBe("transient");
  });
});
