import type {AppState,ServiceId} from './types.js';

type Request = {id:ServiceId|'all';start:boolean;result:Promise<AppState>};

// User intents are absolute, even if a dependency finishes while a click is queued.
// A single queue also covers service mode, which has no local child process handles.
export class ServiceRequests {
 private readonly requests:Request[]=[];
 private tail:Promise<void>=Promise.resolve();
 constructor(private readonly snapshot:()=>AppState,private readonly notify:()=>void){}

 pending(id:ServiceId){
  const first=this.requests.find(job=>job.id===id||job.id==='all');
  return first ? (first.start?'start':'stop') : undefined;
 }

 run(id:ServiceId|'all',start:boolean,perform:()=>Promise<unknown>){
  const last=this.requests.at(-1);
  if(last?.id===id && last.start===start)return last.result;
  const job:Request={id,start,result:this.tail.then(perform).finally(()=>{
   this.requests.shift();
   this.notify();
  }).then(this.snapshot)};
  this.requests.push(job);
  this.tail=job.result.then(()=>undefined,()=>undefined);
  this.notify();
  return job.result;
 }
}
