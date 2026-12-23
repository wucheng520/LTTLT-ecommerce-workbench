import {openStore} from '../apps/purchase/lib/store.mjs';
import {openOrderImages} from '../apps/purchase/lib/order-images.mjs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs';

export async function cacheImages(data){
  if(!fs.existsSync(path.join(data,'erp.sqlite')))throw Error('找不到合并账本');
  const store=openStore(path.join(data,'purchase'));
  try{
    const images=openOrderImages(store);
    const groups=Map.groupBy(store.db.prepare("SELECT id,order_id,source_ref FROM order_images WHERE kind='url' AND status!='ready'").all(),r=>r.source_ref);
    const pending=[...groups.values()];
    let ready=0,failed=0;
    async function worker(){
      while(pending.length){
        const rows=pending.pop();
        try{
          if(!['img.pddpic.com','img.alicdn.com'].includes(new URL(rows[0].source_ref).hostname))throw Error('待确认新图片来源');
          for(const row of rows)await images.cache(row.order_id,row.id);
          ready++;
        }catch(error){
          failed++;
          store.db.prepare("UPDATE order_images SET status='failed',last_error=? WHERE kind='url' AND source_ref=? AND status!='ready'").run(error.message,rows[0].source_ref);
        }
      }
    }
    await Promise.all(Array.from({length:3},worker));
    return {urls:groups.size,ready,failed,assets:store.db.prepare('SELECT count(*) n FROM image_assets').get().n};
  }finally{store.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(await cacheImages(process.argv[2]));
