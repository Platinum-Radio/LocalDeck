import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {plainPath} from './removal-safety.js';

export function webStarter(parent:string,slug:string,template:'static'|'api',english:boolean){
 if(!/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(slug))throw Error('Invalid project folder');
 const target=path.join(plainPath(parent),slug);
 mkdirSync(target);
 const file=(name:string,body:string)=>writeFileSync(path.join(target,name),body,{flag:'wx'});
 if(template==='static'){
  file('index.html','<!doctype html><html lang="'+(english?'en':'nl')+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+slug+'</title><link rel="stylesheet" href="style.css"><main><small>LOCALDECK / HTML</small><h1>'+slug+'</h1><p>'+(english?'Edit index.html to get started.':'Bewerk index.html om te beginnen.')+'</p></main></html>');
  file('style.css','body{background:#121627;color:#f8fbff;font:18px system-ui;display:grid;place-items:center;min-height:100vh;margin:0}small{color:#8fddc6}h1{font-size:clamp(2rem,7vw,5rem);margin:.3em 0}');
 }else file('index.php',"<?php\ndeclare(strict_types=1);\nheader('Content-Type: application/json; charset=utf-8');\nheader('Cache-Control: no-store');\necho json_encode(['status'=>'ok','service'=>'"+slug+"']);\n");
 file('.localdeck.json',JSON.stringify({template:'custom',starter:template,managedBy:'LocalDeck',createdAt:new Date().toISOString()}));
}
