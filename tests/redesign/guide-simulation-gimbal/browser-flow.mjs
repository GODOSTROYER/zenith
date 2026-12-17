// Read-only UI acceptance, run against an explicitly local seeded demo.
// ZENITH_QA_VIEWPORT=desktop|phone ZENITH_QA_THEME=light|dark node <this file>
// No actions are executed and no goal, draft, project or deployment is created.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const base=new URL(process.env.ZENITH_REDESIGN_URL ?? "http://127.0.0.1:3400");
assert(["127.0.0.1","[::1]","localhost"].includes(base.hostname),"local demo only");
const theme=process.env.ZENITH_QA_THEME??"light",phone=process.env.ZENITH_QA_VIEWPORT==="phone";
assert(["light","dark"].includes(theme));
const viewport=phone?{width:390,height:844}:{width:1440,height:900};
const evidence=resolve(process.env.ZENITH_REDESIGN_EVIDENCE??".data/redesign-evidence/s10");
const go=(route)=>new URL(route,base).href;
const key=(name)=>name+"-"+(phone?"phone":"desktop")+"-"+theme;
const checked=[], failures=[], consoleErrors=[], requests=[];
const COLD_ROUTE_MS=120_000, UI_MS=18_000;
const KNOWN_QUESTION="What is running here?";
const selectedCases=new Set((process.env.ZENITH_QA_ONLY??"").split(",").filter(Boolean));
const b=await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE_PATH??"/usr/bin/chromium",headless:true});
async function run(){
 await mkdir(evidence,{recursive:true});
 const ctx=await b.newContext({viewport,colorScheme:theme,hasTouch:phone});
 await ctx.addInitScript(t=>localStorage.setItem("zenith-theme",t),theme);
 const page=await ctx.newPage();page.setDefaultTimeout(UI_MS);page.setDefaultNavigationTimeout(COLD_ROUTE_MS);
 const sent=(request,path)=>request.method()==="POST" && new URL(request.url()).pathname===path;
 page.on("request", request=>{
  const path=new URL(request.url()).pathname;
  if(request.method()==="POST" && (path.startsWith("/api/actions/") || path.endsWith("/plan-steps") || path==="/api/navigator/ask"))requests.push({path});
 });
 page.on("response", response=>{
   const path=new URL(response.url()).pathname;
   if(response.request().method()==="POST" && (path.startsWith("/api/actions/") || path.endsWith("/plan-steps") || path==="/api/navigator/ask"))requests.push({path,status:response.status()});
 });
 // Arm the response witness before the gesture. Visibility alone cannot tell
 // a cold, compiling API route from a control which sent nothing.
 async function postFrom(path,gesture,requestTimeout=30_000){
   const [request,response]=await Promise.all([
     page.waitForRequest(r=>sent(r,path),{timeout:requestTimeout}),
     page.waitForResponse(r=>sent(r.request(),path),{timeout:COLD_ROUTE_MS}),
     gesture(),
   ]);
   assert(response.ok(),path+" returned "+response.status());
   return {request,body:await response.json()};
 }
 const bootRes=await ctx.request.get(go("/api/bootstrap"));assert(bootRes.ok());const boot=await bootRes.json();assert.equal(boot.auth?.configured,false,"Expected isolated local demo");
 await page.goto(go("/login"));if(new URL(page.url()).pathname==="/login"){await page.getByRole("link",{name:"Continue in demo mode",exact:true}).click();await page.waitForURL(u=>u.pathname==="/overview");}
 page.on("pageerror",err=>consoleErrors.push(err.message));
 // Any attempt to mutate through the action API is a failing regression, not an authorized test step.
 await page.route("**/api/actions/**",async r=>{
  let v={};try{v=r.request().postDataJSON()??{};}catch{/* non-JSON errors are reported by the screen */}
  if(v.mode==="execute"){failures.push("Unexpected action execution: "+r.request().url());await r.abort();}else await r.continue();
 });
 await page.route("**/api/navigator/ask",async r=>{
  let body;
  try{body=r.request().postDataJSON();}catch{}
  if(body?.prompt!==KNOWN_QUESTION){failures.push("Unexpected Gimbal request outside the recorded-read fixture");await r.abort();}
  else await r.continue();
 });
 const project=boot.projects.find(p=>p.slug==="atlas")??boot.projects.find(p=>p.workingManifest?.services?.length);assert(project,"Need the seeded atlas project or another populated project");
 const projectRes=await ctx.request.get(go("/api/projects/"+encodeURIComponent(project.id)));assert(projectRes.ok(),"Could not read selected project: "+projectRes.status());const data=await projectRes.json();assert.equal(data.project?.id,project.id);
 const env=data.environments?.[0],svc=data.project?.workingManifest?.services?.find(s=>s.ownership==="managed" && ["web","worker"].includes(s.kind));assert(env&&svc,"Need a populated project, service, and environment");const root="/p/"+encodeURIComponent(project.slug),q="?env="+encodeURIComponent(env.id);
 async function exercise(name,work){
  if(selectedCases.size && !selectedCases.has(name))return;
  try{await work();await page.waitForFunction(mode=>(document.documentElement.dataset.theme ?? "dark")===mode,theme);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,"horizontal overflow");assert.deepEqual(consoleErrors,[]);await page.screenshot({path:resolve(evidence,key(name)+".png")});checked.push(name);console.log("PASS",key(name));}
  catch(e){failures.push(name+": "+e.message);console.error("FAIL",key(name),e.message,JSON.stringify(requests.slice(-6)));
    await page.screenshot({path:resolve(evidence,key(name)+"-failed.png")}).catch(()=>undefined);
    consoleErrors.length=0;}
 }
 await exercise("54-populated",async()=>{
  await page.goto(go("/overview?tour=workspace"));const d=page.getByRole("dialog").filter({hasText:"Open a project"});await d.waitFor();
  await d.getByRole("button",{name:"Next",exact:true}).click();await page.getByRole("dialog").getByText("Check usage",{exact:true}).waitFor();
 });
 await exercise("56-explain",async()=>{
  await page.goto(go(root+q+"&explain=1"));const d=page.getByRole("dialog",{name:"Explain this screen"});await d.waitFor();
  const target=page.locator('[data-tour="add-service"]:visible').first();await target.click();await d.getByText(/Opens the catalog/).waitFor();assert.equal(new URL(page.url()).searchParams.has("panel"),false);
  await d.getByRole("button",{name:"Move tip"}).click();assert.equal(await d.getAttribute("data-moved"),"true");
 });
 await exercise("gimbal",async()=>{
  await page.goto(go(root+q+"&panel=gimbal&ask=Investigate%20the%20failed%20deployment"));const goal=page.getByRole("textbox",{name:"Your goal"});await goal.waitFor();assert.equal(await goal.inputValue(),"Investigate the failed deployment");await page.getByRole("heading",{name:"Run history"}).waitFor();
  await goal.fill(KNOWN_QUESTION);
  const answer=await postFrom("/api/navigator/ask",()=>page.getByRole("button",{name:"Ask",exact:true}).click());
  assert.equal(answer.request.postDataJSON().scope.environmentId,env.id);
  assert.equal(answer.body.kind,"answer");
  await page.getByText("From recorded project data",{exact:true}).waitFor();
  await page.getByText(/Selected environment:/).waitFor();

 });
 for(const subject of ["scale","first-deploy","draft","release"]){
  const url=subject==="scale"?root+q+"&panel=simulate&service="+encodeURIComponent(svc.id):root+"/simulate"+q+"&subject="+subject;
  const endpoint="/api/actions/"+(subject==="scale"?"ops.scaleService":"deploy.plan");
  const run=page.getByRole("button",{name:"Run simulation",exact:true});
  const ready=()=>run.and(page.locator("button:enabled")).waitFor({timeout:COLD_ROUTE_MS});
  const setup=async()=>{
    const first=await postFrom(endpoint,()=>page.goto(go(url),{waitUntil:"domcontentloaded"}),COLD_ROUTE_MS);
    assert.equal(first.request.postDataJSON().mode,"plan");
    assert.equal(first.request.postDataJSON().scope.environmentId,env.id);
    assert(first.body.plan && !first.body.plan.blocked,first.body.plan?.blocked??"Missing plan");
    await ready();
    if(subject==="scale"){
      await postFrom(endpoint,async()=>{await page.getByRole("radio",{name:"+25%"}).click();await page.waitForURL(u=>u.searchParams.get("traffic")==="p25");});
    }else if(subject==="first-deploy"){
      await postFrom(endpoint,async()=>{await page.getByRole("radio",{name:"Time out"}).click();await page.waitForURL(u=>u.searchParams.get("scenario")==="timeout");});
    }
    await ready();
  };
  await exercise("60-"+subject,setup);
  await exercise("62-"+subject,async()=>{
   if(!checked.includes("60-"+subject)) await setup();
   await postFrom(subject==="scale"?endpoint:"/api/environments/"+encodeURIComponent(env.id)+"/plan-steps",()=>run.click());
   await page.getByRole("heading",{name:"Simulation results",exact:true}).waitFor();
   await page.getByRole("button",{name:subject==="release"?"Setup":"Edit scenario",exact:true}).waitFor();
   assert.equal(await page.locator('[data-provenance="plan"]').count(),1);
   assert.equal(await page.locator('[data-provenance="example"]').count(),0,"unexpected example data");
   if(subject==="scale")await page.getByText(/No current, service-scoped CPU measurements/).waitFor();
   assert.equal(new URL(page.url()).searchParams.get("env"),env.id);
  });
 }
 await writeFile(resolve(evidence,key("report")+".json"),JSON.stringify({theme,viewport,project:project.slug,checked,failures,consoleErrors,requests},null,2));
 assert.deepEqual(failures,[],checked.length+" passing rendered checks");
}
try{await run();}finally{await b.close();}
