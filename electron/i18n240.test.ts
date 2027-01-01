import {describe,expect,it} from 'vitest';
import {translateText} from '../src/i18n';
import {dynamic240,lang240} from '../src/lang240';

describe('LocalDeck 2.4 Dutch and English controls',()=>{
 it('renders the workspace, appearance, transfers and service controls in both languages',()=>{
  for(const [nl,en] of Object.entries(lang240)){
   expect(en.trim(),nl).not.toBe('');
   expect(translateText(nl,'en'),nl).toBe(en);
   expect(translateText(nl,'nl'),nl).toBe(nl);
  }
  expect(translateText(' Uiterlijk ','en')).toBe(' Appearance ');
  expect(translateText('Standaardwaarden','en')).toBe('Restore defaults');
  expect(translateText('Website importeren','en')).toBe('Import site');
  expect(translateText('Geen belangrijke meldingen.','en')).toBe('No important notifications.');
 });
 it.each([
  ['PHP wordt gestart…','Starting PHP…'],
  ['Apache niet gestopt: de eigenaar van poort 80 is niet bevestigd als het eigen LocalDeck-proces.','Apache was not stopped: LocalDeck could not verify ownership of port 80. Check the log.'],
  ['MySQL blijft actief: 3 andere verbinding(en), 2 open transactie(s). Sluit databaseclients en probeer het opnieuw.','MySQL is still running. Other connections: 3. Open transactions: 2. Close database clients and try again.'],
  ['Services nodig: Apache, PHP','Services needed: Apache, PHP'],
  ['5 van 6 services zijn actief.','5 of 6 services running.'],
  ['Geen externe conflicten. 1 poort is momenteel in gebruik door LocalDeck.','No external conflicts. LocalDeck is using 1 port.'],
  ['Geen externe conflicten. 5 poorten zijn momenteel in gebruik door LocalDeck.','No external conflicts. LocalDeck is using 5 ports.'],
  ['MySQL: poort 3308 is bezet door mysqld.exe (PID 53812). Gebruik Poorten controleren.','MySQL: Port 3308 is in use by mysqld.exe (PID 53812). Use Check ports.'],
  ['poort 3308 is bezet door mysqld.exe (PID 53812). Gebruik Poorten controleren.','Port 3308 is in use by mysqld.exe (PID 53812). Use Check ports.'],
  ['Apache kan niet starten: HTTPS-poort 443 is bezet door httpd.exe (PID 123).','Apache cannot start: HTTPS port 443 is in use by httpd.exe (PID 123).'],
  ['Apache kan niet starten: projectpoort 443 (Mijn projecten) is bezet.','Apache cannot start: project port 443 (Mijn projecten) is in use.'],
  ['Installeer eerst PHP 8.5.','Install PHP 8.5 first.'],
  ['faboo_2027 herstellen vanuit deze back-up?','Restore faboo_2027 from this backup?']
 ])('translates %s without changing identifiers',(nl,en)=>{
  expect(translateText(nl,'en')).toBe(en);
  expect(translateText(nl,'nl')).toBe(nl);
 });
 it('does not partially match user text or translate paths',()=>{
  expect(dynamic240('Mijn website — Poort van MySQL wijzigen…')).toBeUndefined();
  expect(dynamic240('Mijn projecten')).toBeUndefined();
  expect(translateText('D:\\Mijn projecten\\poort','en')).toBe('D:\\Mijn projecten\\poort');
 });
});
