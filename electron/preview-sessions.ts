import type {BrowserWindow,Session} from 'electron';

// Each preview owns an isolated, in-memory partition. Destroying the window
// alone leaves Chromium's idle sockets alive, which can stall Apache shutdown.
const previews=new Map<BrowserWindow,Promise<void>>();
export function trackPreview(window:BrowserWindow,partition:Session){
 const done=new Promise<void>(resolve=>{
  window.once('closed',()=>{
   void partition.closeAllConnections().catch(()=>{}).finally(()=>{
    previews.delete(window);
    resolve();
   });
  });
 });
 previews.set(window,done);
 return done;
}

export async function drainPreviews(){
 const pending=[...previews];
 for(const [window] of pending)if(!window.isDestroyed())window.destroy();
 await Promise.all(pending.map(([,done])=>done));
}
