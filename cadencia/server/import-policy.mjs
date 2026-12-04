/** Athlete-owned import routing. Providers never select an undisclosed fallback. */
export const IMPORT_CATEGORIES=Object.freeze(['run','run_indoor','bike','bike_indoor','strength','swim','other','unknown']);
export const IMPORT_PROVIDERS=Object.freeze(['strava','polar','garmin']);
const SOURCES=['any','none',...IMPORT_PROVIDERS];
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=(status,message)=>Object.assign(Error(message),{status});
const own=(value,key)=>Object.hasOwn(value,key);
function safeDevice(value){return typeof value==='string'&&value.length>0&&value.length<=200&&value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value);}
export function defaultImportPreferences(){return {sources:Object.fromEntries(IMPORT_CATEGORIES.map(category=>[category,'any'])),devices:Object.fromEntries(IMPORT_PROVIDERS.map(provider=>[provider,[]]))};}
export function normalizeImportPreferences(raw){
 if(!object(raw)||!object(raw.sources)||!object(raw.devices)||Object.keys(raw).some(key=>!['sources','devices'].includes(key)))throw fail(422,'Informe as modalidades e os dispositivos da importação.');
 if(Object.keys(raw.sources).some(key=>!IMPORT_CATEGORIES.includes(key))||Object.keys(raw.devices).some(key=>!IMPORT_PROVIDERS.includes(key)))throw fail(422,'Modalidade ou plataforma de importação desconhecida.');
 const result=defaultImportPreferences();
 for(const category of IMPORT_CATEGORIES){const value=own(raw.sources,category)?raw.sources[category]:'any';if(!SOURCES.includes(value))throw fail(422,'Escolha uma plataforma válida para cada modalidade.');result.sources[category]=value;}
 for(const provider of IMPORT_PROVIDERS){
  const devices=own(raw.devices,provider)?raw.devices[provider]:[];
  if(!Array.isArray(devices)||devices.length>32||devices.some(value=>!safeDevice(value)))throw fail(422,'Selecione até 32 identificadores de dispositivo válidos por plataforma.');
  result.devices[provider]=[...new Set(devices)];
 }
 return result;
}
export async function getImportPreferences(db,athleteId){
 const row=(await db.query('SELECT version,document FROM import_preferences WHERE athlete_id=$1',[athleteId])).rows[0];
 return row?{version:row.version,document:normalizeImportPreferences(row.document)}:{version:1,document:defaultImportPreferences()};
}
export async function saveImportPreferences(db,athleteId,raw,version){
 if(!Number.isSafeInteger(version)||version<1||version>=2147483647)throw fail(422,'Informe a versão atual das preferências de importação.');
 const document=normalizeImportPreferences(raw),values=[athleteId,JSON.stringify(document),new Date(),version];
 const current=(await db.query('SELECT version FROM import_preferences WHERE athlete_id=$1',[athleteId])).rows[0];
 if((current?.version??1)!==version)throw fail(409,'As preferências foram alteradas em outro acesso. Atualize antes de salvar.');
 // Version 1 represents the initial defaults; the first explicit save is version 2.
 // Separate INSERT DO NOTHING and conditional UPDATE preserve optimistic locking
 // without relying on emulator-specific ON CONFLICT UPDATE WHERE behavior.
 let row;
 if(version===1)row=(await db.query('INSERT INTO import_preferences(athlete_id,document,version,updated_at) VALUES($1,$2,2,$3) ON CONFLICT(athlete_id) DO NOTHING RETURNING version,document',values.slice(0,3))).rows[0];
 if(!row)row=(await db.query('UPDATE import_preferences SET document=$2,version=version+1,updated_at=$3 WHERE athlete_id=$1 AND version=$4 RETURNING version,document',values)).rows[0];
 if(!row)throw fail(409,'As preferências foram alteradas em outro acesso. Atualize antes de salvar.');
 return {version:row.version,document:row.document};
}
export function shouldImportActivity(document,{provider,category,deviceId}={}){
 if(!IMPORT_PROVIDERS.includes(provider))return {allowed:false,reason:'Plataforma de origem desconhecida.'};
 const prefs=normalizeImportPreferences(document),key=IMPORT_CATEGORIES.includes(category)?category:'unknown',source=prefs.sources[key];
 if(source==='none')return {allowed:false,reason:'Importação automática desativada para esta modalidade.'};
 if(source!=='any'&&source!==provider)return {allowed:false,reason:'Outra plataforma foi escolhida para esta modalidade.'};
 const devices=prefs.devices[provider];
 if(devices.length&&!safeDevice(deviceId))return {allowed:false,reason:'O dispositivo não foi identificado; o filtro exige um dispositivo selecionado.'};
 if(devices.length&&!devices.includes(deviceId))return {allowed:false,reason:'Este dispositivo não está selecionado para importação.'};
 return {allowed:true,reason:null};
}
export async function recordIntegrationDevice(db,athleteId,provider,deviceId,name){
 if(!IMPORT_PROVIDERS.includes(provider)||!safeDevice(deviceId))return false;
 const label=typeof name==='string'&&name.trim()?name.trim().slice(0,100):deviceId;
 await db.query('INSERT INTO integration_devices(athlete_id,provider,device_id,name,last_seen) VALUES($1,$2,$3,$4,$5) ON CONFLICT(athlete_id,provider,device_id) DO UPDATE SET name=$4,last_seen=$5',[athleteId,provider,deviceId,label,new Date()]);return true;
}
export async function listIntegrationDevices(db,athleteId){
 return (await db.query('SELECT provider,device_id,name FROM integration_devices WHERE athlete_id=$1 ORDER BY provider,name,device_id',[athleteId])).rows.map(row=>({provider:row.provider,deviceId:row.device_id,name:row.name}));
}
