/** Local, non-networked replay of a compiled, synthetic open tour. */
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {chromium} from "playwright";
import {reflowReviewCoach} from "./reflow-review-coach.mjs";
const {values:o}=parseArgs({options:{document:{type:"string"},browser:{type:"string"}}});
const root=fileURLToPath(new URL("../../",import.meta.url));
if(!o.document||!["18-compiled.html","18-usage-compiled.html","18-viewer-compiled.html"].includes(path.basename(o.document)))throw Error("Supply the compiled synthetic screen-18 tour.");
const content=await fs.readFile(o.document,"utf8");
if(!content.includes("connect-src 'none'")||!content.includes("script-src 'none'"))throw Error("The checked review document must be self contained.");
const browser=await chromium.launch({headless:true,...o.browser?{executablePath:o.browser}:{}});
try{
 for(const [width,height,forcedColors] of [[1440,900,"none"],[1100,720,"none"],[800,570,"none"],[720,450,"none"],[360,640,"active"]]){
   const page=await browser.newPage({viewport:{width,height},offline:true,forcedColors,reducedMotion:"reduce"});await page.setContent(content);await page.evaluate(()=>document.fonts.ready);
   const geometry=await reflowReviewCoach(page,root);
   const facts=await page.evaluate(()=>{
     const card=document.querySelector("[data-coach-card]"),anchor=[...document.querySelectorAll(card.getAttribute("data-coach-target"))].find(e=>e.getClientRects().length),heading=card.querySelector("[data-coach-heading]"),a=anchor.getBoundingClientRect(),focus=getComputedStyle(heading);
     const x=a.left+a.width/2,y=a.top+a.height/2;
     const hit=x<0||x>=innerWidth||y<0||y>=innerHeight?"outside viewport":(anchor.contains(document.elementFromPoint(x,y))?"unobstructed":"covered");
     // At short/zoomed sizes the legitimate fallback can be below its target.
     // A native scroll to the coach must expose the card, not cut off its controls.
     card.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
     const rect=card.getBoundingClientRect(),visible=rect.height>0 && rect.bottom>0 && rect.top<innerHeight && rect.left>=0 && rect.right<=innerWidth;
     return {hit,visibleAfterScroll:visible,overflow:document.documentElement.scrollWidth>innerWidth,headingFocus:document.activeElement===heading,focusStyle:focus.outlineStyle,focusWidth:focus.outlineWidth};
   });
   if(facts.hit==="covered"||!facts.visibleAfterScroll||facts.overflow||!facts.headingFocus||facts.focusStyle==="none"||Number.parseFloat(facts.focusWidth)<2)throw Error(JSON.stringify({width,height,geometry,facts}));
   console.log(JSON.stringify({width,height,forcedColors,geometry,facts}));await page.close();
 }
}finally{await browser.close();}
