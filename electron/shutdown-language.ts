// Shared by service errors in the dashboard and the native quit dialog.
const errors=new Map<string,string>([
 ['Wacht tot de lopende servicewijziging is afgerond en sluit LocalDeck opnieuw af.','Wait for the current service operation to finish, then quit LocalDeck again.'],
 ['Er wordt nog een automatisch herstelpunt gemaakt. Sluit straks opnieuw af.','An automatic restore point is still being created. Try quitting again later.'],
 ['Apache kon niet normaal afsluiten. Controleer het logboek en probeer het opnieuw. Er is niets geforceerd gestopt.','Apache could not shut down normally. Check the log and try again. No processes were forced to stop.'],
 ['De eerder gestarte service is niet meer aantoonbaar van LocalDeck. Er is niets gestopt.','LocalDeck could not verify ownership of the previous service. Nothing was stopped.'],
 ['De eerder gestarte service kon niet veilig worden afgesloten. Controleer de servicestatus.','The previous service could not be stopped safely. Check its status.'],
 ['Onbekende servicesessie.','Unknown service session.'],
 ['MySQL niet gestopt: datamap, poort of proces hoort niet bij deze LocalDeck-installatie.','MySQL was not stopped: the data directory, port or process does not belong to this installation.'],
 ['MySQL blijft actief: de verbindingen en transacties konden niet betrouwbaar worden gecontroleerd.','MySQL is still running: its connections and transactions could not be verified.'],
 ['MySQL blijft actief: de lokale databasegegevens konden niet veilig worden gelezen.','MySQL is still running: the local database credentials could not be read safely.'],
 ['MySQL-afsluiting niet bevestigd. Geen serverproces geforceerd gestopt. Controleer het logboek en probeer opnieuw.','MySQL shutdown was not confirmed. No server was forced to stop. Check the log and try again.'],
 ['De MySQL-server is tijdens het afsluiten gewijzigd. Controleer de status.','The MySQL server changed during shutdown. Check its status.'],
 ['MySQL sluit nog af. Wacht en probeer het opnieuw; het proces is niet geforceerd gestopt.','MySQL is still shutting down. Wait and try again. The process was not forced to stop.']
]);
export function shutdownMessage(value:string){
 const message=errors.get(value);
 if(message)return message;
 const busy=value.match(/^MySQL blijft actief: (\d+) andere verbinding\(en\), (\d+) open transactie\(s\)\. Sluit databaseclients en probeer het opnieuw\.$/);
 if(busy)return 'MySQL is still running. Other connections: '+busy[1]+'. Open transactions: '+busy[2]+'. Close database clients and try again.';
 const owner=value.match(/^(Apache|MySQL) niet (?:geforceerd )?gestopt: de (?:eigenaar van|server op) poort (\d+) is niet bevestigd als het eigen LocalDeck-proces\./);
 if(owner)return owner[1]+' was not stopped: LocalDeck could not verify ownership of port '+owner[2]+'. Check the log.';
 const port=value.match(/^MySQL blijft actief: de lokale server op poort (\d+) kon niet worden gecontroleerd\.$/);
 if(port)return 'MySQL is still running: the local server on port '+port[1]+' could not be verified.';
}
