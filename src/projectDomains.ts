// Catalog installs and capsules retain their offline .localhost fallback for .test.
export function installSuffix(settings: AppSettings) {
  return settings.localDomainSuffix === 'local' ? '.local' : '.localhost';
}

export function newSiteAddress(domain:string,http:number,https:number|null){
  const secure=https!==null;
  const port=https??http;
  return (secure?'https://':'http://')+domain+(port===(secure?443:80)?'':':'+port)+'/';
}

export function domainInUse(projects: readonly Project[], value: string) {
  const domain = value.trim().toLowerCase();
  return domain !== '' && projects.some(project =>
    project.domain.toLowerCase() === domain ||
    project.localAliases?.some(alias => alias.domain.toLowerCase() === domain)
  );
}
