/** Native editor intent codec only: no tool, write or approval. Live validates
 * the actual native models a second time against its frozen, owned receipt. */
const obj=(v:unknown):Record<string,any>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,any>:{};
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
const key=(v:unknown)=>typeof v==='string'&&/^(draft:)?[a-zA-Z0-9_-]{1,100}$/.test(v);
const text=(v:unknown,n=1000)=>typeof v==='string'&&v.length<=n;
const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v);
const bounded=(v:unknown):boolean=>v===null||typeof v==='boolean'||finite(v)||text(v,4000)||Array.isArray(v)&&v.length<=128&&v.every(bounded)||!!v&&typeof v==='object'&&Object.keys(v).length<=40&&Object.values(v).every(bounded);
const rowKeys='role channel label source microphone di destination bus quantity resolution ratio position notes console stagebox connector equipment_reference_id frequency_hz evidence mass_kg declared_capacity_kg responsible observation human_review support_id linked_stage_object_id linked_stage_revision status'.split(' ');
const productionKeys='section field label value date time quantity responsible provided_by notes status depends_on related_domains end_time team phase availability document_ids transport_details accommodation_details catering_details'.split(' ');
const routeKeys='source_id destination_id connector source_port destination_port signal_format distance_m transport cable intermediate_ids active_gbit_s overhead_factor compression_ratio capacity_gbit_s max_length_m evidence notes status'.split(' ');
const commands=['BIND_GDTF_PROFILE','CHANGE_FIXTURE_MODE','ASSIGN_DMX_PATCH','REMOVE_DMX_PATCH','SELECT_VARIANT'];

export function validNativeProposal(a:Record<string,any>,context:Record<string,unknown>):boolean {
 const all=obj(context.native);
 if(!bounded(a))return false;
 if(a.kind==='project_computation'){
  const offered=obj(obj(all.computations)[a.domain]);
  return exact(a,['kind','domain'])&&['lighting','sound','video','production'].includes(a.domain)&&
   typeof offered.inputRevision==='string'&&offered.inputRevision.length>0&&offered.effect==='persist_calculation_and_draft';
 }
 if(a.kind==='software_preparation'){
  const offered=obj(obj(all.software_preparation)[a.connector]),operations=obj(offered.operations),params=obj(a.parameters);
  const contract=obj(operations[a.capability]),fields=contract.fields,required=contract.required;
  return exact(a,['kind','connector','capability','parameters'])&&typeof a.connector==='string'&&typeof a.capability==='string'&&
   a.parameters!==null&&typeof a.parameters==='object'&&!Array.isArray(a.parameters)&&
   offered.mode==='offline_only'&&offered.networkIO===false&&Array.isArray(fields)&&Array.isArray(required)&&
   Object.keys(params).length<=6&&exact(params,fields)&&required.every(k=>Object.hasOwn(params,k))&&JSON.stringify(params).length<=1500&&
   Object.values(params).every(v=>v===null||typeof v==='boolean'||finite(v)||text(v,1000));
 }
 if(a.kind==='worksheet_update'){
  const c=obj(all[a.domain]);if(!c.rows||!['sound','video','structure','production'].includes(a.domain)||!exact(a,['kind','domain','rows','routes']))return false;
  const rows=a.rows??[],routes=a.routes??[];
  if(!Array.isArray(rows)||!Array.isArray(routes)||rows.length>20||routes.length>20||!rows.length&&!routes.length)return false;
  const keys=rows.map((r:any)=>obj(r).key),known=new Set(c.rows.map((r:any)=>r.id));
  if(new Set(keys).size!==keys.length||!keys.every(key))return false;
  const ids=new Set([...known,...keys.filter((k:string)=>k.startsWith('draft:'))]);
  for(const r of rows){const v=obj(r.values);
   if(!exact(obj(r),['key','values'])||!ids.has(r.key)||!Object.keys(v).length||!exact(v,a.domain==='production'?productionKeys:rowKeys)||
      (v.status??'to_verify')!=='to_verify'||v.availability==='confirmed'||(v.human_review??'not_reviewed')!=='not_reviewed'||
      ['declared_capacity_kg','linked_stage_object_id','linked_stage_revision'].some(k=>v[k]!=null&&v[k]!==''))return false;
   if(v.depends_on!==undefined&&(!Array.isArray(v.depends_on)||!v.depends_on.every((k:any)=>ids.has(k))))return false;
  }
  return routes.every((r:any)=>['sound','video'].includes(a.domain)&&exact(obj(r),routeKeys)&&(r.status??'to_verify')==='to_verify'&&
   [r.source_id,r.destination_id,...(r.intermediate_ids??[])].every(k=>ids.has(k)));
 }
 if(a.kind==='light_design_command'){
  if(!exact(a,['kind','command_type','target_variant_id','target_object_id','payload'])||!commands.includes(a.command_type))return false;
  const c=obj(all.light_patch),variant=(c.variants??[]).find((v:any)=>v.id===a.target_variant_id),p=obj(a.payload);
  if(!variant)return false;
  const f=variant.fixtures.find((v:any)=>v.id===a.target_object_id);
  if(a.command_type==='BIND_GDTF_PROFILE')return !!f&&exact(p,['source_id','canonical_id'])&&text(p.canonical_id,300)&&/^interop-src-sha256-[a-f0-9]{64}$/.test(p.source_id)&&(c.profiles??[]).some((v:any)=>v.source_id===p.source_id&&v.canonical_id===p.canonical_id);
  if(a.command_type==='CHANGE_FIXTURE_MODE')return !!f&&exact(p,['mode'])&&f.modes.some((m:any)=>m.name===p.mode);
  if(a.command_type==='SELECT_VARIANT')return exact(p,['variant_id'])&&p.variant_id===variant.id;
  if(!variant.fixtures.some((f:any)=>f.id===p.fixture_placement_id))return false;
  if(a.command_type==='REMOVE_DMX_PATCH')return exact(p,['fixture_placement_id']);
  return exact(p,['fixture_placement_id','universe_id','start_address','endpoint_id'])&&variant.universes.includes(p.universe_id)&&Number.isInteger(p.start_address)&&p.start_address>=1&&p.start_address<=512;
 }
 if(a.kind!=='light_programme'||!exact(a,['kind','cues','groups','presets']))return false;
 const c=obj(all.light_programme);if(!c.fixtures)return false;
 const fixtures=new Map(c.fixtures.map((f:any)=>[f.id,f]));let count=0;
 for(const kind of ['cues','groups','presets']){
  const edits=a[kind]??[];if(!Array.isArray(edits)||edits.length>8||new Set(edits.map(r=>obj(r).key)).size!==edits.length)return false;
  count+=edits.length;
  for(const edit of edits){const v=obj(edit.values);
   if(!exact(obj(edit),['key','values'])||!key(edit.key)||!edit.key.startsWith('draft:')&&!c[kind].some((r:any)=>r.id===edit.key)||!text(v.name,100)||!v.name)return false;
   if(kind==='groups'){
    if(!exact(v,['name','fixture_ids'])||!Array.isArray(v.fixture_ids)||!v.fixture_ids.length||!v.fixture_ids.every((id:any)=>fixtures.has(id)))return false;
   }else{
    if(!exact(v,kind==='cues'?['name','duration_s','fade_s','fixtures']:['name','fixtures']))return false;
    if(kind==='cues'&&(!finite(v.duration_s)||v.duration_s<=0||v.duration_s>3600||v.fade_s!==undefined&&(!finite(v.fade_s)||v.fade_s<0||v.fade_s>3600)))return false;
    if(!v.fixtures||Object.keys(v.fixtures).length>128)return false;
    for(const [id,params] of Object.entries(v.fixtures)){
     if(!fixtures.has(id))return false;
     for(const [attr,n] of Object.entries(obj(params))){const cap=obj((fixtures.get(id) as any).capabilities)[attr];if(!cap||!finite(n)||Number(n)<cap.min||Number(n)>cap.max)return false;}
    }
   }
  }
 }
 return count>0;
}

export const nativeProposalInstructions=[
 'ÉDITEURS NATIFS : utilise uniquement le catalogue native, lié aux versions figées. Aucune écriture à la génération. Les identités nouvelles sont des clés draft:nom locales, attribuées par Live après validation ; jamais copie d’identité existante.',
 'worksheet_update : {kind,domain:"sound"|"video"|"structure"|"production",rows:[{key,values}],routes:[...]}. key = id natif existant ou draft:nom. values ne contient jamais id ; modification partielle, aucun effacement des autres lignes. Routes sound/video : source_id,destination_id,connector,source_port,destination_port,signal_format,distance_m,transport,cable,intermediate_ids,evidence,notes,status:"to_verify" ; uniquement des références offertes ou draft du même lot.',
 'Ligne sound/video/structure : role natif, label,channel,source,microphone,destination,bus,quantity,notes,console,stagebox,connector,equipment_reference_id,resolution,frequency_hz,position,evidence,mass_kg,responsible,observation,support_id,status:"to_verify". Entrées sound role=input, sorties output. Video : source,display,projector,switcher,converter,led_wall,recorder. Structure : truss,hoist,support,accessory,load. Inconnus restent inconnus ; jamais de capacité admissible ni revue humaine générée.',
 'Ligne production : section (tasks,timeline,resources,coordination,constraints,decisions,personnel,documents),label,value,date,time,end_time,phase,team,responsible,quantity,notes,depends_on,related_domains,document_ids,status:"to_verify",availability:"unknown"|"requested"|"missing". Horaires seulement documentés ; aucune réservation/confirmation inventée. Dépendances = identités natives/draft du même lot.',
 'light_design_command : {kind,command_type,target_variant_id,target_object_id facultatif,payload}. Liste fermée BIND_GDTF_PROFILE {source_id,canonical_id}, CHANGE_FIXTURE_MODE {mode}, ASSIGN_DMX_PATCH {fixture_placement_id,universe_id,start_address}, REMOVE_DMX_PATCH {fixture_placement_id}, SELECT_VARIANT {variant_id}. Uniquement profils et modes réellement offerts. Cette commande sauvegarde un brouillon Light natif ; elle ne modifie pas le Stage canonique, ne promeut pas automatiquement une configuration et ne commande aucune console.',
 'light_programme : {kind,cues:[{key,values:{name,duration_s,fade_s,fixtures:{fixtureId:{paramètre:valeurPhysique}}}}],groups:[{key,values:{name,fixture_ids:[...]}}],presets:[{key,values:{name,fixtures:{...}}}]}. Modifications ajoutées aux ressources existantes sans suppression implicite ; utilise uniquement les capacités physiques et bornes attestées du catalogue light_programme. Local simulation_only, aucune lecture lancée et aucune sortie matérielle. Un profil/capacité absent ne doit pas être inventé.',
 'Propose de petits changements cohérents, avec origine et réserves. Après une écriture, relis son résultat natif avant de déclarer le succès. Les opérations réalisées figurent dans recentOperations ; un état non vérifié ne prouve rien. Une proposition rejetée ne doit jamais être exécutée ni reproposée comme approuvée.',
].join('\n');

/** OS can be released before the compatible Live API. Advertise the new
 * optional actions only when the authenticated Live snapshot offers them. */
export function nativeProposalInstructionsFor(context:Record<string,unknown>):string{
 const catalog=obj(context.native);
 return [nativeProposalInstructions,
  ...(Object.keys(obj(catalog.computations)).length?[
   'project_computation : {kind,domain:"lighting"|"sound"|"video"|"production"}. Propose le calcul natif lorsque ses résultats manquent ou sont périmés ; réutilise un currentId déjà disponible. La confirmation humaine déclenche le moteur déterministe existant et enregistre calcul et brouillon métier. Aucun fournisseur, aucune modification Stage ni commande matérielle. Aucun calcul Structure inventé.',
  ]:[]),
  ...(Object.keys(obj(catalog.software_preparation)).length?[
   'software_preparation : {kind,connector,capability,parameters:{...}}. Uniquement les connecteurs, opérations et noms de paramètres de native.software_preparation, y compris les champs required. Préparation de protocole HORS LIGNE enregistrée après validation humaine ; elle ne se connecte jamais à un équipement et ne signifie ni programmation de console ni exécution réelle. Une table constructeur manquante reste à résoudre ; ne génère aucune adresse constructeur, URL, clé ni connexion.',
  ]:[]),
 ].join('\n');
}
