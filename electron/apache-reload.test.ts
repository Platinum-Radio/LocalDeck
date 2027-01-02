import {afterEach,expect,it,vi} from 'vitest';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {plainPath} from './removal-safety.js';
import {RuntimeManager} from './runtime.js';
import {probeService,type WindowsPortOwner} from './service-monitor.js';
import {previousService,serviceIdentity,signalApacheReload} from './service240.js';
import type {ServiceState} from './types.js';

// No service, HTTP connection, or Windows event is used in this suite.
vi.mock('./service-monitor.js',async load=>({
 ...await load<typeof import('./service-monitor.js')>(),probeService:vi.fn(),readWindowsListeners:vi.fn()
}));
vi.mock('./service240.js',async load=>({
 ...await load<typeof import('./service240.js')>(),signalApacheReload:vi.fn()
}));

const scratch=path.resolve('.validation');
let root:string;
afterEach(()=>{
 vi.restoreAllMocks();vi.resetAllMocks();
 if(root&&path.dirname(root)===scratch&&path.basename(root).startsWith('apache-reload-'))
  rmSync(plainPath(root),{recursive:true,force:true});
});

function fixture(mode:'foreground'|'recovered'|'stopped'='foreground'){
 mkdirSync(scratch,{recursive:true});
 root=mkdtempSync(path.join(plainPath(scratch),'apache-reload-'));
 // Exercise the runtime methods without starting the constructor's background diagnostics.
 const apache={id:'apache',port:80,status:'stopped'} as ServiceState;
 const runtime=Object.assign(Object.create(RuntimeManager.prototype),{
  dataDirectory:root,state:{settings:{runtimeMode:'application',simulationMode:false},services:[apache]},
  processes:new Map(),resumedServices:new Map(),runningPorts:new Map(),changesInFlight:new Set(),stopping:new Set(),
  commands:{pending:()=>undefined},log:vi.fn()
 }) as RuntimeManager;
 const manager=runtime as any;
 const port=apache.port,exe=path.join(root,'apache','bin','httpd.exe'),conf=path.join(root,'apache','conf');
 mkdirSync(conf,{recursive:true});
 writeFileSync(path.join(conf,'httpd-localdeck.conf'),'Listen 127.0.0.1:'+port);
 const endpoint={id:'apache' as const,port,exe};
 const parent:WindowsPortOwner={pid:123,path:exe,address:'127.0.0.1',creationTicks:'639000000000000120'};
 const worker=(pid:number):WindowsPortOwner=>({...parent,pid,parentPid:parent.pid,parentPath:exe,
  parentCreationTicks:parent.creationTicks,creationTicks:'639000000000000'+pid});
 const owner=mode==='recovered'?worker(124):parent;
 if(mode!=='stopped'){
  manager.runningPorts.set('apache',port);
  Object.assign(apache,{status:'running',health:'healthy',pid:owner.pid});
  if(mode==='recovered')manager.resumedServices.set('apache',[serviceIdentity(endpoint,parent.pid,owner)]);
  else manager.processes.set('apache',{pid:parent.pid,exitCode:null,signalCode:null});
 }
 const syntax=vi.spyOn(runtime,'checkApacheRoutes').mockResolvedValue(undefined);
 const snapshots=vi.spyOn(manager,'listenerSnapshot').mockResolvedValue(new Map([[port,owner]]));
 const signal=vi.mocked(signalApacheReload).mockResolvedValue(125);
 const probe=vi.mocked(probeService).mockResolvedValue(true);
 return {runtime,manager,apache,port,owner,worker,endpoint,conf,syntax,snapshots,signal,probe};
}

it('checks syntax before signalling once, retaining the application parent and verifying HTTP both times',async()=>{
 const {runtime,manager,apache,syntax,signal,probe}=fixture();
 const parent=manager.processes.get('apache');
 await runtime.reloadApacheRoutes();
 expect(syntax).toHaveBeenCalledBefore(signal);
 expect(signal).toHaveBeenCalledTimes(1);
 expect(probe).toHaveBeenCalledTimes(2);
 expect(manager.processes.get('apache')).toBe(parent);
 expect(apache).toMatchObject({pid:123,health:'healthy',status:'running'});
 expect(manager.changesInFlight.size).toBe(0);
});

it('updates the resumed worker receipt only after verification of the same parent generation',async()=>{
 const {runtime,manager,apache,port,worker,endpoint,owner,snapshots}=fixture('recovered');
 const next=worker(125);
 snapshots.mockResolvedValueOnce(new Map([[port,owner]])).mockResolvedValue(new Map([[port,next]]));
 await runtime.reloadApacheRoutes();
 expect(apache.pid).toBe(125);
 expect(previousService(root,endpoint,next)).toEqual(manager.resumedServices.get('apache')[0]);
 expect(previousService(root,endpoint,owner)).toBeUndefined();
});

it('validates a stopped instance without starting it and ignores simulation mode',async()=>{
 const {runtime,manager,apache,syntax,signal,snapshots}=fixture('stopped');
 await runtime.reloadApacheRoutes();
 manager.state.settings.simulationMode=true;
 await runtime.reloadApacheRoutes();
 expect(syntax).toHaveBeenCalledTimes(1);
 expect(signal).not.toHaveBeenCalled();
 expect(snapshots).not.toHaveBeenCalled();
 expect(apache.status).toBe('stopped');
});

it('blocks invalid syntax, foreign listeners, unrelated ports and concurrent changes without stopping Apache',async()=>{
 const {runtime,manager,port,owner,conf,syntax,signal,snapshots}=fixture();
 syntax.mockRejectedValueOnce(Error('syntax'));
 await expect(runtime.reloadApacheRoutes()).rejects.toThrow('syntax');
 snapshots.mockResolvedValueOnce(new Map([[port,{...owner,pid:999}]]));
 await expect(runtime.reloadApacheRoutes()).rejects.toThrow('actieve webserver');
 writeFileSync(path.join(conf,'localdeck-vhosts.conf'),'Listen 127.0.0.1:31099');
 snapshots.mockResolvedValueOnce(new Map([[port,owner],[31099,{...owner,pid:999}]]));
 await expect(runtime.reloadApacheRoutes()).rejects.toThrow('31099');
 manager.changesInFlight.add('apache');
 await expect(runtime.reloadApacheRoutes()).rejects.toThrow('lopende');
 manager.changesInFlight.clear();
 manager.state.settings.runtimeMode='windows-service';
 await expect(runtime.reloadApacheRoutes()).rejects.toThrow('Windows-servicebeheer');
 expect(signal).not.toHaveBeenCalled();
 expect(manager.processes.get('apache').pid).toBe(123);
});

it('does not retry the event or stop a live parent if the new worker cannot be confirmed',async()=>{
 const {runtime,manager,signal}=fixture();
 signal.mockRejectedValueOnce(Error('worker'));
 const restart=vi.spyOn(manager,'scheduleRestart');
 await expect(runtime.reloadApacheRoutes()).rejects.toThrow('worker');
 expect(signal).toHaveBeenCalledTimes(1);
 expect(restart).not.toHaveBeenCalled();
 expect(manager.changesInFlight.size).toBe(0);
 expect(manager.processes.get('apache').pid).toBe(123);
});
