import path from "node:path";
import fs from "node:fs/promises";
import ts from "typescript";

/** A jsdom-rendered tour contains the real portal and state, but jsdom has no layout.
 * Measure only a known V3 synthetic open tour in offline Chromium, using the
 * same production pure geometry function as React's resize/scroll handler. */
export async function reflowReviewCoach(page,root,{restoreFocus=true}={}) {
  const placementSource=path.join(root,"src/components/ui/coach-placement.ts");
  // Compile only this trusted, fixed, import-free repository layout module for
  // DevTools evaluation. No script is added to the page or saved in artifacts.
  const source=await fs.readFile(placementSource,"utf8");
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  if(/\brequire\(/.test(compiled))throw Error("Review position module must remain standalone.");
  function measureNative(production){
    const cards=document.querySelectorAll("[data-coach-card]");
    if(cards.length!==1)throw Error("Expected exactly one genuine opened guide.");
    const card=cards[0];
    const selector=card.getAttribute("data-coach-target")??"";
    // These are registered synthetic tour-hook names, never general page queries or customer identifiers.
    if(!/^\[data-tour=(?:"[a-z0-9-]+"|'[a-z0-9-]+')\]$/.test(selector))throw Error("Unexpected guide target descriptor.");
    const targets=[...document.querySelectorAll(selector)].filter(e=>e.getClientRects().length>0);
    if(targets.length!==1)throw Error("Fixture has no unique visible registered target.");
    const target=targets[0], clearSelector=card.getAttribute("data-coach-clearance")||"";
    if(clearSelector && clearSelector!=="[data-empty-copy]")throw Error("Unexpected protected-area selector.");
    const area=production.coachClearanceBounds(target,clearSelector||undefined);
    const rect=r=>({left:r.left,top:r.top,width:r.width,height:r.height});
    const preferred=card.getAttribute("data-coach-placement");
    if(!["left","right","top","bottom"].includes(preferred))throw Error("Unknown guide placement.");
    const m={target:rect(target.getBoundingClientRect()),card:{width:card.offsetWidth,height:card.offsetHeight},
      viewport:{width:window.visualViewport?.width??innerWidth,height:window.visualViewport?.height??innerHeight},
      protected:area?.width&&area?.height?rect(area):undefined,scroll:{x:scrollX,y:scrollY},preferred,selector};
    return {measured:m,layout:production.coachElementLayout(m.target,m.card,m.viewport,m.preferred,m.protected,m.scroll)};
  }
  // Neither the fixture's markup nor any text from it is interpolated into executable source.
  const {measured,layout}=await page.evaluate(`(()=>{const exports={};
${compiled}
return (${measureNative.toString()})(exports);})()`);
  if(![layout.left,layout.top,layout.ring?.width,layout.ring?.height].every(Number.isFinite))throw Error("Review coach lacks exact geometry.");
  return page.evaluate(({layout,m,restoreFocus})=>{
    const card=document.querySelector("[data-coach-card]"),ring=document.querySelector("[data-coach-ring]");
    if(!card||!ring)throw Error("Expected the actual portal and passive target landmark.");
    const px=n=>n+"px";
    Object.assign(card.style,{top:px(layout.top),left:px(layout.left)});
    card.setAttribute("data-coach-side",layout.side);
    for(const key of ["top","left","width","height"])ring.style[key]=px(layout.ring[key]);
    // Workspace CSS intentionally omits a pointer. Fail rather than recreate an ambiguous pointer.
    const arrow=card.querySelector("[data-coach-arrow]");
    if(arrow && getComputedStyle(arrow).display!=="none")throw Error("Unexpected visible arrow in the workspace fixture.");
    const heading=card.querySelector("[data-coach-heading]");
    if(restoreFocus){
      if(!heading||heading.tabIndex!==-1)throw Error("Expected actual focusable tour heading.");
      heading.focus({preventScroll:true});
      if(document.activeElement!==heading)throw Error("Cannot reproduce actual activated tip's focus.");
    }
    const targets=[...document.querySelectorAll(m.selector)].filter(e=>e.getClientRects().length>0&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0);
    if(targets.length!==1)throw Error("Guide target visibility changed during measurement.");
    const target=targets[0],box=card.getBoundingClientRect(),rt=target.getBoundingClientRect();
    const intersects=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
    const names=[...new Set([target,...(target.closest("[data-empty-copy]")?.querySelectorAll("a[href],button,summary")??[])])];
    const hidden=names.filter(e=>e.getClientRects().length && intersects(box,e.getBoundingClientRect())).map(e=>e.textContent.trim());
    if(hidden.length)throw Error("Actual tour occludes its anchor or attached alternatives: "+hidden.join(", "));
    const focused=heading?getComputedStyle(heading):null;
    return {method:"same-source measured placement",target:m.selector,side:layout.side,anchor:{left:Math.round(rt.left),top:Math.round(rt.top),width:Math.round(rt.width),height:Math.round(rt.height)},card:{left:Math.round(box.left),top:Math.round(box.top),width:Math.round(box.width),height:Math.round(box.height)},focus:restoreFocus?{target:"tour heading",outline:focused?.outlineWidth}:undefined,obstructedActionCount:hidden.length};
  },{layout,m:measured,restoreFocus});
}
