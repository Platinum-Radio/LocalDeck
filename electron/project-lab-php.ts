import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {lstat, readdir} from 'node:fs/promises';
import path from 'node:path';
import type {AppState, Project} from './types';

export function phpExecutable(root:string, version:string){
  if (!/^8\.[2-6]$/.test(version)) throw new Error('Unsupported PHP version.');
  const current = path.join(root, 'php', 'php.exe');
  return version==='8.5' && existsSync(current) ? current : path.join(root, 'php-'+version, 'php.exe');
}

export async function* walk(root:string, lint=false, relative=''):AsyncGenerator<string>{
  const dir=path.join(root,relative);
  if ((await lstat(dir)).isSymbolicLink()) throw new Error('Linked directory not supported.');
  const entries = await readdir(dir,{withFileTypes:true});
  for (const entry of entries) {
    if(entry.isSymbolicLink() || /^(?:node_modules|\.git|\.localdeck-cache)$/i.test(entry.name)) continue;
    if(lint && /^(?:vendor|cache|\.svn|\.hg)$/i.test(entry.name)) continue;
    const rel=path.join(relative,entry.name);
    if(entry.isDirectory()) yield* walk(root,lint,rel);
    else if(entry.isFile() && (!lint || /\.(?:php\d*|phtml|inc)$/i.test(entry.name))) yield rel;
  }
}

export interface LintIssue {file:string; line:number; message:string; warning:boolean}
export function lintPhpFile(php:string, root:string, file:string):Promise<LintIssue[]> {
  // -n: no loaded php.ini, auto_prepend_file or extensions. -l: compile only, no project execution.
  return new Promise(resolve=>{
    execFile(php,['-n','-d','display_errors=1','-d','log_errors=0','-d','error_reporting=-1','-l',path.join(root,file)],
      {cwd:path.dirname(php),windowsHide:true,timeout:10000,maxBuffer:128*1024,encoding:'utf8'},(error,stdout,stderr)=>{
        const issues:LintIssue[]=[];
        for(const row of (stdout+'\n'+stderr).split(/\r?\n/)){
          const match=row.match(/^(?:PHP\s+)?(Parse error|Fatal error|Warning|Deprecated|Notice):\s+(.+?) in .+? on line (\d+)/i);
          if(match) issues.push({file,line:Number(match[3]),message:match[1]+': '+match[2].slice(0,350),warning:!/error/i.test(match[1])});
        }
        if((error||!stdout.includes('No syntax errors detected')) && !issues.some(x=>!x.warning)){
          issues.push({file,line:0,message:'PHP lint failed'+(error?.code?' ('+error.code+')':''),warning:false});
        }
        resolve(issues);
      });
  });
}

export async function scanPhp(state:AppState,project:Project,offset=0) {
  const size=150,paths:string[]=[];
  if(!Number.isSafeInteger(offset)||offset<0||offset%size!==0) throw new Error('Invalid batch.');
  for await (const file of walk(project.path,true)) {
    if(paths.length>=60000) throw new Error('More than 60,000 PHP files. Choose a smaller project.');
    paths.push(file);
  }
  const batch=paths.slice(offset,offset+size);
  const versions=state.phpVersions.map(({version})=> {
    const executable=phpExecutable(state.settings.dataDirectory,version);
    return {version,executable,installed:existsSync(executable),issues:[] as LintIssue[],checked:0,errors:0,warnings:0};
  });
  const queue=versions.filter(v=>v.installed).flatMap(v=>batch.map(file=>({v,file})));
  let cursor=0;
  async function worker(){
    while(cursor<queue.length) {
      const {v,file}=queue[cursor++];
      const rows=await lintPhpFile(v.executable,project.path,file);
      v.checked++;
      for(const row of rows) {
        if(row.warning) v.warnings++; else v.errors++;
        if(v.issues.length<80) v.issues.push(row);
      }
    }
  }
  await Promise.all([worker(),worker(),worker(),worker()]);
  return {total:paths.length,offset,next:offset+batch.length<paths.length?offset+size:null,
    versions:versions.map(({executable,...report})=>report)};
}
