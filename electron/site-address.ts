import type {Project} from './types.js';

// siteUrl is a view field, derived by the main process. Never use an imported URL
// or a project's display name as an external navigation target.
export function technicalSiteUrl(p:Project,httpPort=80,httpsPort=443){
 const tls=p.secure&&p.certificate?.status==='active';
 const port=p.profile?.isolated?(tls?p.profile.httpsPort:p.profile.httpPort):(tls?httpsPort:httpPort);
 const suffix=port&&port!==(tls?443:80)?':'+port:'';
 return (tls?'https://':'http://')+p.domain+suffix+'/';
}

export function projectAlias(p:Project){
 const slug=p.name.trim().toLowerCase().split('.')[0].replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
 const domain=slug+'.local';
 if(!p.secure||!/^[a-z0-9][a-z0-9-]{0,62}\.local$/.test(domain))return;
 return p.localAliases?.find(a=>a.domain===domain)?.domain;
}

export function addressForProject(p:Project,verifiedAlias:string|undefined,httpPort=80,httpsPort=443){
 const alias=projectAlias(p);
 return alias&&verifiedAlias===alias?'https://'+alias+'/':technicalSiteUrl(p,httpPort,httpsPort);
}
