import {describe,expect,it,vi,afterEach,beforeAll} from 'vitest';
import {prepareLanguage} from '../src/lang230';
import {interfaceLanguages,effectiveLanguage,localeFor,translateText} from '../src/i18n';
import {labels} from '../src/lang230-catalog';

afterEach(()=>vi.unstubAllGlobals());

describe('Desktop languages 2.3',()=>{
 beforeAll(async()=>{for(const lang of interfaceLanguages)await prepareLanguage(lang)});
 it('exposes five distinct Windows languages and locales',()=>{
  expect(interfaceLanguages.map(l=>localeFor(l))).toEqual(['nl-NL','en-US','de-DE','fr-FR','es-ES']);
  expect(interfaceLanguages.map(l=>translateText('Instellingen',l))).toEqual(['Instellingen','Settings','Einstellungen','Paramètres','Configuración']);
  expect(interfaceLanguages.map(l=>translateText('Toepassingen',l))).toEqual(['Toepassingen','Applications','Anwendungen','Applications','Aplicaciones']);
 });
 it('accepts stored desktop languages only for the English base',()=>{
  vi.stubGlobal('localStorage',{getItem:()=> 'de'});
  expect(effectiveLanguage('en')).toBe('de');
  expect(effectiveLanguage('nl')).toBe('nl');
  vi.stubGlobal('localStorage',{getItem:()=> 'unexpected'});
  expect(effectiveLanguage('en')).toBe('en');
 });
 it('localizes installation, validation and recovery messages without translating paths or database names',()=>{
  expect(translateText('Zoek een toepassing…','en')).toBe('Search applications…');
  expect(translateText('Eigen database en gebruiker worden automatisch aangemaakt.','de')).toBe('Eine eigene Datenbank samt Benutzer wird automatisch angelegt.');
  expect(translateText('Kies een wachtwoord van 12–256 tekens zonder spaties aan het begin of einde.','fr')).toContain('12 à 256 caractères');
  expect(translateText('De WordPress-cache is beschadigd. Verplaats wordpress-7.2.zip uit D:\\Mijn projecten\\cache en probeer opnieuw.','es')).toBe('La caché de WordPress está dañada. Mueve wordpress-7.2.zip fuera de D:\\Mijn projecten\\cache y vuelve a intentarlo.');
  expect(translateText('Controleer de tijdelijke database wpblog1234567890abcdef.','de')).toBe('Überprüfe die temporäre Datenbank wpblog1234567890abcdef.');
  expect(translateText('Kies eerst PHP 8 voor dit project.','nl')).toBe('Kies eerst PHP 8 voor dit project.');
 });
 it('translates Dutch labels, English labels and service counts, not data',()=>{
  expect(translateText(' 3 services actief ','de')).toBe(' 3 aktive Dienste ');
  expect(translateText('Check voor updates','fr')).toBe('Rechercher des mises à jour');
  expect(translateText('Check for updates','es')).toBe('Buscar actualizaciones');
  expect(translateText('LocalDeck 2.4.0 is available','fr')).toBe('LocalDeck 2.4.0 est disponible');
  expect(translateText('D:\\www\\example.test','fr')).toBe('D:\\www\\example.test');
  expect(translateText('constructor','fr')).toBe('constructor');
 });
 it('has a complete language tuple for each translated key',()=>{
  for(const [key,row] of Object.entries(labels)){
   expect(row.length,key).toBe(3);
   expect(row.every(cell=>!!cell.trim()),key).toBe(true);
  }
  for(const key of ['Websites','Domeinen & PHP','Services','Databases','E-mail','Back-ups','Publiceren','Gereedschappen','Meldingen','Instellingen','Laatste services hervatten','Volledig afsluiten','Adres testen','SHA-256 van de uitgever']){
   expect(Object.hasOwn(labels,translateText(key,'en')),key).toBe(true);
  }
 });
});
