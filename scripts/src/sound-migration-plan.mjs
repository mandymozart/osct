import {createHash} from "node:crypto";
import {convertPlacement} from "../../shared/migration/sound-provider.ts";
import catalog from "../../shared/migration/provider-revisions.json";
import factory from "../../server/api/src/factory/osct/manifest.json";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const compare = (a,b) => Buffer.compare(Buffer.from(a),Buffer.from(b));
const keys = value => Object.keys(value).sort(compare);
const core = new Set(["macro","stick","video","follower","vca","bus","master"]);
const segment = id => id.replaceAll("~","~0").replaceAll("/","~1");
export function stable(value) {
  if (Array.isArray(value)) return "["+value.map(stable).join(",")+"]";
  if (value && typeof value==="object") return "{"+keys(value).map(key=>JSON.stringify(key)+":"+stable(value[key])).join(",")+"}";
  if(Number.isInteger(value) && !Number.isSafeInteger(value)) throw Error("Integer exceeds portable precision");
  return JSON.stringify(value);
}

function fingerprint(files) {
  const byName=new Map();
  for (const {name,text} of files) {
    if (typeof name!=="string" || typeof text!=="string" || byName.has(name)) throw Error("Invalid or duplicate plugin file");
    byName.set(name,text);
  }
  const raw=Object.create(null), framed=createHash("sha256");
  let entryLfSha256=null;
  for (const name of [...byName.keys()].sort(compare)) {
    const text=byName.get(name), lf=text.replaceAll("\r\n","\n");
    raw[name]=hash(text);
    if (name==="index.ts") entryLfSha256=hash(lf);
    for (const bytes of [Buffer.from(name),Buffer.from(lf)]) {
      const size=Buffer.alloc(4);size.writeUInt32BE(bytes.length);framed.update(size).update(bytes);
    }
  }
  return {raw,canonical:framed.digest("hex"),entryLfSha256};
}

function placements(book) {
  const rows=Object.create(null);
  function modules(owner,path) {
    for (const [id,module] of Object.entries(owner.logic?.sound?.modules ?? {})) rows[path+"/logic/sound/modules/"+segment(id)]=module;
  }
  function entity(node,path) {
    node?.components?.forEach((component,i)=>{if(component.type==="sound")rows[path+"/components/"+i]=component;});
    node?.children?.forEach((child,i)=>entity(child,path+"/children/"+i));
  }
  modules(book.experience,"/experience");
  for(const scene of book.scenes ?? [])modules(scene,"/scenes/"+segment(scene.id));
  for(const entry of book.entries ?? [])entity(entry.target?.entity,"/entries/"+segment(entry.id)+"/target/entity");
  for(const [ref,node] of Object.entries(book.entities ?? {}))entity(node,"/entities/"+segment(ref));
  return rows;
}

function refuse(reason){throw Error(reason);}
function recovered(before,claim,proof,files,declared) {
  const type=before.module, id=claim.id, plugin=declared[id];
  const tuple=proof.recovery?.[id], spec=plugin?.registered?.soundModules?.[type];
  const origin=plugin?.src;
  if (files[id] || !origin || !spec || !tuple || tuple.origin!==origin || tuple.type!==type || tuple.bundle!=="osct" ||
      hash(stable(spec))!==tuple.interfaceSha256) refuse("quarantine-compiled-provider");
  for (const [base64,digest] of [[proof.executables?.[origin],tuple.executableSha256],
    [proof.sourceArtifacts?.[tuple.canonicalArtifactSourceSha256],tuple.canonicalArtifactSourceSha256]]) {
    if (typeof base64 !== "string" || !base64.length) refuse("quarantine-compiled-provider");
    const bytes = Buffer.from(base64,"base64");
    if (bytes.toString("base64") !== base64 || hash(bytes) !== digest) refuse("quarantine-compiled-provider");
  }
  const revision=catalog[tuple.canonicalArtifactSourceSha256];
  if(revision?.registeredType===type && revision.item===tuple.item && typeof tuple.version==="string" && tuple.version.length) {
    return convertPlacement(before,{type,ownershipEvidence:"verified-original",rawSha256:tuple.canonicalArtifactSourceSha256});
  }
  const item=factory.plugins.find(p=>p.id===tuple.item && p.type===type);
  if(!item || factory.version!==tuple.version || item.sourceSha256!==tuple.canonicalArtifactSourceSha256 ||
     item.codeSha256!==tuple.executableSha256 || stable(item.spec)!==stable(spec))refuse("quarantine-compiled-provider");
  return {...before,providerRef:{kind:"factory",bundle:"osct",item:item.id}};
}

export function plan(book,proof) {
  const files=Object.create(null), canonical=Object.create(null), declared=Object.create(null);
  for(const source of book.sources ?? []) {
    if(files[source.id])throw Error("Duplicate source ID");
    files[source.id]=fingerprint(source.files);canonical[source.id]=files[source.id].canonical;
  }
  for(const plugin of book.plugins ?? []) {
    if(declared[plugin.id])throw Error("Duplicate declaration ID");
    declared[plugin.id]=plugin;
  }
  for(const parent of proof?.declarations ?? []) {
    for(const [k,v] of Object.entries(declared[parent.id] ?? {})){
      if(stable(v)!==stable(parent[k]))throw Error("Conflicting parent declaration: "+parent.id);
    }
    declared[parent.id]=parent;
  }
  const places=placements(book), schema=book.version.schema, experience=book.experience.id;
  const inventorySha256=hash(stable({book:experience,schema,placements:places,sources:canonical,declarations:declared}));
  const report={scope:"active-sound-placements",experience,schema,inventorySha256,files,changes:[],conflicts:[],placementCount:keys(places).length};
  if(!/^(?:[1-5]\.\d+|6\.(?:[0-9]|10))$/.test(schema))report.conflicts.push({path:"/version/schema",reason:"unsupported-schema"});
  else if(proof && proof.inventorySha256!==inventorySha256)report.conflicts.push({path:"/",reason:"stale-parent-inventory"});
  else for(const path of keys(places)){
    const before=places[path],type=before?.module ?? null;
    const claims=proof?.claims?.[type] ?? [];
    const owners=Object.values(declared).filter(plugin=>Object.hasOwn(plugin.registered?.soundModules ?? {},type)).map(p=>p.id);
    try {
      if(before && (Object.hasOwn(before,"providerRef") || Object.hasOwn(before,"compatProfile")))refuse("unexpected-candidate-placement");
      if(!claims.length && !owners.length && core.has(type))continue;
      if(typeof type!=="string")refuse("missing-module-type");
      if(!claims.length && owners.length===1 && !files[owners[0]])refuse("quarantine-compiled-provider");
      if(owners.length>1 || claims.length>1)refuse("ambiguous-provider");
      if(!claims.length)refuse("missing-provider-evidence");
      const claim=claims[0],id=claim.id;
      if(owners.some(owner=>owner!==id))refuse("conflicting-declared-provider");
      let after;
      if(claim.kind==="historical-engine" && !id && ["lfo","sampler"].includes(type)){
        after=convertPlacement(before,{type,provider:"historical-engine"});
      }else if(["factory-source","project"].includes(claim.kind)){
        if(!files[id] || files[id].canonical!==claim.canonical)refuse("source-fingerprint-mismatch");
        if(claim.kind==="project")after=convertPlacement(before,{type,ownershipEvidence:"project-owned",projectId:id});
        else {
          if(catalog[claim.sourceSha256]?.registeredType!==type || keys(files[id].raw).length!==1 ||
             files[id].entryLfSha256!==claim.sourceSha256)refuse("unverified-factory-revision");
          after=convertPlacement(before,{type,ownershipEvidence:"verified-original",rawSha256:claim.sourceSha256});
        }
      }else if(claim.kind==="compiled-only")after=recovered(before,claim,proof,files,declared);
      else refuse("unverified-provider");
      report.changes.push({path,before,after});
    }catch(error){report.conflicts.push({path,type,reason:error.message});}
  }
  report.status=report.conflicts.length?"blocked":"ready";
  return report;
}
