import { expect, it, vi } from "vitest";
import { impulseLoader } from "../impulse-loader";

it("rejects changed delivery bytes before decode and shares the verified stereo prefix on retry", async () => {
  const bytes = new Uint8Array([1,2,3]).buffer;
  const asset = { url:"/edition-a/high.mp3", sha256:"039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81" };
  const read = vi.fn().mockResolvedValueOnce(new ArrayBuffer(1)).mockResolvedValue(bytes);
  const channels=[new Float32Array([0,1,0,0]),new Float32Array([0,0,-.5,0])];
  const buffer={numberOfChannels:2,length:4,sampleRate:1000,getChannelData:(c:number)=>channels[c]};
  const copyToChannel=vi.fn();
  const context={decodeAudioData:vi.fn().mockResolvedValue(buffer),createBuffer:vi.fn(()=>({copyToChannel}))};
  const get=impulseLoader(context as unknown as BaseAudioContext,read);
  await expect(get(asset,0)).rejects.toThrow("SHA-256 mismatch");
  expect(context.decodeAudioData).not.toHaveBeenCalled();
  const [full,prefix]=await Promise.all([get(asset,0),get(asset,.002)]);
  expect(full).toBe(buffer);
  expect(await get(asset,.0021)).toBe(prefix);
  expect(read.mock.calls).toEqual([[asset.url],[asset.url]]);
  expect(context.decodeAudioData).toHaveBeenCalledTimes(1);
  expect(copyToChannel.mock.calls.map(([data,c])=>[c,Array.from(data)])).toEqual([[0,[0,1]],[1,[0,0]]]);
});
