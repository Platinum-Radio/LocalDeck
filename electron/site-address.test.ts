import {describe,it,expect} from 'vitest';
import {projectAlias,addressForProject,technicalSiteUrl} from './site-address.js';
import {newSiteAddress} from '../src/projectDomains';
import {loopbackHost,localRouteMatches} from './alias-route.js';
import type {Project} from './types.js';

const project={
 name:'Studio.nl',domain:'old.localhost',path:'D:/sites/old',secure:true,certificate:{status:'active'},
 localAliases:[{domain:'old.local'},{domain:'studio.local'}],
 profile:{isolated:true,httpPort:10094,httpsPort:10095}
} as Project;
describe('Consistent project address',()=>{
 it('does not infer a test TLS port from a custom HTTP port',()=>{
  expect(newSiteAddress('blog.local',18080,443)).toBe('https://blog.local/');
  expect(newSiteAddress('blog.local',18080,18443)).toBe('https://blog.local:18443/');
  expect(newSiteAddress('blog.local',18080,null)).toBe('http://blog.local:18080/');
  expect(newSiteAddress('blog.local',80,null)).toBe('http://blog.local/');
 });
 it('uses the verified local name instead of the internal route, regardless of alias order',()=>{
  expect(projectAlias(project)).toBe('studio.local');
  expect(addressForProject(project,'studio.local')).toBe('https://studio.local/');
  expect(technicalSiteUrl(project)).toBe('https://old.localhost:10095/');
 });
 it('never promotes arbitrary or unverified links',()=>{
  for(const name of [undefined,'old.local','studio.nl','studio.local:9000'])expect(addressForProject(project,name)).toBe(technicalSiteUrl(project));
  const other={...project,siteUrl:'https://other.invalid/',localAliases:[],certificate:undefined};
  expect(addressForProject(other,'studio.local')).toBe('http://old.localhost:10094/');
  expect(addressForProject({...other,profile:undefined},undefined,80)).toBe('http://old.localhost/');
 });
 it('checks the actual local route and rejects ambiguous host bindings',()=>{
  const domain='studio.local',main='IncludeOptional conf/studio.local.conf';
  const conf='<VirtualHost *:443>\n ServerName studio.local\n DocumentRoot "D:/sites/old"\n SSLEngine on\n</VirtualHost>';
  expect(localRouteMatches(conf,main,project,domain)).toBe(true);
  expect(localRouteMatches(conf.replace('/old','/different'),main,project,domain)).toBe(false);
  expect(localRouteMatches(conf,'# '+main,project,domain)).toBe(false);
  expect(loopbackHost('127.0.0.1 studio.local # site\n::1 studio.local',domain)).toBe(true);
  expect(loopbackHost('127.0.0.1 studio.local\n192.0.2.1 studio.local',domain)).toBe(false);
 })
})
