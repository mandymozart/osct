import manifest from "../../../server/api/src/factory/osct/manifest.json";
import { candidateRegistrations } from "../../../engine/src/audio/candidate-registrations";
import { pluginSoundFactories } from "../../../engine/src/audio/sound";

const equal=(a,b)=>{
  if(a===b)return true;
  if(!a || !b || typeof a!=="object" || typeof b!=="object" || Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]));
};
const originals=new Map(manifest.plugins.map(p=>[p.id,p]));
const reserved=new Set(["lfo","sampler"]);
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");

function aliasesFor(plugins){
  const used=new Set(plugins.flatMap(p=>Object.keys(p.registered?.soundModules ?? {}))),aliases=new Map();
  for(const type of reserved){
    let name="candidate"+type[0].toUpperCase()+type.slice(1);
    while(used.has(name))name+="1";
    aliases.set(type,name);used.add(name);
  }
  return aliases;
}
async function verified(p,url){
  const item=originals.get(p.id);
  if(!item || !equal(p.registered?.soundModules,{[item.type]:item.spec}))throw Error("Unverified factory Interface: "+p.id);
  const res=await fetch(url);
  if(!res.ok)throw Error("Missing factory executable: "+p.id);
  const bytes=await res.arrayBuffer();
  if(await digest(bytes)!==item.codeSha256)throw Error("Unverified factory executable: "+p.id);
  return bytes;
}

// The ordinary schema guard still rejects every reserved plugin registration. Its private input view
// renames only proven factory declarations and their proven placements. The published book stays intact.
export async function validationView(raw,base){
  if(raw.version.schema!=="candidate-387")return raw;
  const copy=structuredClone(raw),plugins=copy.plugins ?? [],aliases=aliasesFor(plugins),owners=new Map();
  for(const p of plugins){
    const specs=p.registered?.soundModules ?? {};
    if(originals.has(p.id))await verified(p,p.src.startsWith("/assets/content/")?base+p.src:p.src);
    for(const [type,spec] of Object.entries(specs)){
      const item=originals.get(p.id);
      if(owners.has(type) || (reserved.has(type)&&item?.type!==type))throw Error("Wrong sound provider: "+type);
      owners.set(type,p.id);
      if(reserved.has(type)){delete specs[type];specs[aliases.get(type)]=spec;}
    }
  }
  function check(p){
    const type=p.module,owner=owners.get(type),ref=p.providerRef;
    if(!ref && !owner && ["macro","stick","video","follower","vca","bus","master"].includes(type))return;
    const item=originals.get(owner);
    if(!owner || (item ? ref?.kind!=="factory" || ref.bundle!==manifest.id || ref.item!==item.id :
      ref?.kind!=="project" || ref.id!==owner))throw Error("Wrong placement provider: "+type);
    if("compatProfile" in p && !(item?.id==="sampler" && p.compatProfile==="sampler-v1-4s"))throw Error("Wrong sampler profile");
    if(reserved.has(type))p.module=aliases.get(type);
  }
  function node(n){for(const c of n?.components ?? [])if(c.type==="sound")check(c);for(const child of n?.children ?? [])node(child);}
  for(const scope of [copy.experience,...copy.scenes])for(const p of Object.values(scope.logic?.sound?.modules ?? {}))check(p);
  for(const n of Object.values(copy.entities ?? {}))node(n);
  for(const entry of copy.entries)node(entry.target?.entity);
  return copy;
}

export function runtimeProviders(schema,plugins){
  if(schema!=="candidate-387")return {importer:url=>import(url),lookup:()=>undefined};
  const aliases=aliasesFor(plugins);
  return {
    async importer(url){
      const p=plugins.find(p=>p.src===url);
      const item=originals.get(p?.id);
      if(!item)return import(url);
      const blob=URL.createObjectURL(new Blob([await verified(p,url)],{type:"text/javascript"}));
      try {
        const mod=await import(blob);
        return {register(api){mod.register({...api,registerSoundModule(type,spec,create){
          if(type!==item.type || !equal(spec,item.spec))throw Error("Unexpected factory registration: "+type);
          api.registerSoundModule(aliases.get(type) ?? type,spec,create);
        }});}};
      } finally {URL.revokeObjectURL(blob);}
    },
    lookup(){
      const installed=new Map(),projects=new Map();
      for(const p of plugins)for(const type of Object.keys(p.registered?.soundModules ?? {})){
        const item=originals.get(p.id);
        const registration=pluginSoundFactories.get(item ? aliases.get(type) ?? type : type);
        if(registration?.owner!==p.id)throw Error("Wrong runtime owner: "+type);
        if(item)installed.set(type,{...registration,identity:{bundle:manifest.id,item:item.id,runtimeType:type}});
        else projects.set(type,registration);
      }
      return candidateRegistrations(installed,projects);
    }
  };
}
