import {compareVersions} from './versions.js';

const endpoint='https://localdeck.nl/api/version.php';
const maxBytes=1024;
const stable=/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;

export const downloadsPage=(language:string)=>
  'https://localdeck.nl/downloads.php?lang='+(language==='en'?'en':'nl');

// Informational only: nothing from the server is used as a URL, file or command.
export async function checkPublishedVersion(installed:string, request:(url:string,options:RequestInit)=>Promise<Response>){
  const response=await request(endpoint,{
    method:'GET',cache:'no-store',credentials:'omit',redirect:'error',
    headers:{Accept:'application/json'},signal:AbortSignal.timeout(8000)
  });
  const invalid=()=>new Error('Invalid version response');
  if(response.status!==200||response.redirected||(response.url&&response.url!==endpoint)||
     !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')||
     Number(response.headers.get('content-length'))>maxBytes||!response.body)throw invalid();
  const reader=response.body.getReader();
  const bytes=new Uint8Array(maxBytes);
  let length=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(value.length>maxBytes-length)throw invalid();
      bytes.set(value,length);
      length+=value.length;
    }
  }finally{await reader.cancel().catch(()=>{});}
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length)));
  if(!data||data.schemaVersion!==1||typeof data.version!=='string'||
     !stable.test(data.version)||Object.keys(data).length!==2)throw invalid();
  const latestVersion:string=data.version;
  const status=compareVersions(latestVersion,installed)>0?'available' as const:'current' as const;
  return {status,latestVersion};
}
