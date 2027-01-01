import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import path from 'node:path';
import {EventEmitter} from 'node:events';

const mock=vi.hoisted(()=>({file:vi.fn(),request:vi.fn()}));
vi.mock('node:child_process',()=>({execFile:mock.file}));
vi.mock('node:http',()=>({get:mock.request}));
vi.mock('node:net',()=>({createServer:()=>({
 once:()=>{},address:()=>({port:38292}),listen:(_port:number,_ip:string,fn:()=>void)=>fn(),close:(fn:()=>void)=>fn()
})}));
vi.mock('./removal-safety.js',()=>({plainPath:(s:string)=>s}));
vi.mock('node:fs',async imported=>({
 ...await imported<typeof import('node:fs')>(),lstatSync:()=>({isFile:()=>true})
}));
import {checkNextcloudRemoval,nextcloudAvailable,openNextcloud,removeNextcloud,setupNextcloud,stopNextcloud} from './application-nextcloud.js';

const projectId='demo-test';
const data={projectId,title:'Tests',username:'demo',password:'only @ stdin "123 foo',email:'demo@local.test'};
const pipe='npipe:////./pipe/dockerDesktopLinuxEngine',id='3'.repeat(64),label='nl.localdeck.nextcloud';
const info='Docker Desktop|linux|29.1.0',endpoint='npipe:////./pipe/docker_engine';
let passed:{args:string[];input:string;options:Record<string,unknown>;path:string}[];
let docker:{context:string;info:string;volume:string;owner:string;running:boolean;image:string;ip:string;container:string;fail:string};
function respond(args:string[],input:string){
 const key=args.slice(0,2).join(' ');
 if(docker.fail&&input.includes(docker.fail))throw Error(data.password);
 switch(key){
  case 'context inspect':return docker.context;
  case 'info --format':return docker.info;
  case 'image inspect':throw Error('missing');
  case 'image pull':docker.image=args.at(-1)!;return docker.image;
  case 'volume create':
   docker.volume=args.at(-1)!;
   docker.owner=args[args.indexOf('--label')+1].split('=')[1];return docker.volume;
  case 'volume inspect':return JSON.stringify({Name:docker.volume,Driver:'local',Labels:{[label]:docker.owner}});
  case 'container create':docker.container=args[args.indexOf('--name')+1];return id;
  case 'container inspect':return JSON.stringify({Id:id,Name:'/'+docker.container,Config:{Image:docker.image,Labels:{[label]:docker.owner}},
   HostConfig:{NetworkMode:'bridge',PortBindings:{'80/tcp':[{HostIp:docker.ip,HostPort:'38292'}]}},
   Mounts:[{Type:'volume',Name:docker.volume,Destination:'/var/www/html'}],State:{Running:docker.running}});
  case 'container start':docker.running=true;return id;
  case 'container stop':docker.running=false;return id;
  case 'container rm':docker.container='';docker.running=false;return id;
  case 'container ls':return '';
  case 'volume rm':docker.volume='';return '';
  case 'run --name':return '';
  default:throw Error('Unknown command');
 }
}

describe.runIf(process.platform==='win32')('Nextcloud Desktop Docker actions (no real engine)',()=>{
 beforeEach(()=>{
  for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_CONFIG','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])vi.stubEnv(key,undefined);
  passed=[];docker={context:endpoint,info,volume:'',owner:'',image:'',running:false,container:'',ip:'127.0.0.1',fail:''};
  mock.file.mockImplementation((exe:string,cli:string[],options:Record<string,unknown>,cb:(e:unknown,s?:string)=>void)=>{
   const stdin=new EventEmitter();
   return {stdin:{on:stdin.on.bind(stdin),end:(input='')=>{
    const args=cli[0]==='context'?cli:cli.slice(2);
    passed.push({args,input,options,path:exe});
    try{
     if(cli[0]!=='context'&&(cli[0]!=='--host'||cli[1]!==pipe))throw Error('unexpected Docker endpoint');
     cb(null,respond(args,input));
    }catch(error){cb(error)}
   }}};
  });
  mock.request.mockImplementation((url:string,options:unknown,cb:(res:unknown)=>void)=>{
   const res=Object.assign(new EventEmitter(),{statusCode:200});
   cb(res);res.emit('data',JSON.stringify({installed:true,maintenance:false,productname:'Nextcloud'}));res.emit('end');
   return new EventEmitter();
  });
 });
 afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks()});
 it('only queries desktop availability and rejects remote contexts and old servers',async()=>{
  expect(await nextcloudAvailable()).toBe(true);
  expect(passed.map(a=>a.args[0])).toEqual(['context','info']);
  docker.context='tcp://remote.test';
  expect(await nextcloudAvailable()).toBe(false);
  expect(passed.length).toBe(3);
  docker.context=endpoint;docker.info='Docker Desktop|linux|27.4.0';
  expect(await nextcloudAvailable()).toBe(false);
  docker.info=info;
  vi.stubEnv('DOCKER_HOST','ssh://remote.test');
  expect(await nextcloudAvailable()).toBe(false);
  await expect(setupNextcloud(data)).rejects.toThrow('Docker Desktop');
  expect(passed.length).toBe(5);
 });
 it('pins its image, isolates bootstrap, starts, stops and verifies ownership before removal',async()=>{
  const {binding}=await setupNextcloud(data);
  expect(binding.port).toBe(38292);
  expect(docker.image).toMatch(/^docker\.io\/library\/nextcloud@sha256:[0-9a-f]{64}$/);
  expect(passed.every(c=>path.isAbsolute(c.path)&&c.options.windowsHide===true)).toBe(true);
  expect(JSON.stringify(passed.map(({input,...other})=>other))).not.toContain('only @ stdin');
  const boot=passed.filter(c=>c.args[0]==='run');
  expect(boot).toHaveLength(6);
  expect(boot.every(c=>c.args.includes('--network=none')&&c.args.includes('--log-driver=none')&&c.args.includes('--rm'))).toBe(true);
  expect(boot.filter(c=>c.input&&JSON.parse(c.input).password===data.password)).toHaveLength(1);
  expect(passed.find(c=>c.args[1]==='create'&&c.args[0]==='container')?.args).toContain('127.0.0.1:38292:80');
  expect(mock.request.mock.calls[0][0]).toBe('http://127.0.0.1:38292/status.php');
  await stopNextcloud(projectId,binding);expect(docker.running).toBe(false);
  expect(await openNextcloud(projectId,binding)).toBe('http://127.0.0.1:38292/');expect(docker.running).toBe(true);
  await expect(removeNextcloud('someone-else',binding)).rejects.toThrow(/hoort niet/);
  docker.ip='0.0.0.0';
  await expect(removeNextcloud(projectId,binding)).rejects.toThrow(/hoort niet/);
  expect(docker.running).toBe(true);
  docker.ip='127.0.0.1';
  await checkNextcloudRemoval(projectId,binding);
  await removeNextcloud(projectId,binding);
  expect(docker.running).toBe(false);expect(docker.volume).toBe('');
 });
 it('rolls back before project registration, without deleting twice',async()=>{
  const {rollback}=await setupNextcloud(data);
  await rollback();await rollback();
  expect(passed.filter(c=>c.args[0]==='volume'&&c.args[1]==='rm')).toHaveLength(1);
  expect(docker.volume).toBe('');expect(docker.container).toBe('');
 });
 it('cleans failed private bootstrap, never publishing an installer or echoing secrets',async()=>{
  docker.fail='user:resetpassword';
  await expect(setupNextcloud(data)).rejects.toThrow(/^Nextcloud kon niet worden ingericht/);
  expect(docker.volume).toBe('');expect(docker.container).toBe('');
  expect(passed.some(c=>c.args.includes('--publish'))).toBe(false);
 });
});
