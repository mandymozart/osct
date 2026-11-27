import { expect, it } from "vitest";
import { assignReceipt, assignedLeaf, draftLink, restoreAssignLinks } from "../assign-session";
import { editAssignRoute, type AssignRoute } from "../assign-route";
import type { SoundData, SoundLink } from "@shared/types/sound";

it("round-trips only canonical depth data and restores session IDs only for the recognised save",()=>{
  const route=(id:string,source:string,item:string):AssignRoute=>({routeId:id,from:{at:source,item:"out"},to:{at:"claw",item},depth:.25});
  const a=route("a1","A","pitch"),ordinary:SoundLink={...draftLink(a),depth:.4,curve:"linear"};
  const graph:SoundData={modules:{claw:{module:"sampler",values:{pitch:3}}},links:[ordinary,a,route("a2","A","pan"),route("a3","A","volume"),route("b","B","pitch")]};
  const changed=editAssignRoute("lab",graph.links,{owner:"lab",routeId:"a1"},-.25);
  const receipt=assignReceipt(changed);
  const reopened=JSON.parse(JSON.stringify({...graph,links:changed.map(draftLink)}));
  expect(reopened.links).toEqual([ordinary,{...draftLink(a),depth:-.25},...graph.links.slice(2).map(draftLink)]);
  expect(reopened.modules).toEqual(graph.modules);
  const restored=restoreAssignLinks(reopened,receipt);
  expect(assignedLeaf(restored,ordinary)?.routeId).toBe("a1");
  expect(editAssignRoute("lab",restored.links,{owner:"lab",routeId:"a1"},null).map(draftLink))
    .toEqual([ordinary,...graph.links.slice(2).map(draftLink)]);
  expect(restoreAssignLinks(reopened)).toBe(reopened);
  const unrelated={...reopened,links:[...reopened.links].reverse()};
  expect(restoreAssignLinks(unrelated,receipt)).toBe(unrelated);
});
