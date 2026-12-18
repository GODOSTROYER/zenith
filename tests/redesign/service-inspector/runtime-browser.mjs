/** Run only with an isolated, freshly seeded local demo. Edits one draft path and clears it again. */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = new URL(process.env.ZENITH_REDESIGN_URL ?? "http://127.0.0.1:3400");
assert(["127.0.0.1","localhost","[::1]"].includes(base.hostname), "Loopback demo only");
const at = pathname => new URL(pathname,base).href;
const browser = await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE_PATH??"/usr/bin/chromium",headless:true});
try {
  const context=await browser.newContext();
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  const requests=[];
  const unexpected=[];
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base.origin){unexpected.push("External origin: "+url.origin);return route.abort();}
    if(route.request().method()==="POST" && url.pathname.startsWith("/api/")) {
      const body=route.request().postDataJSON();
      requests.push({path:url.pathname,body});
      if(url.pathname!=="/api/actions/system.updateService"){
        unexpected.push("Unexpected API write: "+url.pathname);
        return route.abort();
      }
    }
    return route.continue();
  });
  const api=async path=>{
    const r=await context.request.get(at(path),{timeout:120000,maxRedirects:0});
    assert(r.ok(),path+" returned "+r.status());
    return r.json();
  };
  const boot=await api("/api/bootstrap");
  assert.equal(boot.auth?.configured,false,"Expected demo auth, not a live workspace");
  assert(boot.connections.length===1 && boot.connections[0].provider==="sandbox","Run this test only on the fresh Sandbox seed");
  const project=boot.projects.find(p=>p.slug==="atlas");
  assert(project);
  const projectPath="/api/projects/"+encodeURIComponent(project.id);
  const data=await api(projectPath);
  const staging=data.environments.find(e=>e.class==="staging");
  const production=data.environments.find(e=>e.class==="production");
  const graph=data.project.workingManifest;
  const service=graph.services.find(s=>s.kind==="web" && s.ownership==="managed");
  assert(staging && production && service);
  const savedPath=service.healthPath;
  const url=(panel,env,params={})=>"/p/atlas?"+new URLSearchParams({env,panel,...params});
  const open=async(panel,env,params)=>page.goto(at(url(panel,env,params)),{waitUntil:"domcontentloaded"});
  const getButton=name=>page.getByRole("button",{name,exact:true});
  const expectText=text=>page.getByText(text,{exact:true}).waitFor();
  const updateResponse=mode=>page.waitForResponse(response=>response.status()===200
    && new URL(response.url()).pathname==="/api/actions/system.updateService"
    && response.request().postDataJSON()?.mode===mode,{timeout:120000});
  const update=async(value)=>{
    const field=page.getByRole("textbox",{name:"Custom path",exact:true});
    await field.fill(value??"");
    const [plan]=await Promise.all([updateResponse("plan"),getButton("Review draft path").click()]);
    assert.equal(plan.request().postDataJSON().input.healthPath,value);
    assert(!(await plan.json()).plan.blocked);
    const [result]=await Promise.all([updateResponse("execute"),getButton("Apply to draft").click()]);
    assert.equal((await result.json()).result.ok,true);
    const next=await api(projectPath);
    assert.equal(next.project.workingManifest.services.find(s=>s.id===service.id).healthPath,value??undefined);
    assert.equal(next.environments.find(e=>e.id===staging.id).deployedRevisionId,staging.deployedRevisionId);
  };
  await page.goto(at("/login"),{waitUntil:"domcontentloaded"});
  if(new URL(page.url()).pathname==="/login"){
    await page.getByRole("link",{name:"Continue in demo mode",exact:true}).click();
    await page.waitForURL(u=>u.pathname==="/overview");
  }
  await open("health-checks",staging.id,{service:service.id});
  await getButton("Open rehearsal").click();
  await getButton("Start failing fixture").click();
  await getButton("Next step").click();
  await getButton("Next step").click();
  await expectText("The fixture response timed out. No HTTP request was made.");
  await getButton("Start passing fixture").click();
  await getButton("Cancel rehearsal").click();
  await expectText("Fixture cancelled. No running resources were changed.");
  assert.equal(requests.length,0);

  await open("health-checks",production.id,{service:service.id,view:"run"});
  await expectText("Production is excluded, even if it uses simulated hosting.");
  assert.equal(await getButton("Start passing fixture").count(),0);

  const binding=graph.bindings.find(b=>graph.services.some(s=>s.id===b.from));
  assert(binding);
  await open("connection",staging.id,{binding:binding.id,view:"test"});
  await getButton("Start passing fixture").click();
  for(let i=0;i<3;i++) await getButton("Next step").click();
  await expectText("Fixture passed. This does not verify your service.");
  await open("service",staging.id,{service:service.id,view:"restart"});
  await getButton("Start passing fixture").click();
  await getButton("Cancel rehearsal").click();
  await expectText("Fixture cancelled. No running resources were changed.");
  await open("service-setup",staging.id,{item:"external-database",view:"test"});
  await getButton("Start passing fixture").click();
  for(let i=0;i<3;i++) await getButton("Next step").click();
  await expectText("Fixture passed. This does not verify your service.");
  assert.equal(requests.length,0);
  console.log("PASS health/binding/restart/database fixture controls; no API writes; production refused");

  await open("service",staging.id,{service:service.id,tab:"scaling"});
  await expectText("Fixed instances in the draft");
  await open("service",staging.id,{service:service.id,tab:"configuration"});
  await page.getByText("This is draft routing, not a test of network exposure. Private visibility cannot be set here.",{exact:true}).waitFor();
  assert.equal(requests.length,0);
  console.log("PASS autoscaling and visibility report draft facts only");

  await open("health-checks",staging.id,{service:service.id});
  await update("/runtime-smoke-healthz");
  await open("health-checks",staging.id,{service:service.id});
  await update(savedPath??null);
  assert.equal(requests.length,4);
  assert.deepEqual(unexpected,[]);
  console.log("PASS actual draft health-path plan/save/restore; no deployment or external requests");
} finally {
  await browser.close();
}
