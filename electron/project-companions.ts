import {dialog} from 'electron';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {activeRun,startServer,stopServer} from './workbench-servers.js';
import {boundedText,inspectStack,type Recipe} from './site-insights.js';
import {hash,rootOf} from './workbench-files.js';
import type {RuntimeManager} from './runtime.js';
import type {Project} from './types.js';

// Approvals never come from the project, a portable archive or the renderer.
// One choice per site, only until LocalDeck quits. The actual command is
// reconstructed in the trusted process on each launch, never taken from IPC.
interface Plan {recipe:Recipe;stamp:string;automatic:boolean;worker?:string;server?:ReturnType<typeof activeRun>}
const plans=new Map<string,Plan>();
const starting=new Map<string,Promise<void>>();
const confirming=new Set<string>();

function current(runtime:RuntimeManager,p:Project){
 const state=runtime.snapshot();
 if(state.settings.privacyMode||state.settings.simulationMode||!state.projects.some(site=>site.id===p.id&&site.path===p.path&&site.phpVersion===p.phpVersion))throw Error('Project gewijzigd / Project changed.');
 return state;
}
async function selected(p:Project,key:unknown,port:unknown){
 const candidate=(await inspectStack(p)).recipes.find(r=>r.key===key);
 if(!candidate)throw Error('Onbekend profiel / Unknown profile.');
 if(candidate.port&&(!Number.isInteger(port)||Number(port)<1024||Number(port)>65535))throw Error('Poort / Port: 1024–65535.');
 const root=rootOf(p),text=await boundedText(path.join(root,candidate.entry));
 if(Buffer.byteLength(text)>=131072)throw Error('Startbestand te groot / Entry file too large.');
 const recipe={...candidate,port:candidate.port?Number(port):undefined};
 const stamp=hash(JSON.stringify([p.id,p.phpVersion,root,recipe,text]));
 return {recipe,stamp};
}
function fixedWorker(recipe:Recipe){
 if(recipe.kind==='queue')return {command:'php',args:['artisan','queue:work','--tries=1']};
 if(recipe.kind==='vite')return {command:'npm',args:['--offline','--ignore-scripts','run','dev','--','--host','127.0.0.1','--strictPort','--port',String(recipe.port)]};
}
function description(recipe:Recipe){
 const worker=fixedWorker(recipe);
 return worker?[worker.command,...worker.args].join(' '):recipe.kind+' '+recipe.entry+' · HOST=127.0.0.1 · PORT='+recipe.port;
}
function running(runtime:RuntimeManager,id:string,plan:Plan){
 if(plan.server&&plan.server===activeRun(id))return true;
 return !!plan.worker&&runtime.snapshot().workers.some(w=>w.projectId===id&&w.id===plan.worker&&['running','starting'].includes(w.status));
}
export async function companionInfo(runtime:RuntimeManager,p:Project){
 const stack=await inspectStack(p);
 const plan=plans.get(p.id);
 return {...stack,plan:plan?{key:plan.recipe.key,automatic:plan.automatic,running:running(runtime,p.id,plan),label:description(plan.recipe)}:undefined};
}
async function cleanup(runtime:RuntimeManager,id:string,plan:Plan){
 if(plan.server&&activeRun(id)===plan.server)await stopServer(id);
 const worker=runtime.snapshot().workers.find(w=>w.id===plan.worker&&w.projectId===id);
 if(worker){
  const expected=fixedWorker(plan.recipe);
  if(expected&&worker.command===expected.command&&JSON.stringify(worker.args)===JSON.stringify(expected.args)){
   if(worker.status==='starting'||worker.status==='running')runtime.stopWorker(worker.id);
   runtime.deleteWorker(worker.id);
  }
 }
 plan.worker=undefined;plan.server=undefined;
}
export async function stopProjectCompanions(runtime:RuntimeManager,id?:string){
 for(const [key,plan] of [...plans]){
  if(id!==undefined&&key!==id)continue;
  plans.delete(key);
  await starting.get(key)?.catch(()=>{});
  await cleanup(runtime,key,plan);
 }
}
async function launch(runtime:RuntimeManager,p:Project,plan:Plan,closing:()=>boolean){
 if(starting.has(p.id))return starting.get(p.id);
 if(running(runtime,p.id,plan))return;
 const job=(async()=>{
  await cleanup(runtime,p.id,plan);
  const {recipe,stamp}=await selected(p,plan.recipe.key,plan.recipe.port);
  if(stamp!==plan.stamp){plans.delete(p.id);throw Error('Startbestand gewijzigd. Bevestig opnieuw. / Entry file changed. Confirm again.')}
  const state=current(runtime,p);
  if(closing()||plans.get(p.id)!==plan)return;
  const worker=fixedWorker(recipe);
  if(worker){
   if(state.workers.some(w=>w.projectId===p.id&&w.command===worker.command&&['starting','running'].includes(w.status)))throw Error('Er draait al een worker / Worker already active.');
   const next=runtime.saveWorker({projectId:p.id,name:'LocalDeck · '+recipe.key,...worker,autoRestart:false});
   const entry=next.workers.find(w=>w.projectId===p.id&&!state.workers.some(old=>old.id===w.id));
   if(!entry)throw Error('Worker niet gevonden / Worker not found.');
   plan.worker=entry.id;
   await runtime.startWorker(entry.id);
   for(let i=0;i<20&&runtime.snapshot().workers.find(w=>w.id===entry.id)?.status==='starting';i++)await delay(100);
   if(!runtime.snapshot().workers.some(w=>w.id===entry.id&&w.status==='running'))throw Error('Worker niet gestart / Worker failed to start.');
  }else{
   await startServer(state,p,{engine:recipe.kind,entry:recipe.entry,port:recipe.port,confirm:true});
   plan.server=activeRun(p.id);
  }
 })();
 starting.set(p.id,job);
 try{await job}
 catch(error){
  if(plans.get(p.id)===plan)plans.delete(p.id);
  await cleanup(runtime,p.id,plan);
  throw error;
 }finally{starting.delete(p.id)}
}
export async function startProjectCompanions(runtime:RuntimeManager,p:Project,closing:()=>boolean){
 const plan=plans.get(p.id);
 if(plan?.automatic&&!closing())await launch(runtime,p,plan,closing);
}
export async function companionAction(runtime:RuntimeManager,p:Project,req:Record<string,unknown>,closing:()=>boolean){
 if(req.action==='stop'){await stopProjectCompanions(runtime,p.id);return}
 if(!['once','auto'].includes(String(req.action))||confirming.has(p.id)||plans.has(p.id)||starting.has(p.id))throw Error('Controleer de achtergrondtaak / Check the background task.');
 confirming.add(p.id);
 try{
  const {recipe,stamp}=await selected(p,req.key,req.port);
  const automatic=req.action==='auto',en=current(runtime,p).settings.language==='en';
  const result=await dialog.showMessageBox({
   type:'warning',title:'LocalDeck · '+(en?'Project process':'Projectproces'),
   message:automatic?(en?'Start when opening this site until you quit LocalDeck?':'Meestarten bij openen tot je LocalDeck afsluit?'):(en?'Run this process now?':'Dit proces nu starten?'),
   detail:[p.name,p.path,description(recipe),'',en?
    'This runs code and dependencies from your project with your Windows account. Only approve projects you trust. Stop it in Domains & PHP or quit LocalDeck.':
    'Dit voert projectcode en afhankelijkheden uit met je Windows-account. Sta dit alleen toe bij vertrouwde projecten. Stoppen kan via Domeinen & PHP of door LocalDeck af te sluiten.'].join('\n'),
   buttons:[en?'Cancel':'Annuleren',automatic?(en?'Allow this session':'Deze sessie toestaan'):(en?'Start once':'Eenmalig starten')],defaultId:0,cancelId:0
  });
  if(result.response!==1||closing())return;
  current(runtime,p);
  const plan={recipe,stamp,automatic};
  plans.set(p.id,plan);
  if(!automatic)await launch(runtime,p,plan,closing);
 }finally{confirming.delete(p.id)}
}
