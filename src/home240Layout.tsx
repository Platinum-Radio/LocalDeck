import {ArrowDown,ArrowUp,Check,Columns2,Eye,EyeOff,GripVertical,RectangleHorizontal,RotateCcw} from 'lucide-react';
import {useState} from 'react';
import {defaultLayout,homeCopy,moveWidget,type LayoutEntry,type Widget} from './home240';

type Props={
 layout:LayoutEntry[];update:(layout:LayoutEntry[])=>void;names:Record<Widget,string>;
 t:ReturnType<typeof homeCopy>;done:()=>void;
};
export function LayoutEditor({layout,update,names,t,done}:Props){
 const [drag,grab]=useState<Widget>();
 const [drop,over]=useState<Widget>();
 const visible=layout.filter(w=>!w.hidden).length;
 const smaller=t('Halve breedte','Half width','Halbe Breite','Demi-largeur','Mitad de ancho');
 const larger=t('Volledige breedte','Full width','Volle Breite','Pleine largeur','Ancho completo');
 const move=t('Slepen om te verplaatsen','Drag to reorder','Zum Verschieben ziehen','Glisser pour déplacer','Arrastrar para mover');
 const title=t('Indeling aanpassen','Customize layout','Layout anpassen','Personnaliser','Personalizar diseño');
 return <section className="h24-editor d13-pulse" aria-label={title}>
  <div className="d13-title">
   <h3>{title}</h3>
   <div className="d13-stat">
    <button className="ghost" onClick={()=>update(defaultLayout)}><RotateCcw/>{t('Standaard','Reset','Zurücksetzen','Réinitialiser','Restablecer')}</button>
    <button className="primary" onClick={done}><Check/>{t('Klaar','Done','Fertig','Terminé','Listo')}</button>
   </div>
  </div>
  {layout.map((w,i)=>{
   const change=(patch:Partial<Pick<LayoutEntry,'wide'|'hidden'>>)=>update(layout.map(item=>item===w?{...w,...patch}:item));
   const name=names[w.id];
   return <div key={w.id} className="h24-row" data-target={drop===w.id} data-hidden={w.hidden}
    onDragOver={e=>{if(drag){e.preventDefault();over(w.id)}}}
    onDrop={e=>{if(drag){e.preventDefault();update(moveWidget(layout,drag,i));grab(undefined);over(undefined)}}}>
    <span className="h24-grip" draggable title={move}
     onDragStart={e=>{grab(w.id);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/localdeck-widget',w.id)}}
     onDragEnd={()=>{grab(undefined);over(undefined)}}><GripVertical/>{name}</span>
    <div>
     <button title={name+' · '+t('Omhoog','Move up','Nach oben','Monter','Subir')} disabled={!i} onClick={()=>update(moveWidget(layout,w.id,i-1))}><ArrowUp/></button>
     <button title={name+' · '+t('Omlaag','Move down','Nach unten','Descendre','Bajar')} disabled={i===layout.length-1} onClick={()=>update(moveWidget(layout,w.id,i+1))}><ArrowDown/></button>
     <button className="h24-width" title={name+' · '+(w.wide?smaller:larger)} onClick={()=>change({wide:!w.wide})}>
      {w.wide?<RectangleHorizontal/>:<Columns2/>}{w.wide?'100%':'50%'}
     </button>
     <button title={name+' · '+(w.hidden?t('Tonen','Show','Anzeigen','Afficher','Mostrar'):t('Verbergen','Hide','Ausblenden','Masquer','Ocultar'))}
      disabled={!w.hidden&&visible===1} onClick={()=>change({hidden:!w.hidden})}>{w.hidden?<EyeOff/>:<Eye/>}</button>
    </div>
   </div>;
  })}
 </section>;
}
