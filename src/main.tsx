import React from'react';import{createRoot}from'react-dom/client';import'./styles.css';import'./database.css';import'./brand.css';import'./v03.css';import'./v04.css';import'./v05.css';import'./v06.css';import'./v07.css';import'./v08.css';import'./v09.css';import'./v10.css';import'./rollback.css';import'./settings.css';import'./updates.css';import'./v11.css';import'./v12.css';import Shell from'./Shell';

import './v13.css';
import './workspace240.css';
import {effectiveLanguage} from './i18n';
import {prepareLanguage} from './lang230';

const root=createRoot(document.getElementById('root')!);

function LoadFailure(){
 const en=!navigator.language.toLowerCase().startsWith('nl');
 return <div className="loader" role="alert">
  {en?'Could not load this view. Reload LocalDeck to try again.':'Dit scherm kon niet laden. Laad LocalDeck opnieuw om het nog eens te proberen.'}
  <button className="primary" onClick={()=>location.reload()}>{en?'Reload':'Opnieuw laden'}</button>
 </div>;
}

class ShellBoundary extends React.Component<React.PropsWithChildren,{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true}}
 render(){return this.state.failed?<LoadFailure/>:this.props.children}
}

async function start(){
 if(import.meta.env.DEV&&!window.localdeck){const{installBrowserPreview}=await import('./browserPreview');installBrowserPreview()}
 // Resolve a saved DE, FR or ES preference before the first synchronous
 // translation lookup. NL/EN never load the additional language module.
 await prepareLanguage(effectiveLanguage('en'));
 root.render(<React.StrictMode><ShellBoundary><Shell/></ShellBoundary></React.StrictMode>);
}

void start().catch(()=>root.render(<LoadFailure/>));
