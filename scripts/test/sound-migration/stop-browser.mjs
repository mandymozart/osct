import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

// Windows can report that a descendant already exited even when taskkill stopped the owned browser.
// Judge teardown by the observed child exit before removing the private profile.
export async function stopBrowser(browser){
  if(!browser?.pid || browser.exitCode!==null || browser.signalCode!==null)return;
  if(process.platform==="win32")spawnSync("taskkill",["/PID",String(browser.pid),"/T","/F"],{stdio:"ignore",windowsHide:true});
  else browser.kill();
  for(let i=0;i<60;i++){
    if(browser.exitCode!==null || browser.signalCode!==null)return;
    await delay(50);
  }
  throw Error("Private browser did not exit: "+browser.pid);
}
