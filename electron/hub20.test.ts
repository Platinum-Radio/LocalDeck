import {describe,it,expect} from 'vitest';
import {hub20,parseTraffic} from './hub20';
import type {RuntimeManager} from './runtime';

describe('LocalDeck 2.0 monitoring',()=>{
 it('uses the Apache %D field and avoids disclosing queries, client IP and error context',()=>{
  const line='127.0.0.1 - - [26/Dec/2026:09:10:44 +0100] "GET /home?secret=hidden HTTP/1.1" 404 50 2311';
  const info=parseTraffic(line+'\r\nbad\r\n'+line.replace('404 50 2311','200 - 67890'),'[php] PHP Fatal error: hidden at line 42\nAH01630: hidden',false);
  expect(info).toMatchObject({count:2,faults:1,bytes:50,p95:67.9,codes:['AH01630','PHP Fatal error']});
  expect(info.events[1]).toMatchObject({ms:2.3,route:'/home'});
  expect(JSON.stringify(info)).not.toMatch(/hidden|127\.0\.0\.1/);
  expect(parseTraffic(line,'',true).events[0].route).toBe('/…');
 });
 it('does not make up readings before the first request',()=>{
  expect(parseTraffic('','',false)).toMatchObject({count:0,p95:null,events:[]});
 });
 it('rejects stale repair plans and allows one session undo',async()=>{
  const service={id:'mysql',port:13306,status:'stopped'};
  const runtime={invalidatePortInspection(){},runDiagnostics(){},snapshot:()=>({services:[service],settings:{runtimeMode:'application'},portConflicts:[{serviceId:'mysql',port:13306,status:'occupied',suggestedPort:13307}]}),
   validateServicePort(){},updateServicePort(_id:string,port:number){service.port=port},refreshProjectConfiguration(){}} as unknown as RuntimeManager;
  const diagnose=()=>hub20(runtime,{action:'diagnose'}) as Promise<any>;
  const old=await diagnose(),current=await diagnose();
  await expect(hub20(runtime,{action:'apply',token:old.token,confirmed:true})).rejects.toThrow();
  expect(service.port).toBe(13306);
  await hub20(runtime,{action:'apply',token:current.token,confirmed:true});
  expect(service.port).toBe(13307);
  await hub20(runtime,{action:'undo',confirmed:true});
  expect(service.port).toBe(13306);
  await expect(hub20(runtime,{action:'undo',confirmed:true})).rejects.toThrow();
 });
});
