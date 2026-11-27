// Compile only the three repository-owned package entries. The manifest pins both the inputs and emitted bytes.
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const dir=process.argv[2];
const deps=process.env.OSCT_TEST_DEPENDENCIES || root;
const require=createRequire(path.join(deps,"editor/package.json"));
const esbuild=createRequire(path.join(deps,"scripts/package.json"))("esbuild");
const {code}=esbuild.transformSync(readFileSync(path.join(root,"editor/src/lib/plugins/compile.ts"),"utf8"),{loader:"ts",format:"cjs"});
const compiler={exports:{}};
new Function("module","exports","require",code.replace('import("sucrase")','Promise.resolve(require("sucrase"))'))(compiler,compiler.exports,require);
const sha=data=>createHash("sha256").update(data).digest("hex");
const packageDir=path.join(root,"server/api/src/factory/osct");
const manifest=readFileSync(path.join(packageDir,"manifest.json"));
const bundle=JSON.parse(manifest);
mkdirSync(dir,{recursive:true});
function artifact(bytes){
  const hash=sha(bytes);
  const dest=path.join(dir,hash);
  try{writeFileSync(dest,bytes,{flag:"wx"})}catch(e){if(e.code!=="EEXIST")throw e;assert.equal(sha(readFileSync(dest)),hash)}
  return hash;
}
const items=[];
for(const item of bundle.plugins){
  const source=readFileSync(path.join(packageDir,item.entry));
  assert.equal(artifact(source),item.sourceSha256);
  const compiled=await compiler.exports.transpilePlugin(source.toString("utf8"),item.id);
  assert.equal(artifact(compiled.code),item.codeSha256);
  const registrations={};
  const mod=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
  mod.register({registerSoundModule(type,spec,factory){
    assert.equal(typeof factory,"function"); assert.ok(!Object.hasOwn(registrations,type));registrations[type]=spec;
  }});
  assert.deepEqual(registrations,{[item.type]:item.spec});
  const files=[{name:"index.ts",text:source.toString("utf8")}];
  items.push({id:item.id,type:item.type,source:item.sourceSha256,code:item.codeSha256,interface:sha(JSON.stringify(item.spec)),
    receipt:{sourceRevision:sha(JSON.stringify(files)),codeHash:item.codeSha256,soundModules:registrations}});
}
const historical={};
for (const [rev,id,type] of [
  ["1dcf903c","sampler","librarySampler"],["bd7bf90f","sampler","librarySampler"],
  ["0e9c236d","sampler","librarySampler"],["1dcf903c","lfo","libraryLfo"],
  ["0e9c236d","voice-sidechain","voiceSidechain"]
]){
  const source=execFileSync("git",["show",rev+":fixtures/sound-lab/plugins/"+id+"/index.ts"],{cwd:root});
  const build=await compiler.exports.transpilePlugin(source.toString("utf8"),id);
  const registrations={};
  (await import("data:text/javascript;base64,"+Buffer.from(build.code).toString("base64"))).register({
    registerSoundModule(name,spec){registrations[name]=spec;}
  });
  assert.ok(registrations[type]);
  historical[artifact(source)]={code:artifact(build.code),spec:registrations[type]};
}
const revision=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();
const result={historical,manifest:artifact(manifest),revision,compiler:"sucrase@"+require("sucrase/package.json").version,
  pluginApi:readFileSync(path.join(root,"shared/types/plugins.ts"),"utf8").match(/export const PLUGIN_API_VERSION = "([^"]+)"/)[1],items};
const packageKey=artifact(JSON.stringify(result));
if (process.argv[3]) {
  // Test-owned visual provider. A successful run with no sound registrations is positive evidence for this revision.
  const specimens=[
    ["project-visual","export const register = api => { api.log('visual'); };\r\n",process.argv[3]],
    ["project-tone","export const register = api => { api.log('visual'); };\r\n",process.argv[3]+".empty"],
    ["project-tone","export const register = api => { api.registerSoundModule('samplerCopy1',{description:'Project tone',interface:{}},()=>({dispose(){}})); };\r\n",process.argv[3]+".tone"]
  ];
  for(const [id,text,filename] of specimens){
  const files=[{name:"index.ts",text}];
  const build=await compiler.exports.transpilePlugin(text,id);
  const soundModules={};
  (await import("data:text/javascript;base64,"+Buffer.from(build.code).toString("base64"))).register({
    log(){},registerSoundModule(type,spec){soundModules[type]=spec;}
  });
  const canonical=createHash("sha256");
  for(const part of ["index.ts",text.replaceAll("\r\n","\n")]){
    const n=Buffer.alloc(4);n.writeUInt32BE(Buffer.byteLength(part));canonical.update(n).update(part);
  }
  const pin={candidatePackage:packageKey,id,canonical:canonical.digest("hex"),sourceRevision:sha(JSON.stringify(files)),
    codeHash:artifact(build.code),soundModules};
  writeFileSync(filename,JSON.stringify({id,text,canonical:pin.canonical,receiptArtifact:artifact(JSON.stringify(pin))}));
  }
}
console.log(packageKey);
