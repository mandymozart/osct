import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const [mode, input, authorityFile, artifacts]=process.argv.slice(2);
const root=path.resolve(import.meta.dirname,"../../..");
const require=createRequire(path.join(process.env.OSCT_TEST_DEPENDENCIES || root,"scripts/package.json"));
const {build}=require("esbuild");
async function load(entry) {
  const result=await build({entryPoints:[path.join(root,entry)],alias:{"@shared":path.join(root,"shared")},
    bundle:true,platform:"node",format:"esm",write:false});
  return import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"));
}
const hash=b=>createHash("sha256").update(b).digest("hex");
const bytes=readFileSync(input);
if (mode==="reader") {
  // A separate process starts with no registrations and only the candidate publication.
  const {content,executables}=JSON.parse(bytes);
  const script=(await build({entryPoints:[path.join(import.meta.dirname,"reentry-reader.mjs")],
    bundle:true,alias:{"@shared":path.join(root,"shared")},format:"esm",write:false})).outputFiles[0].contents;
  const profile=mkdtempSync(path.join(tmpdir(),"osct387-reader-"));
  let finish;
  const observed=new Promise(resolve=>{finish=resolve;});
  const server=createServer(async(req,res)=>{
    if(req.url==="/result"){
      let raw="";for await(const part of req)raw+=part;
      res.end();finish(JSON.parse(raw));
    } else if(req.url==="/edition"){res.end(JSON.stringify({content,executables}));}
    else if(req.url==="/reader.js"){res.setHeader("Content-Type","text/javascript");res.end(script);}
    else res.end('<script type="module" src="/reader.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const browser=spawn(process.env.OSCT_FACTORY_BROWSER,["--headless=new","--mute-audio","--disable-extensions",
    "--no-first-run","--user-data-dir="+profile,"http://127.0.0.1:"+server.address().port],{stdio:"ignore",windowsHide:true});
  let timer;
  try {
    const result=await Promise.race([observed,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("Candidate reader timed out")),20000);browser.once("error",reject);
    })]);
    assert.deepEqual(result.constructed?.sort(),["project-tone","sampler"],JSON.stringify(result));
    assert.equal(result.mediaHash,process.env.OSCT_TEST_MEDIA_SHA256);
    assert.equal(result.mediaUrl,process.env.OSCT_TEST_MEDIA_BASE+"/assets/content/a.wav");
    assert.equal(result.max,content.configuration.experience.id==="wide"?60:4);
  } finally {
    clearTimeout(timer);server.close();
    if(browser.pid && browser.exitCode===null){
      if(process.platform==="win32")execFileSync("taskkill",["/PID",String(browser.pid),"/T","/F"],{stdio:"ignore"});
      else browser.kill();
    }
    rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
  process.exit(0);
}
const {reenter,normalizeHistorySide,normalizeHistorical}=await load("scripts/src/sound-migration-reentry.mjs");
if(mode==="published-baseline"){
  const archive=JSON.parse(bytes);
  const {plan}=await load("scripts/src/sound-migration-plan.mjs");
  const report=plan(archive.configuration);
  assert.equal(report.placementCount,0);
  assert.deepEqual(report.conflicts,[]);
  assert.ok(archive.configuration.plugins.every(p=>!Object.keys(p.registered?.soundModules ?? {}).length));
  const content=normalizeHistorical(bytes,{id:archive.experience,archiveHash:hash(bytes),
    proof:{inventorySha256:report.inventorySha256},approved:{changes:[],removeDeclarations:[]},providers:[]});
  writeFileSync(authorityFile,JSON.stringify(content));process.exit(0);
}
const scratch=mkdtempSync(path.join(tmpdir(),"osct387-reentry-"));
const db=new DatabaseSync(path.join(scratch,"candidate.sqlite"));
async function verifyReentry() {
  db.exec("CREATE TABLE revisions(seq INTEGER PRIMARY KEY,book TEXT,kind TEXT,origin INTEGER REFERENCES revisions(seq),input TEXT,archive BLOB,payload TEXT)");
  const archive=JSON.parse(bytes), id=archive.experience;
  const rows=()=>db.prepare("SELECT * FROM revisions ORDER BY seq").all();
  const submit=(kind,expectedHead,authority,extra={})=>reenter(db,id,{kind,expectedHead,...extra},authority);
  if (mode==="blocked") {
    assert.throws(()=>submit("import",null,null,{bytes}),/provider/);
    assert.deepEqual(rows(),[]);
  } else {
    const authority=JSON.parse(readFileSync(authorityFile));
    const rowFile=path.join(path.dirname(authorityFile),"historical-row.json");
    const row=JSON.parse(readFileSync(rowFile));
    const transient={};
    for (const side of ["before_json","after_json"]) {
      const pin=authority.history[side];
      const normalize=(raw,p)=>normalizeHistorySide(raw,p,bytes,authority);
      assert.throws(()=>normalize(row[side]+" ",pin),/evidence mismatch/);
      transient[side]=JSON.stringify(normalize(row[side],pin));
    }
    writeFileSync(path.join(path.dirname(authorityFile),"transient-row.json"),JSON.stringify(transient));
    if (mode==="history-only") return;
    assert.equal(archive.configuration.experience.logic.sound.modules.voice.src,"/assets/content/a.wav");
    const original=submit("import",null,authority,{bytes});
    if(process.env.OSCT_TEST_RELEASE_PINS) writeFileSync(path.join(path.dirname(authorityFile),"http-content.json"),JSON.stringify(original));
    assert.deepEqual(original.sources,archive.sources.filter(source=>source.id.startsWith("project-")));
    const first=rows();
    assert.equal(first.length,1);
    assert.deepEqual(submit("import",1,authority,{bytes}),original);
    assert.deepEqual(rows(),first);
    assert.equal(original.configuration.version.schema,"candidate-387");
    const {plan}=await load("scripts/src/sound-migration-plan.mjs");
    for(const schema of ["6.11","6.12","7.0"]){
      const future=structuredClone(archive);future.configuration.version.schema=schema;
      const data=Buffer.from(JSON.stringify(future));
      const inventory=plan({...future.configuration,sources:future.sources},authority.proof);
      const exact={...authority,archiveHash:hash(data),proof:{...authority.proof,inventorySha256:inventory.inventorySha256}};
      assert.throws(()=>submit("import",1,exact,{bytes:data}),/unsupported-schema/);
      assert.deepEqual(rows(),first);
    }
    const ambiguous=structuredClone(authority);
    ambiguous.proof.claims.librarySampler.push(...ambiguous.proof.claims.librarySampler);
    assert.throws(()=>submit("import",1,ambiguous,{bytes}),/ambiguous-provider/);
    assert.deepEqual(rows(),first);
    const edited=structuredClone(archive);edited.configuration.experience.title="Second historical revision";
    const second=Buffer.from(JSON.stringify(edited)), next={...authority,archiveHash:hash(second)};
    const changed=submit("import",1,next,{bytes:second});
    assert.throws(()=>submit("restore",1,authority,{revision:1}),/Stale historical head/);
    assert.deepEqual(submit("restore",2,authority,{revision:1}),original);
    assert.deepEqual(submit("revert",3,next),changed);
    assert.deepEqual(rows().map(r=>r.origin),[null,null,1,2]);
    assert.deepEqual(rows()[0],first[0]);
    assert.deepEqual(Buffer.from(rows()[1].archive),second);
    const reopened=new DatabaseSync(path.join(scratch,"candidate.sqlite"),{readOnly:true});
    const content=JSON.parse(reopened.prepare("SELECT payload FROM revisions WHERE book=? AND seq=?").get(id,first[0].seq).payload);
    assert.deepEqual(content,original);
    reopened.close();
    assert.equal(content.assetsBase,process.env.OSCT_TEST_MEDIA_BASE);
    delete content.sources; // The reader receives compiled providers. Editable sources stay in the revision.
    const executables=Object.fromEntries(content.providers.map(p=>[p.codeHash,readFileSync(path.join(artifacts,p.codeHash)).toString("base64")]));
    const publication=path.join(scratch,"published.json");
    writeFileSync(publication,JSON.stringify({content,executables}));
    execFileSync(process.execPath,[import.meta.filename,"reader",publication],{stdio:"inherit"});
  }
}
try {
  await verifyReentry();
  assert.deepEqual(readFileSync(input),bytes);
} finally {
  db.close();
  rmSync(scratch,{recursive:true,force:true});
}
