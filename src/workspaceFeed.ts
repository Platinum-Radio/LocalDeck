type Visibility=Pick<Document,'hidden'|'addEventListener'|'removeEventListener'>;
interface Feed<T>{
 read:()=>Promise<T>;
 subscribe:(receive:(state:T)=>void)=>()=>void;
 accept:(state:T)=>void;
 failed:()=>void;
}

// A pushed snapshot can be newer than the initial read. While in the tray,
// retain just the latest snapshot rather than rendering all intermediate ones.
export function watchWorkspace<T>(view:Visibility,{read,subscribe,accept,failed}:Feed<T>){
 let active=true,received=false,queued:T|undefined;
 const flush=()=>{
  if(!active||view.hidden||queued===undefined)return;
  const next=queued;
  queued=undefined;
  accept(next);
 };
 const stop=subscribe(next=>{
  if(!active)return;
  const initial=!received;
  received=true;
  if(initial)accept(next);
  else {queued=next;flush()}
 });
 view.addEventListener('visibilitychange',flush);
 // React strict mode may immediately dispose a mounted subscription.
 void Promise.resolve().then(async()=>{
  if(!active||received)return;
  try{
   const next=await read();
   if(active&&!received){received=true;accept(next)}
  }catch{if(active&&!received)failed()}
 });
 return ()=>{
  active=false;
  stop();
  view.removeEventListener('visibilitychange',flush);
 };
}

// At most one in-flight scan. When hidden, stop polling entirely. On resume,
// refresh right away, unless the previous scan still has to finish.
export function pollWebsites(view:Visibility,scan:()=>Promise<void>){
 let active=true,running=false,first=true,timer:ReturnType<typeof setTimeout>|undefined;
 async function check(){
  clearTimeout(timer);
  if(!active||view.hidden||running)return;
  running=true;
  try{await scan()}
  catch{/* A busy folder or temporarily unavailable disk can recover. */}
  finally{
   running=false;
   if(active&&!view.hidden)timer=setTimeout(check,first?1800:3500);
   first=false;
  }
 }
 view.addEventListener('visibilitychange',check);
 void Promise.resolve().then(check);
 return ()=>{
  active=false;
  clearTimeout(timer);
  view.removeEventListener('visibilitychange',check);
 };
}
