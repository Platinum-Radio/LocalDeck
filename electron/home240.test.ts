import {describe,expect,it} from 'vitest';
import {defaultLayout,moveWidget,projectDatabases,safeLayout,workspaceStatus} from '../src/home240';
import type {AppState,Project} from './types';

function state(){
 return {
  settings:{language:'nl'},
  services:['apache','php','mysql','mail','redis','phpmyadmin'].map(id=>({
   id,name:id,status:id==='redis'?'stopped':'running',health:id==='redis'?'unknown':'healthy'
  })),
  mailAddresses:[],projects:[{id:'one',profile:{databaseName:'db1',env:{}}}]
 } as unknown as AppState;
}

describe('Workspace service summary',()=>{
 it('does not warn about intentionally stopped optional tools',()=>{
  const summary=workspaceStatus(state());
  expect(summary).toMatchObject({ready:true,issues:0,label:'Alle benodigde services werken'});
  expect(summary.needed).not.toContain('redis');
 });
 it('checks all projects, not just favorites, including queue and session dependencies',()=>{
  const sample=state();
  sample.projects.push({id:'two',profile:{env:{SESSION_DRIVER:'redis'}}} as unknown as Project);
  expect(workspaceStatus(sample).ready).toBe(false);
  sample.projects[1].profile!.env.REDIS_HOST='db.example.org';
  expect(workspaceStatus(sample).ready).toBe(true);
 });
 it('reports an actual fault or startup even when other services are running',()=>{
  const sample=state();
  sample.services[0].pending='start';
  expect(workspaceStatus(sample)).toMatchObject({pending:true,ready:false});
  sample.services[0].pending=undefined;
  sample.services[2].health='unreachable';
  expect(workspaceStatus(sample)).toMatchObject({issues:1,ready:false});
 });
 it('maps every local database once and omits the remote database',()=>{
  const project={profile:{databaseName:'private',env:{DB_HOST:'db.example.org'}},
   linkedDatabases:[{name:'a'}],installedApps:[{database:{name:'b'}},{database:{name:'a'}}]} as unknown as Project;
  expect(projectDatabases(project)).toEqual(['a','b']);
 });
});

describe('Personal dashboard preferences',()=>{
 it('accepts order, visibility and size, but does not store site information',()=>{
  const moved=moveWidget(defaultLayout,'monitor',0);
  expect(moved.map(w=>w.id)).toEqual(['monitor','sites','services','databases','tools']);
  const saved=moved.map((w,index)=>({...w,wide:index!==0,hidden:index===1,secret:'never persist'}));
  const restored=safeLayout(JSON.parse(JSON.stringify(saved)));
  expect(restored[0]).toEqual({id:'monitor',wide:false,hidden:false});
  expect(restored[1].hidden).toBe(true);
  expect(JSON.stringify(restored)).not.toContain('secret');
 });
 it('recovers from hidden, duplicate and malformed layouts without mutating defaults',()=>{
  expect(safeLayout(defaultLayout.map(w=>({...w,hidden:true})))).toEqual(defaultLayout);
  expect(safeLayout(defaultLayout.map(w=>({...w,id:'sites'})))).toEqual(defaultLayout);
  expect(safeLayout(null)).toEqual(defaultLayout);
  expect(moveWidget(defaultLayout,'sites',-1)).toBe(defaultLayout);
  expect(defaultLayout[0].id).toBe('sites');
 });
});
