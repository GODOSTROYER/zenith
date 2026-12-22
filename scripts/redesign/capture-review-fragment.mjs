/** Offline screenshot of actual synthetic test markup, not an authenticated route.
 * Help: node scripts/redesign/capture-review-fragment.mjs --help */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import postcss from "postcss";
import { reviewModuleCss } from "./review-module-css.mjs";
import tailwind from "@tailwindcss/postcss";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values: options } = parseArgs({ options: {
  html: {type:"string"}, out:{type:"string"}, document:{type:"string"}, disclosure:{type:"string"}, width:{type:"string",default:"1100"},
  height:{type:"string",default:"800"}, "viewport-only":{type:"boolean",default:false}, "frame-width":{type:"string"}, theme:{type:"string",default:"dark"}, browser:{type:"string"}, css:{type:"string",multiple:true}, "module-css":{type:"string",multiple:true}, "coach-layout":{type:"boolean",default:false}, help:{type:"boolean"},
}});
if (options.help) {
  console.log("Capture synthetic Vitest HTML with repository styles. --html /tmp/fixture.html --out /tmp/screen.png [--document /tmp/standalone.html] [--viewport-only] [--disclosure 'Visible summary title'] [--browser /path/to/chromium] [--width 1100 --height 800 --theme dark|light|amoled] [--frame-width 1008 (isolated component only)] [--css /path/to/global.css] [--module-css src/path/component.module.css] [--coach-layout (genuine open workspace-tour fixtures only)]");
  process.exit(0);
}
const {html,out,width,height,theme,browser:executablePath,disclosure}=options;
if (!html || !out || path.extname(out) !== ".png" || !["light","dark","amoled"].includes(theme) ||
  ![width,height].every(n=>/^\d+$/.test(n)&&+n>=320&&+n<=3840)) throw Error("Provide --html, --out ending in .png, a supported theme, and a 320–3840px viewport.");
const frameWidth=options["frame-width"]===undefined ? null : Number(options["frame-width"]);
if(frameWidth!==null && (!Number.isInteger(frameWidth) || frameWidth<256 || frameWidth>3840))throw Error("Invalid synthetic component frame width.");
const offRepo = value => {
  if (!path.isAbsolute(value)) throw Error("Use absolute artifact paths outside the checkout.");
  const rel=path.relative(root,value); if (!rel || (!rel.startsWith(".."+path.sep) && !path.isAbsolute(rel))) throw Error("Review artifacts must stay outside the checkout.");
};
offRepo(html);offRepo(out);offRepo(await fs.realpath(html));await fs.mkdir(path.dirname(out),{recursive:true});offRepo(await fs.realpath(path.dirname(out)));
const publicRoot=await fs.realpath(path.join(root,"public"));
const types={".woff2":"font/woff2",".svg":"image/svg+xml",".png":"image/png",".webp":"image/webp",".jpg":"image/jpeg",".jpeg":"image/jpeg"};
async function inlineAsset(src) {
  let u;try{u=new URL(src,"https://fixture.invalid")}catch{return src}
  if(u.origin!=="https://fixture.invalid")return src;
  if(u.pathname==="/_next/image" && u.searchParams.get("url"))return inlineAsset(u.searchParams.get("url"));
  const p=decodeURIComponent(u.pathname),ext=path.extname(p).toLowerCase(); if(!p.startsWith("/")||!types[ext])return src;
  const candidate=path.resolve(publicRoot,"."+p);
  let real;try{real=await fs.realpath(candidate)}catch{return src}
  if(!real.startsWith(publicRoot+path.sep))return src;
  const b=await fs.readFile(real);return "data:"+types[ext]+";base64,"+b.toString("base64");
}
async function replaceAsync(input,re,fn) {
  const changes=await Promise.all(Array.from(input.matchAll(re)).map(async m=>[m.index,m[0],await fn(m)]));
  for(const [i,was,now] of changes.reverse())input=input.slice(0,i)+now+input.slice(i+was.length);return input;
}
const cssFile=path.join(root,"src/app/globals.css");
const {css}=await postcss([tailwind({base:root})]).process(await fs.readFile(cssFile,"utf8"),{from:cssFile});
const fonts=await replaceAsync(await fs.readFile(path.join(root,"src/app/fonts.css"),"utf8"),/url\((["']?)(\/fonts\/[^"')]+)\1\)/g,async m=>"url("+await inlineAsset(m[2])+")");
let markup=await fs.readFile(html,"utf8");
// The HTML is a mounted synthetic React fragment. Retain Next's rendered asset, not its server-side image optimizer.
markup=await replaceAsync(markup,/<img\b[^>]*>/gi,async m=>{
  const tag=m[0],src=tag.match(/\bsrc="([^"]*)"/i)?.[1]; if(!src)return tag;
  const asset=await inlineAsset(src.replace(/&amp;/g,"&"));return tag.replace(/\s+srcset="[^"]*"/gi,"").replace(/\bsrc="[^"]*"/i,`src="${asset}"`);
});
const extra=(await Promise.all([
  ...(options.css??[]).map(cssPath=>fs.readFile(cssPath,"utf8")),
  ...(options["module-css"]??[]).map(cssPath=>reviewModuleCss(root,cssPath,markup)),
])).join("\n");
const csp="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'";
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
try {
  const page=await browser.newPage({viewport:{width:+width,height:+height},deviceScaleFactor:1,reducedMotion:"reduce",offline:true});
  // An isolated production component may use an explicitly documented neutral
  // comparison frame. This adds no product UI and never changes the component.
  const frame = frameWidth===null ? markup : `<div data-review-frame style="width:min(calc(100% - 48px),${frameWidth}px);margin:0 auto;padding-block:36px">${markup}</div>`;
  await page.setContent(`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fonts}</style><style>${css}</style><style>${extra}</style></head><body>${frame}</body></html>`);
  await page.evaluate(async()=>{await document.fonts.ready; await Promise.all([...document.images].map(i=>{i.loading='eager';return i.decode().catch(()=>{});}));});
  if(disclosure){
    const list=page.locator("details > summary");const matches=await list.evaluateAll((nodes,q)=>nodes.map((n,i)=>({i,text:n.textContent})).filter(x=>x.text?.startsWith(q)).map(x=>x.i),disclosure);
    if(matches.length!==1)throw Error("Expected exactly one native summary for the requested disclosure.");
    const summary=list.nth(matches[0]);if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
    await page.evaluate(()=>window.scrollTo(0,0));
  }
  let coach;
  if(options["coach-layout"]){
    if (!["workspace-tour-optional.html","workspace-tour-viewer.html","workspace-tour-usage.html"].includes(path.basename(html))) throw Error("Only allowlisted, already-open synthetic workspace tour states may be reflowed.");
    const {reflowReviewCoach}=await import("./reflow-review-coach.mjs");
    coach=await reflowReviewCoach(page,root);
  }
  const receipt=await page.evaluate(()=>({
    viewport:[innerWidth,innerHeight], contentHeight:document.documentElement.scrollHeight, horizontalOverflow:document.documentElement.scrollWidth>innerWidth,
    missingImages:[...document.images].filter(i=>i.complete&&!i.naturalWidth).length,
    openDisclosures:[...document.querySelectorAll("details[open] > summary")].map(s=>s.innerText),
    fontsReady:document.fonts.check("14px Manrope"),primaryActionBottom:document.querySelector("#github-draft-scope")?.parentElement?.getBoundingClientRect().bottom ?? null,
  }));
  if(coach)receipt.coach=coach;
  if(receipt.horizontalOverflow || receipt.missingImages || !receipt.fontsReady)throw Error("Fixture failed geometry, assets or fonts check: "+JSON.stringify(receipt));
  if (options.document) {
    offRepo(options.document);
    if (!options.document.endsWith(".html")) throw Error("Standalone fixture must end in .html");
    await fs.mkdir(path.dirname(options.document),{recursive:true});offRepo(await fs.realpath(path.dirname(options.document)));
    await fs.writeFile(options.document,await page.content(),{mode:0o600});
  }
  await page.screenshot({path:out,fullPage:!options["viewport-only"],animations:"disabled"});
  await fs.writeFile(out.replace(/\.png$/,".json"),JSON.stringify({source:"synthetic component fixture",imageExtent:options["viewport-only"]?"first viewport":"full page",theme,...(frameWidth===null ? {} : {isolatedComponentFrame:frameWidth}),...receipt},null,2));console.log(JSON.stringify(receipt));
} finally { await browser.close(); }
