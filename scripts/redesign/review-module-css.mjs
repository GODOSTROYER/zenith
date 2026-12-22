import {createHash} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import postcss from "postcss";
import localByDefault from "next/dist/compiled/postcss-modules-local-by-default/index.js";
import scopeModule from "next/dist/compiled/postcss-modules-scope/index.js";

// Vitest's stable filename/class encoding. Only the build identifier changes:
// locally scoped selectors, media queries and declarations come from the real module.
// Fail if this pinned build convention no longer matches the emitted fixture.
export async function reviewModuleCss(root,modulePath,markup) {
  const checkedRoot = await fs.realpath(root);
  const source = await fs.realpath(path.resolve(checkedRoot,modulePath));
  const relative = path.relative(checkedRoot,source).split(path.sep).join("/");
  if(!relative.startsWith("src/") || !relative.endsWith(".module.css"))throw Error("Review modules must be repository src/*.module.css.");
  const suffix=createHash("sha1").update(relative).digest("hex").slice(0,6);
  const tokens=new Set(Array.from(markup.matchAll(/\bclass="([^"]*)"/g), m=>m[1].split(/\s+/)).flat());
  let matched=false;
  const built=await postcss([localByDefault(),scopeModule({generateScopedName:name=>{
    const key="_"+name+"_"+suffix;
    if(tokens.has(key))matched=true;
    return key;
  }})]).process(await fs.readFile(source,"utf8"),{from:source});
  if(!matched)throw Error("No emitted class matches the supplied CSS module: "+relative);
  built.root.walkRules(rule=>{if(rule.selector===":export")rule.remove();});
  return built.root.toString();
}
