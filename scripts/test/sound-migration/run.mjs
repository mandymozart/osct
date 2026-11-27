import {createRequire} from "node:module";
import {execFileSync,spawn} from "node:child_process";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {createServer} from "node:http";

const root=path.resolve(import.meta.dirname,"../../..");
const require=createRequire(path.join(process.env.OSCT_TEST_DEPENDENCIES || root,"scripts/package.json"));
const {build}=require("esbuild");
const temp=await mkdtemp(path.join(tmpdir(),"osct387-audio-"));
const files=new Map();
const matrix=JSON.parse(await readFile(path.join(root,"fixtures/sound-migration/inputs.json")));
const revisions=["6.6","6.7","6.8","6.10"];
let browser,server,timeout;
async function bundle(base,contents){
  return (await build({stdin:{contents,resolveDir:base,loader:"ts"},bundle:true,format:"esm",write:false,
    alias:{"@shared":path.join(base,"shared")}})).outputFiles[0].text;
}
try{
  files.set("/candidate.js",await bundle(root,await readFile(path.join(import.meta.dirname,"candidate-entry.txt"),"utf8")));
  for(const [index,schema] of revisions.entries()){
    const rev=matrix.historical.find(h=>h.schema===schema).commit;
    const zip=path.join(temp,index+".zip"),base=path.join(temp,"rev"+index);
    execFileSync("git",["archive","-o",zip,rev,"engine/src/audio","shared","fixtures/sound-lab"],{cwd:root});
    execFileSync("python",["-m","zipfile","-e",zip,base]);
    const entry='export {applySound} from "./engine/src/audio/sound";'+(index===0?"":`
      import {pluginSoundFactories} from "./engine/src/audio/sound";
      import {register} from "./fixtures/sound-lab/plugins/sampler/index";
      register({registerSoundModule(type,spec,factory){pluginSoundFactories.set(type,{spec,factory})}});`);
    files.set("/old"+index+".js",await bundle(base,entry));
  }
  files.set("/play.js",await readFile(path.join(import.meta.dirname,"playback.mjs"),"utf8"));
  files.set("/run.js",`
    try{
      const {play}=await import("/play.js"), candidate=await import("/candidate.js");
      const {ranges,identities,convertPlacement}=candidate;
      const rows=[];
      for(const [index,schema] of ["6.6","6.7","6.8","6.10"].entries()){
        const old=await import("/old"+index+".js"),profile=[0,1,1,2][index];
        const type=index===0?"sampler":"librarySampler";
        const evidence=identities.cases.find(c=>c.input.type===type && c.input.schema===(index===0?"6.5":schema)).input;
        const placement={module:type,src:"test.wav",values:{sample:"test.wav",length:1.8,start:0,pitch:0,release:.15,volume:1}};
        const converted=convertPlacement(placement,evidence);
        for(const [stage,engine,voice] of [["historical",old,placement],["candidate",candidate,converted],
          ["reloaded",candidate,JSON.parse(JSON.stringify(converted))]]){
          for(const [i,tick] of ranges.ticks.entries()){
            try{rows.push({schema,stage,i,...await play(engine,voice,tick,profile,engine.registrationFor)});}
            catch(e){throw Error([schema,stage,i,e.message].join(" / "));}
          }
        }
      }
      await fetch("/done",{method:"POST",body:JSON.stringify({rows})});
    }catch(e){await fetch("/done",{method:"POST",body:JSON.stringify({error:String(e),stack:e.stack})});}`);
  let finish;
  const result=new Promise((resolve,reject)=>{finish=resolve;timeout=setTimeout(()=>reject(Error("Playback timed out")),150000)});
  server=createServer((req,res)=>{
    if(req.url==="/done"){let s="";req.on("data",b=>s+=b);req.on("end",()=>{res.end();finish(JSON.parse(s))});return;}
    if(req.url==="/"){res.setHeader("content-type","text/html");res.end('<script type="module" src="/run.js"></script>');return;}
    res.setHeader("content-type","text/javascript");res.end(files.get(req.url));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  browser=spawn(process.env.OSCT_FACTORY_BROWSER,["--headless=new","--mute-audio","--disable-extensions","--no-first-run",
    "--user-data-dir="+path.join(temp,"profile"),"http://127.0.0.1:"+server.address().port],{stdio:"ignore",windowsHide:true});
  const evidence=await result;
  if(evidence.error)throw Error(evidence.error+" "+evidence.stack);
  if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(evidence,null,2));
  console.log(evidence.rows.length+" historical, converted and reloaded Web Audio renders passed");
}finally{
  clearTimeout(timeout);server?.close();
  if(browser?.pid){if(process.platform==="win32")execFileSync("taskkill",["/PID",String(browser.pid),"/T","/F"],{stdio:"ignore"});else browser.kill();}
  await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
