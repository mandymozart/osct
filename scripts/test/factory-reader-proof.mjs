import { createServer } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const [phase, input] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname,"../..");
const {origin,plugins,config} = JSON.parse(await readFile(input,"utf8"));
// Exercise the same prompt state and saved-source compiler as the editor, in a fresh browser profile.
const guard = `
import { pluginGuard } from "/editor/src/lib/plugin-guard.svelte.ts";
import { transpilePlugin } from "/editor/src/lib/plugins/compile.ts";
try {
  const base="/api/editor/experiences/two/plugins";
  const headers={Authorization:"Bearer test-session-factory-install-bob"};
  const {plugins}=await (await fetch(base,{headers})).json();
  const clone="voice-sidechain-copy-1";
  const pending=pluginGuard.check("two",plugins,[],"bob@example.test");
  const asked=pluginGuard.asking?.sources.map(s=>s.id);
  if(JSON.stringify(asked)!==JSON.stringify([clone]))throw Error("Unexpected prompt "+JSON.stringify(asked));
  const answer=${JSON.stringify(phase)};
  pluginGuard.answer(answer);
  const off=await pending;
  const registered=[];
  for(const id of ["voice-sidechain",clone]){
    if(off.has(id))continue;
    const {plugin}=await (await fetch(base+"/"+id,{headers})).json();
    const built=await transpilePlugin(plugin.files[0].text,id);
    const url=URL.createObjectURL(new Blob([built.code],{type:"text/javascript"}));
    try { (await import(/* @vite-ignore */ url)).register({registerSoundModule(type){registered.push(type)}}); }
    finally {URL.revokeObjectURL(url);}
  }
  const expected=answer==="skip"?["voiceSidechain"]:["voiceSidechain","voiceSidechainCopy1"];
  if(JSON.stringify(registered)!==JSON.stringify(expected))throw Error("Unexpected registration "+JSON.stringify(registered));
  await fetch("/finished",{method:"POST",body:JSON.stringify({answer,asked,registered})});
} catch(error){await fetch("/finished",{method:"POST",body:JSON.stringify({error:String(error)})});}
`;
const reader = `
import { loadGameConfiguration, getSkippedFeatures, getPlugins } from "/engine/src/content/game-config.ts";
import { loadPlugins } from "/engine/src/scene/plugins.ts";
import { pluginSoundFactories } from "/engine/src/audio/sound.ts";
try {
  const error = await loadGameConfiguration({baseUrl:location.origin+"/api/content/local/two"});
  if(error || getSkippedFeatures().length)throw Error(JSON.stringify({error,skipped:getSkippedFeatures()}));
  await loadPlugins(getPlugins());
  const ctx=new AudioContext();
  const result={};
  for(const type of ["voiceSidechain","voiceSidechainCopy1"]){
    const live={values:{out:0,threshold:-30,attack:.02,release:.12}};
    const unit=pluginSoundFactories.get(type).factory({context:ctx,id:type,live,settings:{}});
    unit.tick(.1);result[type]=live.values.out;unit.dispose();
  }
  await ctx.close();
  if(result.voiceSidechain!==0 || result.voiceSidechainCopy1!==0.375)throw Error(JSON.stringify(result));
  await fetch("/finished",{method:"POST",body:JSON.stringify(result)});
} catch(error){await fetch("/finished",{method:"POST",body:JSON.stringify({error:String(error)})});}
`;
let done;
const finished = new Promise(resolve => {done=resolve});
const server=await createServer({configFile:false,cacheDir:path.join(path.dirname(input),".vite"),root,resolve:{alias:{"@shared":path.join(root,"shared"),"@engine":path.join(root,"engine/src"),"three/addons":path.join(root,"client/node_modules/three/examples/jsm"),three:path.join(root,"client/node_modules/three")}},
  server:{host:"127.0.0.1",hmr:false,proxy:{"/api":origin}},appType:"custom",
  plugins:[{name:"browser-guard-runes",enforce:"pre",async transform(code,id){
    if(!id.endsWith("/plugin-guard.svelte.ts"))return;
    const {default:ts}=await import("../../editor/node_modules/typescript/lib/typescript.js");
    const {compileModule}=await import("../../editor/node_modules/svelte/src/compiler/index.js");
    const js=ts.transpile(code,{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext});
    return {code:compileModule(js,{filename:id.replace(/ts$/,"js"),generate:"client"}).js.code,map:null};
  }},{name:"fixture-reader",configureServer(s){s.middlewares.use((req,res,next)=>{
    if(req.url==="/proof"){res.setHeader("content-type","text/html");res.end('<script type="module" src="/reader-proof.js"></script>');}
    else if(req.url==="/finished"){let data="";req.on("data",b=>data+=b);req.on("end",()=>{done(JSON.parse(data));res.end()})}
    else next();
  })},resolveId(id){if(id==="/reader-proof.js")return id},load(id){if(id==="/reader-proof.js")return phase==="skip" || phase==="run" ? guard : reader}}]});
try{
  if(phase==="guard"){
    // The reader's guard on a published game.config.json (#459): the strict check, then the reader's own load
    const raw=JSON.parse(await readFile(config,"utf8"));
    const {assertGameConfiguration}=await server.ssrLoadModule("/shared/guards/game-config.ts");
    assertGameConfiguration(structuredClone(raw));
    const reader=await server.ssrLoadModule("/engine/src/content/game-config.ts");
    const error=await reader.loadGameConfiguration({bundled:async()=>structuredClone(raw)});
    if(error || reader.getSkippedFeatures().length)throw Error(JSON.stringify({error,skipped:reader.getSkippedFeatures()}));
    console.log(JSON.stringify({guard:"pass",plugins:(raw.plugins??[]).map(p=>p.id)}));
  }else if(phase==="compile"){
    const {transpilePlugin}=await server.ssrLoadModule("/editor/src/lib/plugins/compile.ts");
    for(const plugin of plugins){
      const result=await transpilePlugin(plugin.files[0].text,plugin.id);
      if(result.error)throw Error(result.error.message);
      plugin.code=result.code;
      const registrations={};
      (await import("data:text/javascript;base64,"+Buffer.from(result.code).toString("base64"))).register({
        registerSoundModule(type,spec){registrations[type]=spec}
      });
      plugin.registered={soundModules:registrations};
    }
    await writeFile(input,JSON.stringify({origin,plugins}));
  }else{
    await server.listen(0);
    const port=server.httpServer.address().port;
    const {spawn}=await import("node:child_process");
    const proc=spawn(process.env.OSCT_FACTORY_BROWSER,["--headless=new","--mute-audio","--disable-extensions","--no-first-run","--autoplay-policy=no-user-gesture-required","--user-data-dir="+path.join(path.dirname(input),phase+"-profile"),"http://127.0.0.1:"+port+"/proof"],{windowsHide:true,stdio:"ignore"});
    let timer;
    try{
      const r=await Promise.race([finished,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error("Cold reader timed out")),50000))]);
      if(r.error)throw Error(r.error);
      console.log(JSON.stringify(r));
    }finally{clearTimeout(timer);if(process.platform==="win32")await promisify(execFile)("taskkill",["/T","/F","/PID",String(proc.pid)],{windowsHide:true}).catch(()=>{});else proc.kill()}
  }
}finally{await server.close()}
