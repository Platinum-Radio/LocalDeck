import {describe,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import path from 'node:path';
import type {AppState,Project} from './types.js';
import {scriptArguments,serverStatus,startServer,stopServer,tools,activeRun} from './workbench-servers.js';

describe('Optional Python server',()=>{
 it('runs only an explicit Python entry with isolated imports and no bytecode',()=>{
  expect(scriptArguments('python','C:\\website\\app.py')).toEqual(['-I','-B','C:\\website\\app.py']);
  expect(()=>scriptArguments('python','C:\\website\\app.js')).toThrow();
  expect(()=>scriptArguments('node','C:\\website\\app.py')).toThrow();
 });
 it('discovers project scripts, refuses unconfirmed starts, and tests loopback lifecycle when installed',async()=>{
  mkdirSync(path.resolve('.run-work'),{recursive:true});
  const base=realpathSync.native('.run-work'),tmp=mkdtempSync(path.join(base,'python-studio-'));
  const root=path.join(tmp,'project'),project={id:'python-studio',path:root} as Project;
  const state={settings:{dataDirectory:tmp}} as AppState;
  const native=tools(tmp).python;
  try{
   mkdirSync(root);
   writeFileSync(path.join(root,'app.py'),[
    'import os, http.server','class Handler(http.server.BaseHTTPRequestHandler):',
    '    def do_GET(self):','        self.send_response(200)','        self.end_headers()','        self.wfile.write(b"ok")',
    "http.server.HTTPServer((os.environ['HOST'], int(os.environ['PORT'])), Handler).serve_forever()",
   ].join('\n'));
   if(!native){
    // A non-executable marker verifies detection and rejection before a process is started.
    const dir=path.join(tmp,'optional','python');mkdirSync(dir,{recursive:true});writeFileSync(path.join(dir,'python.exe'),'');
   }
   const status=await serverStatus(state,project);
   expect(status.entries).toContain('app.py');expect(status.installed.python).toBeTruthy();
   const server=createServer(),port=await new Promise<number>(done=>server.listen(0,'127.0.0.1',()=>{const p=server.address();server.close(()=>done(typeof p==='object'&&p?p.port:0))}));
   const req={engine:'python',entry:'app.py',port};
   await expect(startServer(state,project,req)).rejects.toThrow(/Confirm/);
   await expect(startServer(state,project,{...req,entry:'../app.py',confirm:true})).rejects.toThrow(/project/i);
   expect(activeRun(project.id)).toBeUndefined();
   if(native){
    expect((await startServer(state,project,{...req,confirm:true})).running).toBe(true);
    expect(await (await fetch('http://127.0.0.1:'+port+'/')).text()).toBe('ok');
   }
  }finally{
   await stopServer(project.id);
   if(path.dirname(realpathSync.native(tmp))===base&&/^python-studio-[a-zA-Z0-9]+$/.test(path.basename(tmp)))rmSync(tmp,{recursive:true,force:true});
  }
 },15000);
});
