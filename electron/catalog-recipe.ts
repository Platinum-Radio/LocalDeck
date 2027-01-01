import {crc32,inflateRawSync} from 'node:zlib';
import type {CatalogEntry} from './catalog-options.js';
import {normalizeEntry} from './catalog-store.js';

// A portable recipe names one built-in installer. No scripts or database
// credentials can be supplied; the official archive is still verified.
const filename=Buffer.from('localdeck.json');
export function packRecipe(item:CatalogEntry){
 const {id,hidden,popular,rank,package:pkg,...fields}=normalizeEntry(item);
 if(pkg)throw Error('Externe pakketten worden op LocalDeck.nl beheerd.');
 const data=Buffer.from(JSON.stringify({format:'localdeck:1',...fields}));
 const header=Buffer.alloc(30+filename.length),center=Buffer.alloc(46+filename.length),end=Buffer.alloc(22);
 header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);
 header.writeUInt32LE(crc32(data),14);header.writeUInt32LE(data.length,18);
 header.writeUInt32LE(data.length,22);header.writeUInt16LE(filename.length,26);filename.copy(header,30);
 center.writeUInt32LE(0x02014b50);center.writeUInt16LE(20,4);header.copy(center,6,4,30);filename.copy(center,46);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
 end.writeUInt32LE(center.length,12);end.writeUInt32LE(header.length+data.length,16);
 return Buffer.concat([header,data,center,end]);
}
export function unpackRecipe(data:Buffer){
 const bad=():never=>{throw Error('Kies een officieel pakket of een LocalDeck-ZIP met één localdeck.json.')};
 const end=data.length-22;
 if(end<90||end>1000000||data.readUInt32LE(0)!==0x04034b50||data.readUInt32LE(end)!==0x06054b50||
   data.readUInt16LE(end+8)!==1||data.readUInt16LE(end+10)!==1||data.readUInt16LE(6)&~2054)return bad();
 const offset=30+data.readUInt16LE(26)+data.readUInt16LE(28),length=data.readUInt32LE(18);
 if(offset+length!==data.readUInt32LE(end+16)||offset+length+46>end||
   !data.subarray(30,30+data.readUInt16LE(26)).equals(filename))return bad();
 const method=data.readUInt16LE(8),payload=data.subarray(offset,offset+length);
 const raw=method===0?payload:method===8?inflateRawSync(payload,{maxOutputLength:900000}):bad();
 if(raw.length!==data.readUInt32LE(22)||crc32(raw)!==data.readUInt32LE(14))return bad();
 const entry=JSON.parse(raw.toString('utf8'));
 if(entry?.format!=='localdeck:1'||Object.keys(entry).some(k=>!['format','kind','name','description','slug','category','logo','screenshot'].includes(k)))return bad();
 return normalizeEntry({...entry,id:entry.kind,hidden:false});
}
