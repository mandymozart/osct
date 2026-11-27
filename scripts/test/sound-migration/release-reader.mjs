import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { spawn,execFileSync } from "node:child_process";
const spec=JSON.parse(readFileSync(process.argv[2]));
const root=path.resolve(import.meta.dirname,"../../..");
const require=createRequire(path.join(process.env.OSCT_TEST_DEPENDENCIES || root,"scripts/package.json"));
const {build}=require("esbuild");
const script=(await build({entryPoints:[path.join(import.meta.dirname,"release-reader-entry.mjs")],bundle:true,format:"esm",write:false,
  nodePaths:[path.join(process.env.OSCT_TEST_DEPENDENCIES || root,"client/node_modules")],alias:{"@shared":path.join(root,"shared")},plugins:[{name:"candidate-marker",setup(build){
    build.onLoad({filter:/[\\/]engine[\\/]src[\\/]content[\\/]game-config\.ts$/},args=>{
      const src=readFileSync(args.path,"utf8"),needle="assertGameConfiguration(readable,";
      assert.ok(src.includes(needle));
      return {contents:'import {validationView} from "../../../scripts/test/sound-migration/candidate-reader-adapter.mjs";\n'+
        src.replace(needle,"assertGameConfiguration(await validationView(readable,versionUrl),"),loader:"ts"};
    });
    build.onLoad({filter:/[\\/]shared[\\/]types[\\/]game-config\.ts$/},args=>{
      const src=readFileSync(args.path,"utf8");const needle='const match = typeof value === "string"';
      assert.ok(src.includes(needle));return {contents:src.replace(needle,'if(value==="candidate-387")return {major:6,minor:10};\n  '+needle),loader:"ts"};
    });
  }}]})).outputFiles[0].contents;
let finish;
const observed=new Promise(resolve=>{finish=resolve;});
const server=createServer(async(req,res)=>{
  try {
    if(spec.fixture && req.url.startsWith("/api/content/local/"+spec.book+"/")){
      const raw=readFileSync(spec.fixture),version=JSON.parse(raw).version,build=version.hash.slice(0,12);
      const part=new URL(req.url,"http://localhost").pathname.slice(("/api/content/local/"+spec.book+"/").length);
      res.setHeader("Content-Type","application/json");
      if(part==="latest.json")res.end(JSON.stringify({...version,build,activatedAt:version.timestamp,experience:spec.book}));
      else if(part===build+"/game.config.json")res.end(raw);
      else if(part===build+"/files.json")res.end(spec.fileManifest?readFileSync(spec.fileManifest):"{}");
      else if(spec.legacyWav && part===build+"/assets/content/entries/screen/tide.wav"){
        res.setHeader("Content-Type","audio/wav");res.end(readFileSync(spec.legacyWav));
      }else {res.statusCode=404;res.end();}
    }else if(req.url.startsWith("/api/content/local/")){
      const response=await fetch(spec.origin+req.url);res.statusCode=response.status;
      res.setHeader("Content-Type",req.url.endsWith(".js")?"text/javascript":"application/json");
      res.end(Buffer.from(await response.arrayBuffer()));
    } else if(req.url==="/case"){res.end(JSON.stringify(spec));}
    else if(req.url==="/reader.js"){res.setHeader("Content-Type","text/javascript");res.end(script);}
    else if(req.url==="/result"){let raw="";for await(const part of req) raw+=part;res.end();finish(JSON.parse(raw));}
    else if(req.url.startsWith("/published-plugin?")){
      let url=new URL(req.url,"http://localhost").searchParams.get("url");
      if(spec.fixtureBase && new URL(url).origin==="http://"+req.headers.host){
        const prefix="/api/content/local/"+spec.book+"/"+spec.fixtureBase.split("/").at(-1);
        if(new URL(url).pathname.startsWith(prefix+"/assets/content/"))url=spec.fixtureBase+new URL(url).pathname.slice(prefix.length);
      }
      if (!spec.mirror || !Object.hasOwn(spec.mirror,url)){res.statusCode=404;res.end();return;}
      res.setHeader("Content-Type","text/javascript");res.end(readFileSync(spec.mirror[url]));
    }
    else if(spec.media && req.url==="/mirror?url="+encodeURIComponent(spec.media.url)){res.end(readFileSync(spec.media.path));}
    else if(req.url==="/"){
      const mediaOrigin=process.env.OSCT_TEST_MEDIA_BASE ? new URL(process.env.OSCT_TEST_MEDIA_BASE).origin : "";
      res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self' blob:; connect-src 'self' "+mediaOrigin+"; img-src 'self' data: blob:;");
      res.end('<script type="module" src="/reader.js"></script>');
    }
    else {res.statusCode=404;res.end();}
  } catch(error){res.statusCode=500;res.end();finish({error:String(error)});}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const profile=mkdtempSync(path.join(tmpdir(),"osct387-http-reader-"));
const browser=spawn(process.env.OSCT_FACTORY_BROWSER,["--headless=new","--disable-background-networking","--disable-extensions","--no-first-run","--mute-audio","--user-data-dir="+profile,"http://127.0.0.1:"+server.address().port],{stdio:"ignore",windowsHide:true});
let timer;
try{
  const got=await Promise.race([observed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Reader timed out")),25000);browser.once("error",reject);})]);
  assert.ok(!got.error,got.error);
  assert.equal(got.book,spec.book);assert.equal(got.schema,spec.schema ?? "candidate-387");assert.equal(got.scenes,spec.scenes);assert.equal(got.plugins,spec.plugins);
  assert.equal(got.media,spec.legacyDigest ?? spec.media?.digest ?? process.env.OSCT_TEST_MEDIA_SHA256);
  if(spec.legacyWav){assert.ok(got.peak>0.001);assert.equal(got.length,3.5);console.log("Built-in playback",JSON.stringify(got));}else if(!spec.media){assert.equal(got.range,spec.book==="wide"?60:4);assert.equal(got.length,.625);}
}finally{
  clearTimeout(timer);server.close();
  if(browser.pid && browser.exitCode===null){if(process.platform==="win32")execFileSync("taskkill",["/PID",String(browser.pid),"/T","/F"],{stdio:"ignore"});else browser.kill();}
  rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
