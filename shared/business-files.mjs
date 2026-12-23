export const BUSINESS_FILES = {
  purchase: {imports:['file_path'],order_attachments:['file_path','thumb_path'],image_assets:['file_path','thumb_path']},
  sales: {imports:['original_path'],freight_attachments:['original_path']},
  overview: {imports:['path']}
};
export const quoteIdentifier=value=>'"'+String(value).replaceAll('"','""')+'"';
export function embeddedBusinessFiles(module,table,row){
 if(module!=='overview'||table!=='payments')return [];
 const extensions={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
 return (JSON.parse(row.payload).evidence||[]).map(e=>{
  if(!/^[a-f0-9-]{36}$/.test(e.id)||!extensions[e.mime]||!/^[a-f0-9]{64}$/.test(e.sha256)||!Number.isSafeInteger(e.bytes)||e.bytes<=0)throw Error('Invalid payment evidence metadata');
  return {path:'originals/payment-'+e.id+'.'+extensions[e.mime],sha256:e.sha256,bytes:e.bytes};
 });
}
