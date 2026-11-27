// Run against real Web Audio nodes. Drive the graph while offline rendering is parked at a quantum boundary.
export async function play(engine, sampler, tick, profileIndex, registrationFor) {
  const rate=8000, stop=tick.bufferStopSeconds[profileIndex], threshold=tick.releaseThresholdSeconds[profileIndex];
  const ctx=new OfflineAudioContext(2,Math.ceil((stop+.15)*rate),rate);
  const media=ctx.createBuffer(1,90*rate,rate);
  media.getChannelData(0).fill(.25);
  const merge=ctx.createChannelMerger(2);
  merge.connect(ctx.destination);
  const mix=ctx.createGain();
  mix.connect(merge,0,0);
  const releases=[];
  const context=new Proxy(ctx,{get(target,key){
    if(key==="state")return "running";
    if(key==="destination")return mix;
    if(key==="createBufferSource")return ()=>{
      const source=ctx.createBufferSource();
      source.connect(merge,0,1); // independent raw source tap, free of the master limiter's lookahead
      return source;
    };
    if(key==="createGain")return ()=>{
      const gain=ctx.createGain(), param=gain.gain;
      const schedule=param.setTargetAtTime.bind(param);
      param.setTargetAtTime=(value,at,tau)=>{
        if(value===0 && Math.abs(tau-.03)<1e-8)releases.push(at);
        return schedule(value,at,tau);
      };
      return gain;
    };
    const v=Reflect.get(target,key,target);
    return typeof v==="function"?v.bind(target):v;
  }});
  const modules={voice:sampler};
  const links=[{from:{at:"voice",item:"out"},to:{at:"master",item:"in"}}];
  for(const [n,value] of tick.inputs.entries()){
    const at="macro"+n;
    modules[at]={module:"macro",values:{value}};
    links.push({from:{at,item:"out"},to:{at:"voice",item:"length"},...(tick.rangeSeconds && {range:tick.rangeSeconds})});
  }
  const graph=engine.applySound(JSON.parse(JSON.stringify({modules,links})),{context,sample:async()=>media,registrationFor});
  await Promise.resolve();await Promise.resolve();
  graph.tick(0);graph.tick(0);
  const actual=graph.live.get("voice").values.length;
  if(Math.abs(actual-tick.expectedSeconds[profileIndex])>1e-7)throw Error("control "+actual+" expected "+tick.expectedSeconds[profileIndex]);
  graph.fire("voice","trigger");
  const quantum=128/rate;
  const first=(Math.floor(threshold/quantum)+1)*quantum;
  const before=ctx.suspend(first-quantum+.000001);
  const after=ctx.suspend(first+.000001);
  const rendered=ctx.startRendering();
  await before;graph.tick(ctx.currentTime);const previous=ctx.currentTime;await ctx.resume();
  await after;graph.tick(ctx.currentTime-previous);await ctx.resume();
  const result=await rendered;
  let last=-1, mixed=false;
  const tap=result.getChannelData(1),output=result.getChannelData(0);
  for(let n=0;n<tap.length;n++){if(Math.abs(tap[n])>.001)last=n;if(Math.abs(output[n])>.001)mixed=true;}
  if (tick.inputs.length===2) {
    // Keep the same inlets and voices alive across saturation and recovery.
    graph.tune("macro0",{value:.1});graph.tune("macro1",{value:0});
    graph.tick(0);graph.tick(0);
    const recovered=graph.live.get("voice").values.length;
    if(Math.abs(recovered-(profileIndex===2?7.795:2.195))>1e-7)throw Error("Expected recovery on the existing graph, got "+recovered);
  }
  graph.dispose();
  if(!mixed || !releases.length || releases[0]<threshold-1e-8 || releases[0]>threshold+quantum+.00001 ||
     Math.abs((last+1)/rate-stop)>1.01/rate)throw Error(JSON.stringify({actual,threshold,stop,releases,last:last/rate,mixed}));
  return {actual,release:releases[0],stop:(last+1)/rate};
}
