import {it,expect} from 'vitest';
import {actionError} from '../src/actionFeedback';

it('turns a raw IPC error into a specific instruction for both UI languages',()=>{
 const err=new Error("Error invoking remote method 'service:toggle': Error: MySQL: poort 3308 is bezet door mysqld.exe (PID 456).");
 expect(actionError(err,'nl')).toContain('Poorten controleren');
 expect(actionError(err,'en')).toMatch(/MySQL.*3308.*check ports/);
 expect(actionError(err,'en')).not.toContain('remote method');
});
it('does not drop information about completed updates or incomplete recovery',()=>{
 expect(actionError('Werkruimte opgeslagen, maar schijfruimte op.','nl')).toContain('opgeslagen');
 expect(actionError('Apache-route niet bereikbaar: een.local. Herstel onvolledig: Windows-hosts.','en')).toMatch(/Recovery incomplete.*Windows-hosts/);
});
it('redacts secrets and stack frames and gives local DNS and folder guidance',()=>{
 const text=actionError('Error: mislukt https://me:private@site.local/ token=private\n at C:\\User\\path','nl');
 expect(text).not.toMatch(/private|User/);
 expect(actionError('Geen lokale DNS-verwijzing voor demo.local','nl')).toMatch(/demo.local.*Domeinen/);
 expect(actionError('De websitemap ontbreekt.','en')).toContain('Keep the database');
 expect(actionError('ENOSPC: write failed','en')).toContain('drive is full');
 expect(actionError('Failed to fetch','nl')).toContain('Geen verbinding');
});
