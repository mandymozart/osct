import { applySound } from "../../../engine/src/audio/sound";
import { candidateRegistrations } from "../../../engine/src/audio/candidate-registrations";

async function openPublication() {
  const {content,executables}=await (await fetch("/edition")).json();
  const installed=new Map(), projects=new Map(), constructed=[];
  for (const provider of content.providers) {
    const bytes=Uint8Array.from(atob(executables[provider.codeHash]),c=>c.charCodeAt(0));
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    if (hash!==provider.codeHash) throw Error("Publication executable digest mismatch");
    const url=URL.createObjectURL(new Blob([bytes],{type:"text/javascript"}));
    try {
      const plugin=await import(url);
      plugin.register({log(){},registerSoundModule(type,spec,create){
        const factory=args=>{constructed.push(provider.id);return create(args);};
        if(provider.owner.kind==="factory") installed.set(type,{identity:{...provider.owner,runtimeType:type},spec,factory});
        else projects.set(type,{owner:provider.id,spec,factory});
      }});
    } finally {URL.revokeObjectURL(url);}
  }
  const lookup=candidateRegistrations(installed,projects);
  const sound=content.configuration.experience.logic.sound;
  const max=lookup("voice",sound.modules.voice).spec.interface.length.max;
  const context=new OfflineAudioContext(2,512,8000);
  let pending,mediaHash,mediaUrl;
  const sample=src=>{
    mediaUrl=src.startsWith("/assets/content/") ? content.assetsBase+src : src;
    pending=(async()=>{
      const response=await fetch(mediaUrl);
      if (!response.ok) throw Error("Sample fetch failed "+response.status);
      const bytes=await response.arrayBuffer();
      mediaHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      return context.decodeAudioData(bytes);
    })();
    return pending;
  };
  const graph=applySound(sound,{context,registrationFor:lookup,sample});
  const decoded=await pending;
  if (!decoded || decoded.length!==512 || Math.abs(decoded.getChannelData(0)[256]-0.25)>1/32768) throw Error("Pinned sample PCM mismatch "+[mediaUrl,decoded?.length,decoded?.getChannelData(0)[256]]);
  graph.tick(0);
  await context.startRendering();
  graph.dispose();
  return {max,constructed,mediaHash,mediaUrl};
}
openPublication().then(result=>fetch("/result",{method:"POST",body:JSON.stringify(result)}))
  .catch(error=>fetch("/result",{method:"POST",body:JSON.stringify({error:String(error)})}));
