import { describe, expect, it } from "vitest";
import {
  externalConnectionRecipe, externalConnectionRecipes, externalRecipePresentation, externalRecipesForFamily,
  type ExternalRecipeId,
} from "@/lib/view/external-connection-recipes";

describe("static external connection recipes (no provider reads or writes)", () => {
  it("has a unique immutable recipe and a bounded public projection for every named presentation profile", () => {
    const ids = externalConnectionRecipes.map(r => r.id);
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.isFrozen(externalConnectionRecipes)).toBe(true);
    for (const recipe of externalConnectionRecipes) {
      const shown = externalRecipePresentation(recipe.id)!;
      expect(Object.keys(shown).sort()).toEqual(["availability","family","id","requirements","scopeNote","source","statusLabel","title"].sort());
      expect(Object.isFrozen(shown)).toBe(true);
      expect(Object.isFrozen(recipe)).toBe(true);
      expect(Object.isFrozen(shown.requirements)).toBe(true);
      expect(shown.requirements.length).toBeGreaterThanOrEqual(2);
      expect(shown.requirements.length).toBeLessThanOrEqual(3);
      expect([...shown.requirements,shown.title,shown.scopeNote].every(s => !!s && s.length < 145)).toBe(true);
      expect(shown.source).toBe(recipe.id === "local-volume" ? "Storage requirement" : "External service");
      expect([shown.scopeNote,...shown.requirements].join(" ")).not.toMatch(/(?:https?:|postgres(?:ql)?:|mongodb(?:\+srv)?:|redis:|mailto:|arn:|AKIA[A-Z0-9]{16}|-----BEGIN)/);
    }
  });
  it("labels only three exact profiles as requiring qualification, without promising reachability or release", () => {
    expect(externalConnectionRecipes.filter(r=>r.availability==="requires-qualification").map(r=>r.id).sort())
      .toEqual(["postgres-direct","postgres-session-pooler","supabase-auth"]);
    for(const r of externalConnectionRecipes) {
      expect(externalRecipePresentation(r.id)!.statusLabel)
        .toBe(r.availability === "requires-qualification" ? "Requires qualification" : "Not supported for release");
    }
  });
  it("keeps transaction pooling separate even though all three recipes have the same PostgreSQL family", () => {
    const rows = externalRecipesForFamily("postgres");
    expect(Object.isFrozen(rows)).toBe(true);
    expect(rows.map(x=>x.id)).toEqual(["postgres-direct","postgres-session-pooler","postgres-transaction-pooler"]);
    for(const id of ["postgres-direct","postgres-session-pooler"] as const) {
      const r=externalRecipePresentation(id)!;
      expect(r.statusLabel).toBe("Requires qualification"); expect(r.requirements.join(" ")).toContain("5432");
      expect(r.requirements.join(" ")).toMatch(/versioned DATABASE_URL or POSTGRES_URL secret/);
      expect(r.requirements.join(" ")).toMatch(/TLS must verify .*hostname .*trusted certificate chain/);
    }
    const tx=externalRecipePresentation("postgres-transaction-pooler")!;
    expect(tx.statusLabel).toBe("Not supported for release");
    expect(tx.requirements.join(" ")).toContain("transaction mode on port 6543");
    expect(tx.scopeNote).toMatch(/Changing the port .* does not change/);
    expect(externalConnectionRecipe("postgres")).toBeUndefined();
  });
  it("limits Supabase to qualified runtime auth, not bundled client variables, arbitrary exports, or privileged secrets", () => {
    const r = externalRecipePresentation("supabase-auth")!, copy=[...r.requirements,r.scopeNote].join(" ");
    for(const fact of ["443","publishable","legacy anon","Never use a service-role key","password sign-in","separately qualified HTTPS gateway","project URL alone is not enough","No bundled browser values","sign-up","admin API","Storage","Realtime"])
      expect(copy).toContain(fact);
    expect(r.statusLabel).toBe("Requires qualification");
  });
  it.each(["redis-valkey","mysql","mongodb-atlas","s3","queue","external-oauth-http","smtp","local-volume"] satisfies ExternalRecipeId[])(
    "%s never implies a supported release even with a similarly named provider or graph resource", id => {
      const r = externalRecipePresentation(id)!;
      expect(r.statusLabel).toBe("Not supported for release");
      expect(r).not.toHaveProperty("url"); expect(r).not.toHaveProperty("connect"); expect(r).not.toHaveProperty("release");
    },
  );
  it("never guesses a recipe from a URL, nested object, an unknown family, or prototype keys", () => {
    const hostile={toString(){throw new Error("must not coerce inputs");}};
    for(const value of [undefined,null,0,false,hostile,[],{}, "","other","CUSTOMPROVIDER","redis://fixture.invalid","toString","constructor","__proto__","POSTGRES-DIRECT","s3 "]) {
      expect(externalConnectionRecipe(value)).toBeUndefined();
      expect(externalRecipePresentation(value)).toBeUndefined();
      expect(externalRecipesForFamily(value)).toEqual([]);
    }
  });
});
