// Make common failures actionable without exposing IPC internals, stack
// traces, connection URIs or command-line secrets in a desktop notification.
export function actionError(reason:unknown, language:string='nl'){
 const en=language!=='nl';
 const msg=(nl:string,english:string)=>en?english:nl;
 const raw=reason instanceof Error?reason.message:String(reason??'');
 const clean=raw.replace(/^(?:Error:\s*)?(?:Error invoking remote method '[^']+':\s*)?(?:(?:Type)?Error:\s*)?/i,'')
  .split(/\r?\n\s*(?:at\s|#\d+|Traceback|Stack trace:)/i)[0]
  .replace(/[\w+.-]+:\/\/[^\s/]+@/g,'…@')
  .replace(/((?:password|wachtwoord|passwd|secret|token|authorization|api[_-]?key)\s*[:=]\s*).*/gi,'$1••••')
  .replace(/\s+/g,' ').trim();
 // Preserve partial-success and recovery instructions, never suggest a
 // blind retry of a change that may already have been made.
 if(/herstel onvolledig|herstelmap:|incomplete recovery|recovery incomplete/i.test(clean))
  return msg('Herstel niet voltooid. Controleer het logboek voordat je verdere wijzigingen maakt.','Recovery incomplete. Check the log before making any more changes.')+' '+clean.slice(-360);
 if(/opgeslagen|is bewaard|already saved|has been saved|succeeded but/i.test(clean))return clean;
 const port=clean.match(/(?:poort|port)\s+(\d{1,5})\b/i)?.[1];
 const service=clean.match(/\b(Apache|MySQL|PHP|Mailpit|Redis|phpMyAdmin)\b/i)?.[0];
 const prefix=service?service+' · ':'';
 const host=clean.match(/\b[a-z0-9][a-z0-9.-]*\.(?:local|test|localhost)\b/i)?.[0];
 const target=host?host+' · ':'';
 if(port&&/bezet|al in gebruik|in use|EADDRINUSE/i.test(clean))
  return prefix+msg('Poort '+port+' is bezet. Kies bij Services voor ‘Poorten controleren’ om te zien welk programma de poort gebruikt.',
   'Port '+port+' is busy. In Services, check ports to see which program is using it.');
 if(/ENOSPC|schijfruimte (?:op|over)|disk full|no space left/i.test(clean))
  return msg('De schijf is vol. Maak ruimte vrij en controleer de laatste bewerking in het logboek.',
   'The drive is full. Free up space and check the last operation in the log.');
 if(/lokale domeinen nog niet|geen lokale DNS|windows-hostsbestand|ENOTFOUND.*\.(?:local|test)\b/i.test(clean))
  return target+msg('De lokale naam verwijst niet naar deze pc. Controleer het adres bij Domeinen & PHP en synchroniseer opnieuw.',
   'The local name does not resolve to this PC. Check the address in Domains & PHP, then sync again.');
 if(/Apache-route niet bereikbaar|Apache-configuratie (?:kon niet|is niet geldig|is ongeldig)/i.test(clean))
  return target+msg('Apache kon de website niet bevestigen. Controleer het adres en bekijk het Apache-logboek bij Services.',
   'Apache could not verify the site. Check the address and review the Apache log in Services.');
 if(/projectmap ontbreekt|websitemap ontbreekt|projectmap of document root bestaat niet/i.test(clean))
  return msg('De websitemap ontbreekt. Controleer de schijf en de locatie bij Websites. Verwijder de database niet als je de map wilt terugzetten.',
   'The site folder is missing. Check the drive and the location in Websites. Keep the database if you plan to restore the folder.');
 if(/^(?:Error: )?Failed to fetch$|^fetch failed$|net::ERR_INTERNET_DISCONNECTED/i.test(clean))
  return msg('Geen verbinding met de gevraagde dienst. Controleer de verbinding en probeer het opnieuw.',
   'Could not reach the requested service. Check the connection and try again.');
 if(/^(?:EPERM|EACCES)\b/i.test(clean))
  return msg('Geen toegang tot het bestand. Controleer de maprechten en sluit programma’s die het bestand gebruiken.',
   'Cannot access the file. Check folder permissions and close programs using the file.');
 return clean?(clean.length>520?clean.slice(0,517)+'…':clean):
  msg('De actie is niet voltooid. Bekijk het logboek voor details.','The action was not completed. Check the log for details.');
}
