export {english230} from './lang230-english';

// Keep the offline DE/FR/ES dictionaries out of the NL/EN startup bundle.
let labels:typeof import('./lang230-catalog').labels|undefined;
export async function prepareLanguage(language:'nl'|'en'|ExtraLanguage){
 if(language==='nl'||language==='en'||labels)return;
 labels=(await import('./lang230-catalog')).labels;
}

export type ExtraLanguage='de'|'fr'|'es';
const columns={de:0,fr:1,es:2} as const;
const templates: [RegExp,string,string,string][]=[
 [/^Check temporary database (wp[a-z0-9]{16,32})\.$/, 'Überprüfe die temporäre Datenbank $1.','Vérifiez la base de données temporaire $1.','Comprueba la base de datos temporal $1.'],
 [/^The WordPress cache is damaged\. Move (wordpress-[\d.]+\.zip) out of (.+) and try again\.$/, 'Der WordPress-Cache ist beschädigt. Verschiebe $1 aus $2 und versuche es erneut.','Le cache WordPress est endommagé. Déplacez $1 hors de $2 et réessayez.','La caché de WordPress está dañada. Mueve $1 fuera de $2 y vuelve a intentarlo.'],
 [/^(\d+(?:\/\d+)?) services running$/, '$1 aktive Dienste','$1 services actifs','$1 servicios activos'],
 [/^(\d+) local projects?$/, '$1 lokale Projekte','$1 projets locaux','$1 proyectos locales'],
 [/^(\d+) projects · (\d+) services running$/, '$1 Projekte · $2 aktive Dienste','$1 projets · $2 services actifs','$1 proyectos · $2 servicios activos'],
 [/^(\d+) restore points$/, '$1 Wiederherstellungspunkte','$1 points de restauration','$1 puntos de restauración'],
 [/^(\d+) rows$/, '$1 Zeilen','$1 lignes','$1 filas'],
 [/^Last: (.+) · code (.+)$/, 'Zuletzt: $1 · Code $2','Dernier : $1 · code $2','Último: $1 · código $2'],
 [/^(\d+) events$/, '$1 Ereignisse','$1 événements','$1 eventos'],
 [/^(\d+) of (\d+) events$/, '$1 von $2 Ereignissen','$1 sur $2 événements','$1 de $2 eventos'],
 [/^Change (.+) port$/, 'Port für $1 ändern','Modifier le port de $1','Cambiar puerto de $1'],
 [/^(\d+) checks completed$/, '$1 Prüfungen abgeschlossen','$1 contrôles effectués','$1 comprobaciones completadas'],
 [/^(\d+) critical items need attention$/, '$1 kritische Punkte prüfen','$1 points critiques à examiner','$1 puntos críticos requieren atención'],
 [/^Version (.+) is fully up to date\.$/, 'Version $1 ist aktuell.','La version $1 est à jour.','La versión $1 está al día.'],
 [/^(\d+) packages$/, '$1 Pakete','$1 paquets','$1 paquetes'],
 [/^Local only at (.+)$/, 'Nur lokal unter $1','En local seulement sur $1','Solo local en $1'],
 [/^Delete (.+) completely\?$/, '$1 vollständig löschen?','Supprimer entièrement $1 ?','¿Eliminar $1 por completo?'],
 [/^Deleting (.+) completely…$/, '$1 wird vollständig gelöscht…','Suppression complète de $1…','Eliminando $1 por completo…'],
 [/^(.+), the project folder, database, SSL and all linked LocalDeck data have been deleted\.$/, '$1, Projektordner, Datenbank, SSL und alle zugehörigen LocalDeck-Daten wurden gelöscht.','$1, le dossier, la base, SSL et les données LocalDeck liées ont été supprimés.','Se eliminaron $1, la carpeta, la base, SSL y todos los datos vinculados de LocalDeck.'],
 [/^Type "(.+)" exactly to confirm complete deletion\.$/, 'Zur Bestätigung der vollständigen Löschung exakt „$1“ eingeben.','Saisissez exactement « $1 » pour confirmer la suppression complète.','Escribe exactamente «$1» para confirmar la eliminación completa.'],
 [/^(\d+) branch environments · (\d+) snapshots · (\d+) mail addresses · (\d+) workers$/, '$1 Branches · $2 Momentaufnahmen · $3 Adressen · $4 Worker','$1 branches · $2 instantanés · $3 adresses · $4 processus','$1 ramas · $2 instantáneas · $3 direcciones · $4 procesos'],
 [/^(\d+) characters · (\d+) replays$/, '$1 Zeichen · $2 Wiederholungen','$1 caractères · $2 relectures','$1 caracteres · $2 repeticiones'],
 [/^LocalDeck ([0-9][\w.-]+) is available$/, 'LocalDeck $1 ist verfügbar','LocalDeck $1 est disponible','LocalDeck $1 está disponible'],
 [/^(\d+(?:\/\d+)?) running$/, '$1 aktiv','$1 actifs','$1 activos'],
 [/^(\d+) minutes$/, '$1 Minuten','$1 minutes','$1 minutos'],
 [/^(\d+) days$/, '$1 Tage','$1 jours','$1 días'],
];
export function localize(value:string, language:ExtraLanguage):string|undefined{
 const col=columns[language];
 if(labels&&Object.hasOwn(labels,value))return labels[value][col];
 if(value.length>400)return;
 for(const [pattern,...choices]of templates){
   if(pattern.test(value))return value.replace(pattern,choices[col]);
 }
 // Only translate complete UI labels, not fragments of filenames, logs or URLs.
 if(labels&&value.endsWith(':')&&Object.hasOwn(labels,value.slice(0,-1)))return labels[value.slice(0,-1)][col]+(language==='fr'?' :':':');
}
