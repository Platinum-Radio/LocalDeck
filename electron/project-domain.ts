import type {Project} from './types.js';

// Only project names are accepted here: never bare suffixes or public hosts.
export function validProjectDomain(domain:string){
 return typeof domain==='string'&&/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:localhost|local|test)$/i.test(domain);
}

// Windows resolves .localhost itself. The embedded DNS rule covers only .test;
// .local must use explicit loopback entries even in local DNS mode.
export function requiresHostsEntry(domain:string,hostsMode:boolean){
 const name=domain.toLowerCase();
 return name.endsWith('.local')||(hostsMode&&name.endsWith('.test'));
}

// A primary domain and a legacy alias share one Apache and Windows namespace.
export function projectDomainConflict(project:Project,others:Project[]){
 const names=(p:Project)=>[p.domain,...(p.localAliases??[]).map(a=>a.domain)].map(d=>d.toLowerCase());
 const proposed=names(project),reserved=new Set(proposed);
 return proposed.length!==reserved.size||others.some(other=>names(other).some(name=>reserved.has(name)));
}
