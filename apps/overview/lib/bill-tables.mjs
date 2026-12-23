// Keep the original payload for migration compatibility. All projected fields
// are updated atomically with the document, including payment reversals.
const entities=[
  ['bills','bill_details',{kind:'TEXT',billNo:'TEXT',party:'TEXT',period:'TEXT',billDate:'TEXT',
    category:'TEXT',owner:'TEXT',title:'TEXT',linkedSource:'TEXT',note:'TEXT',amountCents:'INTEGER'}],
  ['payments','payment_details',{date:'TEXT',direction:'TEXT',amountCents:'INTEGER',reference:'TEXT',component:'TEXT',note:'TEXT'}]
];
const lines={lineNo:'TEXT',label:'TEXT',amountCents:'INTEGER',sourceRow:'ANY',grossCents:'INTEGER',
  withheldCents:'INTEGER',netCents:'INTEGER',employerCents:'INTEGER'};
const col=key=>key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase());
const schema=fields=>Object.entries(fields).map(([k,v])=>col(k)+' '+v).join(',');
function values(fields,src,skip=[]){
  const keys=Object.keys(fields);
  return [...keys.map(k=>src+"->>'$."+k+"'"),
    '(SELECT json_group_array(key) FROM json_each('+src+'))',
    'json_remove('+src+','+[...keys,...skip].map(k=>"'$."+k+"'").join(',')+')'].join(',');
}
function unpack(row,fields,children){
  const extra=JSON.parse(row.extra);
  return Object.fromEntries(JSON.parse(row.field_names).map(k=>[k,k==='lines'?children():
    Object.hasOwn(fields,k)?row[col(k)]:extra[k]]));
}
export function openBillTables(db){
  const readers={};
  db.exec('SAVEPOINT bill_projection');
  try{
    for(const [src,dest,fields] of entities){
      const bills=src==='bills';
      const write=from=>`
        INSERT INTO ${dest} SELECT d.id,${values(fields,'d.payload',bills?['lines']:[])} FROM ${from} d;
        ${bills?`INSERT INTO bill_lines SELECT d.id,j.key+1,${values(lines,'j.value')}
          FROM ${from} d,json_each(d.payload,'$.lines') j;`:''}`;
      const reset=`${bills?'DELETE FROM bill_lines WHERE bill_id=OLD.id;':''}
        DELETE FROM ${dest} WHERE id=OLD.id;`;
      const update=write('(SELECT NEW.id AS id,NEW.payload AS payload)');
      if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(dest)){
        db.exec(`
          CREATE TABLE ${dest}(id TEXT PRIMARY KEY REFERENCES ${src}(id) ON DELETE CASCADE,
            ${schema(fields)},field_names TEXT NOT NULL,extra TEXT NOT NULL) STRICT;
          ${bills?`CREATE TABLE bill_lines(bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
            position INTEGER NOT NULL,${schema(lines)},field_names TEXT NOT NULL,extra TEXT NOT NULL,
            PRIMARY KEY(bill_id,position)) STRICT;
          CREATE INDEX bill_period ON bill_details(period,category);`:''}
          ${write(src)}
          CREATE TRIGGER ${dest}_insert AFTER INSERT ON ${src} BEGIN ${update} END;
          CREATE TRIGGER ${dest}_update AFTER UPDATE OF payload ON ${src} BEGIN ${reset} ${update} END;
          CREATE TRIGGER ${dest}_delete AFTER DELETE ON ${src} BEGIN ${reset} END;`);
      }
      const find=db.prepare('SELECT * FROM '+dest+' WHERE id=?');
      const children=bills&&db.prepare('SELECT * FROM bill_lines WHERE bill_id=? ORDER BY position');
      readers[src]=id=>unpack(find.get(id),fields,()=>children.all(id).map(r=>unpack(r,lines)));
    }
    db.exec('RELEASE bill_projection');
    return readers;
  }catch(e){db.exec('ROLLBACK TO bill_projection; RELEASE bill_projection');throw e;}
}
