import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {createRequire} from "node:module";
const root=path.resolve(import.meta.dirname,"../../.."),cache=path.resolve(process.argv[2]);
const read=p=>JSON.parse(readFileSync(p));
const sha=b=>createHash("sha256").update(b).digest("hex");
const wait=t=>new Promise(resolve=>setTimeout(resolve,t));
const pins=read(path.join(root,"fixtures/sound-migration/distributed-reader.json"));
for(const [file,hash] of Object.entries(pins.files))assert.equal(sha(readFileSync(path.join(cache,file))),hash);
const inputs=read(path.join(root,"fixtures/sound-migration/inputs.json"));
const require=createRequire(path.join(process.env.OSCT_TEST_DEPENDENCIES||root,"scripts/package.json"));
const {build}=require("esbuild"), work=mkdtempSync(path.join(tmpdir(),"osct387-frozen-"));
const latest=read(path.join(cache,"final/latest.json")), edition=path.join(cache,"final",latest.build);
const final=read(path.join(edition,"game.config.json"));
const variants=["control","candidate-387","6.11","7.0"];
function configuration(label){
  const c=structuredClone(final);
  if(label==="control"){
    c.plugins=[];c.entries=[];c.entities={};delete c.experience.logic;
    for(const s of c.scenes)delete s.logic;
  }
  c.version.schema=label==="control"?"6.4":label;
  return c;
}
const diag={},provenance={};
for(const schema of ["6.5","6.10"]){
  const commit=inputs.historical.find(r=>r.schema===schema).commit;
  const dir=path.join(work,schema),zip=path.join(work,schema+".zip");
  execFileSync("git",["archive","-o",zip,commit,"engine/src","shared"],{cwd:root});
  execFileSync("python",["-m","zipfile","-e",zip,dir]);
  const entry=`
    import {loadGameConfiguration,getSkippedFeatures,getConfigVersion} from "./engine/src/content/game-config";
    import {loadPlugins} from "./engine/src/scene/plugins";
    import {getPlugins} from "./engine/src/content/game-config";
    const error=await loadGameConfiguration({baseUrl:location.origin+"/edition"});
    if(!error)await loadPlugins(getPlugins());
    console.log("matrix-result",JSON.stringify({error,skipped:getSkippedFeatures(),schema:getConfigVersion().schema}));
  `;
  diag[schema]=(await build({stdin:{contents:entry,resolveDir:dir},alias:{"@shared":path.join(dir,"shared")},
    nodePaths:[path.join(process.env.OSCT_TEST_DEPENDENCIES||root,"client/node_modules")],bundle:true,minifyWhitespace:true,legalComments:"none",format:"esm",write:false})).outputFiles[0].contents;
  provenance[schema]={commit,commitDate:execFileSync("git",["show","-s","--format=%cI",commit],{cwd:root,encoding:"utf8"}).trim(),bundleSha256:sha(diag[schema])};
  assert.deepEqual(provenance[schema],pins.diagnostics[schema],"Diagnostic executable or provenance drifted");
}
let reader,label,hits;
const server=createServer((req,res)=>{
  const url=new URL(req.url,"http://localhost"),p=url.pathname;
  let bytes,type="application/json";
  if(p==="/edition/latest.json")bytes=JSON.stringify({...latest,schema:configuration(label).version.schema});
  else if(p==="/edition/"+latest.build+"/game.config.json"){hits++;bytes=JSON.stringify(configuration(label));}
  else if(p.startsWith("/edition/"+latest.build+"/")){
    const file=path.resolve(edition,"."+p.slice(("/edition/"+latest.build).length));
    if(file.startsWith(edition+path.sep)&&existsSync(file)){bytes=readFileSync(file);if(p.endsWith(".js"))type="text/javascript";}
  }else if(p==="/diagnostic.js"){bytes=diag[reader];type="text/javascript";}
  else if(p==="/resolved/"||p==="/resolved/start"){
    bytes=reader==="distributed"?readFileSync(path.join(cache,"index.html")):'<script type="module" src="/diagnostic.js"></script>';type="text/html";
  }else if(Object.hasOwn(pins.files,p.slice(1))){bytes=readFileSync(path.join(cache,p.slice(1)));type=p.endsWith(".css")?"text/css":"text/javascript";}
  if(bytes===undefined){res.statusCode=404;res.end();return;}
  res.setHeader("Content-Type",type);res.end(bytes);
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const base="http://127.0.0.1:"+server.address().port;
async function observe(){
  const profile=mkdtempSync(path.join(work,"profile-"));
  const app=spawn(process.env.OSCT_FACTORY_BROWSER,["--headless=new","--no-first-run","--disable-background-networking",
    "--disable-extensions","--remote-debugging-port=0","--window-size=420,830","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--user-data-dir="+profile,"about:blank"],{stdio:"ignore",windowsHide:true});
  let sock;
  try{
    const portfile=path.join(profile,"DevToolsActivePort");
    for(let i=0;!existsSync(portfile)&&i<100;i++)await wait(100);
    const port=readFileSync(portfile,"utf8").split(/\s/)[0];
    const pages=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();
    sock=new WebSocket(pages.find(p=>p.type==="page").webSocketDebuggerUrl);
    await new Promise((r,j)=>{sock.onopen=r;sock.onerror=j;});
    let last=0;const pending=new Map(),logs=[];
    sock.onmessage=e=>{
      const m=JSON.parse(e.data);
      if(m.id){pending.get(m.id)?.(m.result);pending.delete(m.id);}
      if(m.method==="Runtime.consoleAPICalled"){
        const text=m.params.args.map(a=>a.value??a.description??"").join(" ");
        if(/game-config|\[plugins\]|matrix-result/.test(text))logs.push(text);
      }
      if(m.method==="Runtime.exceptionThrown")logs.push("Exception: "+(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text));
    };
    function call(method,params={}){return new Promise(r=>{pending.set(++last,r);sock.send(JSON.stringify({id:last,method,params}));});}
    await call("Runtime.enable");await call("Network.enable");await call("Network.setBypassServiceWorker",{bypass:true});
    await call("Page.navigate",{url:base+"/resolved/?content="+encodeURIComponent(base+"/edition")});
    const done=()=>reader==="distributed"?logs.some(l=>/\[game-config\].*(?: from |Invalid|not loaded|schema.*this app reads)/i.test(l)):logs.some(l=>l.startsWith("matrix-result"));
    for(let n=0;n<100 && !done();n++)await wait(100);
    await wait(700);
    const dom=(await call("Runtime.evaluate",{expression:"document.body.innerText.slice(0,400)",returnByValue:true})).result?.value;
    return {hits,logs,dom};
  }finally{
    sock?.close();if(app.pid && app.exitCode===null)execFileSync("taskkill",["/PID",String(app.pid),"/T","/F"],{stdio:"ignore"});
    rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
}
const report={runUtc:new Date().toISOString(),publicationConfigSha256:sha(readFileSync(path.join(edition,"game.config.json"))),distributed:pins.entry,entrySha256:pins.files[pins.entry.slice(1)],provenance,publication:latest.build,rows:[]};
try{
  for(reader of ["distributed","6.5","6.10"])for(label of variants){
    hits=0;const result=await observe();report.rows.push({reader,label,...result});
    writeFileSync(path.join(cache,"matrix.json"),JSON.stringify(report,null,2));
    assert.equal(hits,1,"Reader never fetched exactly one configuration");
    const logs=result.logs.join("\n");
    if(label==="control")assert.match(logs,/Content .* from /);
    else if(label==="candidate-387")assert.match(logs,/version.schema.*MAJOR.MINOR/);
    else if(label==="7.0")assert.match(logs,/update the app/);
    else if(reader==="distributed"){
      assert.match(logs,/Content .* from /);
      for(const key of ["plugins[0]","plugins[1]","plugins[2]","plugins[3]","experience.logic.sound","scenes[0].logic.sound","entities.body.components[0]","entries[0].target.entity.components[0]"])assert.ok(logs.includes("  - "+key));
    }else if(reader==="6.5")assert.match(logs,/unknown sound module "samplerCopy1"/);
    else {assert.match(logs,/reserved sound type "sampler"/);assert.match(logs,/reserved sound type "lfo"/);}
    console.log(reader,label,hits,result.logs.join(" ").slice(0,220));
  }
}finally{server.close();rmSync(work,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
