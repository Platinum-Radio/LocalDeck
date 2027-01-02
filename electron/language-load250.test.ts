import {afterEach,expect,it,vi} from 'vitest';

afterEach(()=>{vi.unstubAllGlobals();vi.resetModules()});

it('runs NL and EN without opening the extra dictionary and loads DE/FR/ES on demand',async()=>{
 const loaded=vi.fn();
 vi.doMock('../src/lang230-catalog',async()=>{
  loaded();
  return vi.importActual('../src/lang230-catalog');
 });
 try{
  const {prepareLanguage}=await import('../src/lang230');
  const {saveUiLanguage,translateText,effectiveLanguage}=await import('../src/i18n');
  const updateSettings=vi.fn(async(settings:{language:string})=>({settings}));
  vi.stubGlobal('window',{localdeck:{updateSettings},dispatchEvent:vi.fn()});
  await prepareLanguage('nl');
  await prepareLanguage('en');
  expect(translateText('Instellingen','en')).toBe('Settings');
  expect(loaded).not.toHaveBeenCalled();
  await saveUiLanguage('de');
  expect(translateText('Instellingen',effectiveLanguage('en'))).toBe('Einstellungen');
  await saveUiLanguage('fr');
  expect(translateText('Instellingen',effectiveLanguage('en'))).toBe('Paramètres');
  await saveUiLanguage('es');
  expect(translateText('Instellingen',effectiveLanguage('en'))).toBe('Configuración');
  expect(loaded).toHaveBeenCalledOnce();
 }finally{vi.doUnmock('../src/lang230-catalog')}
});

it('uses a stored extra language before the first translated screen',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=> 'fr'});
 const {prepareLanguage}=await import('../src/lang230');
 const {translateText,effectiveLanguage}=await import('../src/i18n');
 await prepareLanguage(effectiveLanguage('en'));
 expect(translateText('Instellingen',effectiveLanguage('en'))).toBe('Paramètres');
});
