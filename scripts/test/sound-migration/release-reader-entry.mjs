import {loadGameConfiguration,getConfigVersion,getScenes,getSkippedFeatures,getPlugins,getTargets,getExperience,contentUrl} from "../../../engine/src/content/game-config";
import {soundSpecProblems} from "../../../shared/types/sound";
import {validationView,runtimeProviders} from "./candidate-reader-adapter.mjs";
import {loadPlugins} from "../../../engine/src/scene/plugins";
import {applySound} from "../../../engine/src/audio/sound";

const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
async function readEdition(){
  const {book,media,legacyWav}=await (await fetch("/case")).json();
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
  if(legacyWav){
    const context=new OfflineAudioContext(2,8000,8000);
    const nodes=new Map();
    function collect(n,at){
      for(const c of n?.components ?? [])if(c.type==="sound")nodes.set(at,c);
      for(const [i,child] of (n?.children ?? []).entries())collect(child,at+"/"+i);
    }
    const target=getTargets(scenes[0].id)[0];collect(target.entity,target.id);
    let pending;
    const sample=url=>(pending=(async()=>{
      const bytes=await (await fetch(contentUrl(url))).arrayBuffer();
      evidence.media=await digest(bytes);return context.decodeAudioData(bytes);
    })());
    // Offline rendering starts after inputs are scheduled. Use the same running clock view as the paired historical renders.
    const clock=new Proxy(context,{get(target,key){
      if(key==="state")return "running";
      const v=Reflect.get(target,key,target);return typeof v==="function"?v.bind(target):v;
    }});
    const runtime=runtimeProviders(getConfigVersion().schema,plugins);
    const graph=applySound(scenes[0].logic.sound,{context:clock,nodes,page:true,sample,registrationFor:runtime.lookup()});
    await pending;await Promise.resolve();
    evidence.length=graph.base("screen/2","length");graph.tick(0);graph.fire("screen/2","trigger");
    const rendered=await context.startRendering();graph.dispose();
    return {...evidence,peak:Math.max(...rendered.getChannelData(0).map(Math.abs))};
  }
  const runtime=runtimeProviders(getConfigVersion().schema,plugins);
  // Same Interface under another owner; right owner with wrong bytes; right bytes with changed Interface.
  const sampler=plugins.find(p=>p.id==="sampler");
  if(!soundSpecProblems("sampler",sampler.registered.soundModules.sampler).length)throw Error("Ordinary reserved guard bypassed");
  for(const change of [p=>p.id="project",p=>p.src=plugins.find(other=>other.id==="lfo").src,
    p=>p.registered.soundModules.sampler.interface.length.max=4]){
    const altered=structuredClone(sampler);change(altered);
    let refused=false;
    try{await validationView({version:{schema:"candidate-387"},plugins:[altered],experience:{},scenes:[],entries:[]},"");}
    catch{refused=true;}
    if(!refused)throw Error("Unverified reserved Interface accepted");
  }
  await loadPlugins(plugins,runtime.importer);
  const graphData=getExperience().logic.sound, lookup=runtime.lookup();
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
