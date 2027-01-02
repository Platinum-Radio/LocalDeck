import {readdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import type {AppLanguage,Project} from './types.js';
import {plainPath} from './removal-safety.js';

// Adding and bootstrapping a site can create a capsule and a private env file.
const metadata=new Set(['.localdeck.json','.localdeck.yml','.localdeck.lock.json','.env.localdeck']);
// Apache on Windows can consult .htaccess all the way up the drive.
// Isolate each vhost from unrelated parent rules but keep overrides in
// the actual DocumentRoot (the more specific Directory section).
export function projectBoundary(root:string,workspace:string){
 const volume=path.parse(root).root.replaceAll('\\','/');
 const dirs=new Set([volume]);
 const relative=path.relative(workspace,root);
 if(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative))dirs.add(workspace);
 return [...dirs].filter(Boolean).map(dir=>'<Directory "'+dir+'">\n  AllowOverride None\n </Directory>').join('\n ');
}
function emptySite(project:Project){
 if(project.installedApps?.length||project.template&&project.template!=='custom')return false;
 const root=project.documentRoot||project.path;
 if(path.resolve(root)!==path.resolve(project.path))return false;
 try{
  return readdirSync(plainPath(root),{withFileTypes:true}).every(item=>item.isFile()&&metadata.has(item.name));
 }catch{return false}
}

function page(language:AppLanguage){
 const nl=language==='nl',title=nl?'Je lokale website is klaar':'Your local site is ready';
 const lead=nl?'Zet je bestanden in de websitemap. Maak voor de startpagina een bestand met de naam':'Add your files to the site folder. Name your homepage';
 const end=nl?'Vernieuw daarna deze pagina. Je eigen website verschijnt meteen.':'Refresh this page to see your own site.';
 return `<!doctype html>
<html lang="${nl?'nl':'en'}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title} · LocalDeck</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;color:#eff2ff;background:#0d101b;font:1rem/1.65 system-ui,sans-serif}
main{max-width:36rem;padding:clamp(24px,6vw,48px);background:#171c2c;border:1px solid #343953;border-radius:20px}
strong{display:flex;align-items:center;gap:10px;color:#87edcf}
strong:before{content:"";width:10px;height:10px;background:currentColor;border-radius:50%}
h1{font-size:clamp(1.7rem,5vw,2.4rem);line-height:1.15;letter-spacing:-.03em}
p{color:#c4cce1;margin-bottom:0}
code{white-space:nowrap;color:#d9d4ff;background:#302d4e;border-radius:5px;padding:2px 6px}
</style></head>
<body><main><strong>LocalDeck</strong><h1>${title}</h1>
<p>${lead} <code>index.html</code> ${nl?'of':'or'} <code>index.php</code>.</p>
<p>${end}</p></main></body></html>`;
}

// Use mod_dir's last-choice index only for "/", never for nested directories.
// Check .htaccess per request, so new front controllers take over immediately.
export function welcomeConfig(project:Project,devDirectory:string,language:AppLanguage){
 if(!emptySite(project))return '';
 const file=plainPath(path.join(devDirectory,'welcome.html'));
 writeFileSync(file,page(language));
 const dir=devDirectory.replaceAll('\\','/');
 return `<If "%{REQUEST_URI} == '/' && ! -f '%{DOCUMENT_ROOT}/.htaccess'">
  DirectoryIndex index.php index.html /__localdeck-welcome.html
 </If>
 AliasMatch "^/__localdeck-welcome[.]html$" "${dir}/welcome.html"
 <Directory "${dir}">
  AllowOverride None
  <Files "welcome.html">
   Require expr "%{IS_SUBREQ} == 'true'"
   ForceType text/html
   <IfModule headers_module>
    Header always set Cache-Control "no-store"
    Header always set X-LocalDeck-Welcome "1"
   </IfModule>
  </Files>
 </Directory>`
}
