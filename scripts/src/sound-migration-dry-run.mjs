import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const [folder, parentFile, proof] = process.argv.slice(2);
if (!folder || !parentFile) throw Error("Expected --export FILE [PROOF] or FOLDER PARENT [PROOF]");
const root = fileURLToPath(new URL("../../",import.meta.url));
const require = createRequire(path.join(process.env.OSCT_TEST_DEPENDENCIES || root,"scripts/package.json"));
const yaml = require("js-yaml");
const read = file => readFileSync(file,"utf8");
const docs = (sub,file) => {
  const dir = path.join(folder,sub);
  if (!existsSync(dir)) return [];
  return readdirSync(dir,{withFileTypes:true}).filter(entry=>entry.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name))
    .map(entry=>[entry.name,yaml.load(read(path.join(dir,entry.name,file)))]);
};
function folderBook(){
  const sources = [];
  const pluginDir=path.join(folder,"plugins");
  if (existsSync(pluginDir)) for (const entry of readdirSync(pluginDir,{withFileTypes:true})) {
    if (!entry.isDirectory()) continue;
    const dir=path.join(pluginDir,entry.name);
    const files=readdirSync(dir).filter(file=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}\.(?:ts|glsl|frag|vert|wgsl)$/.test(file))
      .map(name=>({name,text:read(path.join(dir,name))}));
    sources.push({id:entry.name,files});
  }
  const parent=JSON.parse(read(parentFile));
  const config=parent.configuration ?? parent;
  const experience=yaml.load(read(path.join(folder,"experience.yaml")));
  if (experience.id !== config.experience.id) throw Error("Parent experience ID mismatch");
  const book={experience,version:config.version,plugins:config.plugins ?? [],sources,
    scenes:docs("scenes","scene.yaml").map(([id,row])=>({...row,id})),
    entries:docs("entries","entry.yaml").map(([id,row])=>({...row,id})),
    entities:Object.fromEntries(docs("entities","entity.yaml"))};
  // The archive records the original immutable URL for each portable asset path.
  const record=path.join(folder,"export.json");
  if(existsSync(record)){
    const archive=JSON.parse(read(record));
    if(archive.experience!==experience.id || (parent.build && archive.build!==parent.build)) throw Error("Archive parent mismatch");
    const urls=new Map(archive.files.map(file=>["/assets/content/"+file.path,file.url]));
    function addresses(value){
      if(typeof value==="string")return urls.get(value) ?? value;
      if(Array.isArray(value))return value.map(addresses);
      if(value && typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,addresses(v)]));
      return value;
    }
    for(const key of ["experience","entries","entities","scenes"])book[key]=addresses(book[key]);
  }
  return book;
}
const input=folder==="--export" ? JSON.parse(read(parentFile)) : folderBook();
const book=input.configuration ? {...input.configuration,sources:input.sources ?? []} : input;
// Bundle the same typed placement resolver used by the candidate graph without writing generated files.
const esbuild=require("esbuild");
const built=await esbuild.build({entryPoints:[path.join(root,"scripts/src/sound-migration-plan.mjs")],bundle:true,
  platform:"node",format:"esm",write:false});
const {plan,stable}=await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].contents).toString("base64"));
const report=plan(book,proof ? JSON.parse(read(proof)) : null);
process.stdout.write(stable(report)+"\n");
process.exitCode=report.status==="blocked" ? 2 : 0;
