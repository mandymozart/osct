import {loadGameConfiguration,getConfigVersion,getScenes,getSkippedFeatures,getPlugins,getTargets,getExperience,contentUrl} from "../../../engine/src/content/game-config";
import {candidateRegistrations} from "../../../engine/src/audio/candidate-registrations";
import {loadPlugins} from "../../../engine/src/scene/plugins";
import bundle from "../../../server/api/src/factory/osct/manifest.json";
import {applySound,pluginSoundFactories} from "../../../engine/src/audio/sound";

const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
async function readEdition(){
  const {book,media}=await (await fetch("/case")).json();
  const error=await loadGameConfiguration({baseUrl:location.origin+"/api/content/local/"+book});
  if(error || getSkippedFeatures().length) throw Error(JSON.stringify({error,skipped:getSkippedFeatures()}));
  const scenes=getScenes(), plugins=getPlugins();
  const evidence={book:getExperience().id,schema:getConfigVersion().schema,scenes:scenes.length,plugins:plugins.length};
  if(media){
    const failures=[], loaded=[];
    const previous=console.error;
    try {
      console.error=(...args)=>{failures.push(args.join(" "));previous.apply(console,args);};
      await loadPlugins(plugins,async url=>{
        const module=await import("/published-plugin?url="+encodeURIComponent(url));
        return {...module,register(api){module.register(api);loaded.push(url);}};
      });
    } finally {console.error=previous;}
    if(failures.length || loaded.length!==plugins.length) throw Error("Published plugin startup: "+failures.join("; ")+" / "+loaded.length);

    const target=scenes.flatMap(scene=>getTargets(scene.id)).find(t=>t.imageSrc===media.url);
    if(!target)throw Error("Pinned image absent from reader");
    const response=await fetch("/mirror?url="+encodeURIComponent(target.imageSrc));
    const bytes=await response.arrayBuffer(), bitmap=await createImageBitmap(new Blob([bytes]));
    if(!bitmap.width || !bitmap.height)throw Error("Empty target image");
    bitmap.close();return {...evidence,media:await digest(bytes)};
  }
  const installed=new Map(), projects=new Map(), hashes=new Map();
  await loadPlugins(plugins,async url=>{
    const response=await fetch(url);
    if(!response.ok)throw Error("Executable fetch failed: "+response.status);
    hashes.set(url,await digest(await response.arrayBuffer()));
    return import(url);
  });
  for(const p of plugins){
    const original=bundle.plugins.find(item=>item.id===p.id);
    if(original && original.codeSha256!==hashes.get(p.src))throw Error("Factory executable mismatch: "+p.id);
    for(const type of Object.keys(p.registered?.soundModules ?? {})){
      const registration=pluginSoundFactories.get(type);
      if(registration?.owner!==p.id)throw Error("Cold registration owner mismatch: "+p.id);
      if(original){
        if(original.type!==type)throw Error("Factory registration mismatch: "+type);
        installed.set(type,{...registration,identity:{bundle:bundle.id,item:original.id,runtimeType:type}});
      } else projects.set(type,registration);
    }
  }
  const graphData=getExperience().logic.sound, lookup=candidateRegistrations(installed,projects);
  const context=new OfflineAudioContext(1,512,8000);
  let fetched;
  const sample=url=>(fetched=(async()=>{
    const response=await fetch(contentUrl(url));const bytes=await response.arrayBuffer();
    evidence.media=await digest(bytes);
    return context.decodeAudioData(bytes);
  })());
  const graph=applySound(graphData,{context,sample,registrationFor:lookup});
  const decoded=await fetched;
  if(decoded.length!==512 || Math.abs(decoded.getChannelData(0)[256]-.25)>1/32768)throw Error("Wrong decoded sample");
  evidence.range=lookup("voice",graphData.modules.voice).spec.interface.length.max;
  evidence.length=graphData.modules.voice.values.length;
  graph.tick(0);await context.startRendering();graph.dispose();return evidence;
}
readEdition().then(result=>fetch("/result",{method:"POST",body:JSON.stringify(result)}))
  .catch(error=>fetch("/result",{method:"POST",body:JSON.stringify({error:String(error)})}));
