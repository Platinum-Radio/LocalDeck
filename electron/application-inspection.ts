import {lstatSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {plainPath} from './removal-safety.js';
import type {AppKind,AppState,InstalledApplication,Project} from './types.js';

// Inspect literals in known release markers only. Never invoke a project's PHP
// or import its JS, and never trust a package to select a filesystem path.
const markers:Partial<Record<AppKind,[string,RegExp]>>={
 wordpress:['wp-includes/version.php',/^\s*\$wp_version\s*=\s*['"]([\d.]+)['"]/m],
 woocommerce:['wp-content/plugins/woocommerce/woocommerce.php',/^\s*\*?\s*Version:\s*([\d.]+)\s*$/im],
 joomla:['administrator/manifests/files/joomla.xml',/<version>\s*([\d.]+)\s*<\/version>/i],
 drupal:['core/lib/Drupal.php',/\bconst\s+VERSION\s*=\s*['"]([\d.]+)['"]/],
 grav:['system/defines.php',/\bdefine\(\s*['"]GRAV_VERSION['"]\s*,\s*['"]([\d.]+)['"]/],
 piwigo:['include/constants.php',/\bdefine\(\s*['"]PHPWG_VERSION['"]\s*,\s*['"]([\d.]+)['"]/],
 matomo:['core/Version.php',/\bconst\s+VERSION\s*=\s*['"]([\d.]+)['"]/],
 moodle:['public/version.php',/^\s*\$release\s*=\s*['"]([\d.]+)(?=['"\s])/m],
 opencart:['index.php',/\bdefine\(\s*['"]VERSION['"]\s*,\s*['"]([\d.]+)['"]/],
 dolibarr:['filefunc.inc.php',/\bdefine\(\s*['"]DOL_VERSION['"]\s*,\s*['"]([\d.]+)['"]/],
 yourls:['includes/version.php',/\bdefine\(\s*['"]YOURLS_VERSION['"]\s*,\s*['"]([\d.]+)['"]/],
 kanboard:['app/constants.php',/\bdefine\(\s*['"]APP_VERSION['"]\s*,\s*['"]([\d.]+)['"]/],
 dokuwiki:['VERSION',/^(\d{4}-\d\d-\d\d[a-z]?)(?=\s|$)/]
};
export function installedMarker(root:string,kind:AppKind){
 const def=markers[kind];
 if(!def)return;
 try{
  const web=kind==='drupal'&&lstatSync(plainPath(path.join(root,'web',def[0])),{throwIfNoEntry:false})?.isFile();
  const file=plainPath(path.join(root,web?'web':'',def[0]));
  const info=lstatSync(file);
  if(!info.isFile()||info.nlink!==1||info.size>256*1024)return;
  const version=readFileSync(file,'utf8').match(def[1])?.[1];
  if(version&&/^(?:\d{1,5}(?:\.\d{1,5}){1,3}|\d{4}-\d\d-\d\d[a-z]?)$/.test(version))return version;
 }catch{/* Missing or linked file: show only the original installation version. */}
}
export function observedVersion(state:AppState,project:Project,app:InstalledApplication){
 if(state.settings.privacyMode||state.settings.simulationMode||project.parentProjectId||!markers[app.kind])return;
 try{
  const sites=state.settings.projectsDirectory;
  if(!path.isAbsolute(sites)||!path.isAbsolute(project.path)||path.relative(sites,path.dirname(project.path))!=='')return;
  const root=project.documentRoot||project.path;
  const rel=path.relative(project.path,root);
  if(!path.isAbsolute(root)||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))return;
  if(!/^[a-z0-9][a-z0-9-]{0,39}$/.test(app.slug))return;
  return installedMarker(app.root?root:path.join(root,app.slug),app.kind);
 }catch{return}
}
