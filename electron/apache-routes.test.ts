import {it,expect,vi} from 'vitest';
import {mkdtempDisposableSync,realpathSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ApacheRoutes,activateRoutes,probeRoute,routeMarker} from './apache-routes.js';

function setup(dir:string){
 const file=path.join(realpathSync.native(dir),'hosts.conf'),routes=new ApacheRoutes();
 writeFileSync(file,'working');
 const read=()=>readFileSync(file,'utf8');
 routes.write(file,'new host');
 const noop=async()=>{};
 const steps={prepare:async()=>routes.write(file,'new host with TLS'),validate:vi.fn(noop),register:vi.fn(noop),
  undo:vi.fn(noop),reload:vi.fn(noop),verify:vi.fn(noop)};
 return {routes,steps,file,read};
}
it('restores the last good routes before any hosts change or restart on syntax error',async()=>{
 using tmp=mkdtempDisposableSync(path.join(tmpdir(),'routes-'));
 const {routes,steps,read}=setup(tmp.path);
 steps.validate.mockRejectedValueOnce(Error('syntax'));
 await expect(activateRoutes(routes,steps)).rejects.toThrow('syntax');
 expect(steps.register).not.toHaveBeenCalled();
 expect(steps.reload).not.toHaveBeenCalled();
 expect(read()).toBe('working');
});
it('rolls back both names and routes when a live site does not respond after reload',async()=>{
 using tmp=mkdtempDisposableSync(path.join(tmpdir(),'routes-'));
 const {routes,steps,read}=setup(tmp.path);
 const applied:string[]=[];
 steps.reload.mockImplementation(async()=>{applied.push(read())});
 steps.verify.mockRejectedValueOnce(Error('site down'));
 await expect(activateRoutes(routes,steps)).rejects.toThrow('site down');
 expect(steps.undo).toHaveBeenCalledOnce();
 expect(applied).toEqual(['new host with TLS','working']);
 expect(routes.dirty).toBe(false);
});
it('does not replace changes made by another editor during a DNS check',async()=>{
 using tmp=mkdtempDisposableSync(path.join(tmpdir(),'routes-'));
 const {routes,steps,file,read}=setup(tmp.path);
 steps.register.mockImplementation(async()=>writeFileSync(file,'manual edit'));
 await expect(activateRoutes(routes,steps)).rejects.toThrow('Herstel onvolledig');
 expect(read()).toBe('manual edit');
 expect(steps.reload).not.toHaveBeenCalled();
});
it('keeps accepted routes when the next registration fails',async()=>{
 using tmp=mkdtempDisposableSync(path.join(tmpdir(),'routes-'));
 const {routes,steps,file,read}=setup(tmp.path);
 await activateRoutes(routes,steps);
 routes.write(file,'third');
 steps.register.mockRejectedValueOnce(Error('DNS'));
 await expect(activateRoutes(routes,{...steps,prepare:async()=>{}})).rejects.toThrow('DNS');
 expect(read()).toBe('new host with TLS');
 expect(steps.reload).toHaveBeenCalledOnce();
});
it('never sends probes to external hostnames',async()=>{
 expect(()=>routeMarker('example.org')).toThrow();
 expect(await probeRoute({host:'example.org',port:443,secure:true})).toBe(false);
});
