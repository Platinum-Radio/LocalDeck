import {it,expect} from 'vitest';
import {appDefaults} from './catalog-options.js';
import {packRecipe,unpackRecipe} from './catalog-recipe.js';
import {applicationInput,applicationAdmin} from './applications.js';
it('round trips a preset without private fields and rejects a tampered file',()=>{
 const card={...appDefaults[0],name:'Studio één',password:'EXCLUDED',hidden:true};
 const zip=packRecipe(card);
 expect(zip.includes('EXCLUDED')).toBe(false);
 expect(unpackRecipe(zip)).toMatchObject({name:card.name,kind:'wordpress',hidden:false});
 zip[80]^=1;
 expect(()=>unpackRecipe(zip)).toThrow();
});
it('checks all 25 real catalog choices, including terms, login rules and administrator paths',()=>{
 expect(new Set(appDefaults.map(e=>e.kind)).size).toBe(25);
 for(const e of appDefaults){
  const input={kind:e.kind,projectId:'$new',slug:'testsite',newProject:'Testsite',title:'Test',username:'studio',password:'test_password!23',email:'studio@example.org'};
  if(e.kind==='moodle')expect(()=>applicationInput(input)).toThrow(/licentie/);
  expect(()=>applicationInput({...input,licenseAccepted:true})).not.toThrow();
 }
 expect(applicationAdmin({kind:'mediawiki',title:'X',slug:'test',version:'1',installedAt:''})).toBe('index.php?title=Special:UserLogin');
});
