import {createHash,randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,lstatSync,openSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {plainPath} from './removal-safety.js';
import {readCheckedFile} from './safe-fs.js';

export class RuntimeStateError extends Error {
 constructor(message:string){
  super(message);
  this.name='RuntimeStateError';
 }
}

const limit=64*1024*1024;
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const unreadable=()=>new RuntimeStateError(
 'De werkruimte kan niet veilig worden gelezen. Sluit LocalDeck, bewaar de map runtime en controleer state.json. Gebruik alleen een gecontroleerde kopie (state.recovery.json of je eigen back-up).\n\n'+
 'Cannot safely read the workspace. Close LocalDeck, keep a copy of the runtime folder and check state.json. Only restore a verified copy (state.recovery.json or your own backup).');
const conflict=()=>new RuntimeStateError(
 'De werkruimte is elders gewijzigd. Sluit de andere instantie en herlaad de werkruimte. / Workspace changed elsewhere. Close the other instance and reload the workspace.');
const writeFailure=()=>new RuntimeStateError(
 'Werkruimte niet opgeslagen. Controleer vrije ruimte en schrijfrechten in runtime. / Workspace not saved. Check free space and write permissions in runtime.');

// Older versions and workspace imports can have a partial schema. Do not equate
// a missing property with a damaged collection or a completely empty payload.
function parse(bytes:Buffer){
 const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 const lists=['services','projects','databases','branchEnvironments','mailAddresses','snapshots','tasks','plugins','startProfiles',
  'actionOperations','safeChanges','engineeringReports','apiWorkspaces','apiRuns','webhookEndpoints','webhookEvents','workers','replayCaptures'];
 const records=['settings','update','atomicUpdate','serviceIntent'];
 if(!object(value)||![...lists,...records].some(k=>Object.hasOwn(value,k)))throw unreadable();
 for(const key of lists){
  const items=value[key];
  if(items!==undefined&&(!Array.isArray(items)||!items.every(object)))throw unreadable();
 }
 for(const key of records)if(value[key]!==undefined&&!object(value[key]))throw unreadable();
 for(const [key,required] of Object.entries({services:['id'],projects:['id','name','domain','path'],databases:['name']})){
  const items=value[key];
  if(Array.isArray(items)&&items.some(item=>required.some(field=>typeof item[field]!=='string'||!item[field].trim())))throw unreadable();
 }
 if(object(value.serviceIntent)&&Object.values(value.serviceIntent).some(v=>typeof v!=='boolean'))throw unreadable();
 if(object(value.update)&&value.update.history!==undefined&&(!Array.isArray(value.update.history)||!value.update.history.every(object)))throw unreadable();
 return value;
}

function read(file:string){
 const status=lstatSync(plainPath(file),{bigint:true,throwIfNoEntry:false});
 if(!status)return;
 if(!status.isFile()||status.nlink!==1n)throw unreadable();
 return readCheckedFile(file,limit,status);
}

// Flush and verify the whole replacement before the atomic rename. Unique
// scratch names prevent two LocalDeck processes from sharing a partial write.
function replace(file:string,bytes:Buffer,check:()=>void){
 const tmp=plainPath(file+'.'+randomUUID()+'.tmp');
 const fd=openSync(tmp,'wx',0o600);
 try{
  try{writeFileSync(fd,bytes);fsyncSync(fd)}finally{closeSync(fd)}
  if(!read(tmp)?.equals(bytes))throw writeFailure();
  check();
  renameSync(tmp,plainPath(file));
 }catch(e){
  try{unlinkSync(tmp)}catch{/* Keep the original error. */}
  throw e;
 }
}

export class RuntimeStateStore {
 private readonly file:string;
 private readonly mirror:string;
 private revision?:string;
 private mirrored?:string;
 constructor(file:string){
  try{
   // Windows can return an 8.3 spelling for TEMP. Expand it, but never
   // canonicalize through a junction and thereby hide a linked directory.
   if(!path.isAbsolute(file)||path.basename(file)!=='state.json')throw unreadable();
   const dir=path.dirname(file);
   for(let p=dir;p!==path.parse(p).root;p=path.dirname(p)){
    if(lstatSync(p).isSymbolicLink())throw unreadable();
   }
   const root=plainPath(realpathSync.native(dir));
   this.file=path.join(root,'state.json');
   this.mirror=path.join(root,'state.recovery.json');
  }catch{throw unreadable()}
 }
 load(){
  try{
   const bytes=read(this.file);
   if(!bytes){
    // A vanished state or an incomplete legacy save is not a new install.
    if(this.revision||read(this.mirror)||read(this.file+'.tmp'))throw unreadable();
    return null;
   }
   const state=parse(bytes);
   const revision=digest(bytes);
   if(this.revision!==revision)this.mirrored=undefined;
   this.revision=revision;
   return state;
  }catch{throw unreadable()}
 }
 private current(){
  const bytes=read(this.file);
  if((bytes&&digest(bytes))!==this.revision)throw conflict();
  return bytes;
 }
 save(value:object){
  try{
   const bytes=Buffer.from(JSON.stringify(value,null,2));
   if(bytes.length>limit)throw writeFailure();
   const hash=digest(bytes);
   this.current();
   if(hash!==this.revision){
    parse(bytes);
    replace(this.file,bytes,()=>this.current());
    this.revision=hash;
   }
   // The mirror holds only the latest committed version, not an archive of
   // removed websites. Never activate it automatically: that could resurrect
   // deleted objects or re-enable services. A mirror failure is non-fatal
   // once the primary has committed; report it and retry on the next save.
   if(hash!==this.mirrored){
    try{
     const previous=read(this.mirror);
     if(!previous?.equals(bytes))replace(this.mirror,bytes,()=>{
      this.current();
      const existing=read(this.mirror);
      if(previous?(!existing||!previous.equals(existing)):existing!==undefined)throw conflict();
     });
     this.mirrored=hash;
    }catch{return false}
   }
   return true;
  }catch(e){
   if(e instanceof RuntimeStateError)throw e;
   throw writeFailure();
  }
 }
}
