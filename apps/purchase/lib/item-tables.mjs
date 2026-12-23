// orders.items is the compatibility input for older writers. The projections
// change within their transaction, including rollbacks and monthly lock checks.
const fields = {
  title:'title', spec:'spec', sku:'sku', qty:'quantity', unit:'unit',
  unitPriceCents:'unit_price_cents', trackingNo:'tracking_no', logisticsCompany:'logistics_company'
};
function project(from) {
  return `
    INSERT INTO purchase_items
    SELECT o.id,j.key+1,j.value->>'title',j.value->>'spec',j.value->>'sku',
      j.value->>'qty',j.value->>'unit',j.value->>'unitPriceCents',
      j.value->>'trackingNo',j.value->>'logisticsCompany',
      (SELECT json_group_array(key) FROM json_each(j.value)),
      json_remove(j.value,'$.title','$.spec','$.sku','$.qty','$.unit',
        '$.unitPriceCents','$.trackingNo','$.logisticsCompany','$.shipments')
    FROM ${from} o,json_each(o.items) j;
    INSERT INTO purchase_shipments
    SELECT o.id,j.key+1,s.key+1,s.value->>'trackingNo',s.value->>'logisticsCompany'
    FROM ${from} o,json_each(o.items) j,json_each(j.value,'$.shipments') s;
  `;
}
export function openItemTables(db) {
  db.exec('SAVEPOINT item_schema');
  try {
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='purchase_items'").get()){
      const remove=`DELETE FROM purchase_shipments WHERE order_id=OLD.id;
        DELETE FROM purchase_items WHERE order_id=OLD.id;`;
      const write=project('(SELECT NEW.id AS id,NEW.items AS items)');
      db.exec(`
        CREATE TABLE purchase_items(
          order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          line_no INTEGER NOT NULL,title TEXT NOT NULL,spec TEXT,sku TEXT,
          quantity REAL NOT NULL CHECK(quantity>0),unit TEXT,unit_price_cents INTEGER,
          tracking_no TEXT,logistics_company TEXT,field_names TEXT NOT NULL,extra TEXT NOT NULL,
          PRIMARY KEY(order_id,line_no)
        ) STRICT;
        CREATE INDEX purchase_items_sku ON purchase_items(sku);
        CREATE TABLE purchase_shipments(
          order_id TEXT NOT NULL,line_no INTEGER NOT NULL,shipment_no INTEGER NOT NULL,
          tracking_no TEXT,logistics_company TEXT,PRIMARY KEY(order_id,line_no,shipment_no),
          FOREIGN KEY(order_id,line_no) REFERENCES purchase_items(order_id,line_no) ON DELETE CASCADE
        ) STRICT;
        CREATE INDEX purchase_shipments_tracking ON purchase_shipments(tracking_no);
        ${project('orders')}
        CREATE TRIGGER item_insert AFTER INSERT ON orders BEGIN ${write} END;
        CREATE TRIGGER item_update AFTER UPDATE OF items ON orders BEGIN ${remove} ${write} END;
        CREATE TRIGGER item_delete AFTER DELETE ON orders BEGIN ${remove} END;
      `);
    }
    const items=db.prepare('SELECT * FROM purchase_items WHERE order_id=? ORDER BY line_no');
    const shipments=db.prepare('SELECT tracking_no AS trackingNo,logistics_company AS logisticsCompany FROM purchase_shipments WHERE order_id=? AND line_no=? ORDER BY shipment_no');
    db.exec('RELEASE item_schema');
    return id=>items.all(id).map(row=>{
      const extra=JSON.parse(row.extra);
      return Object.fromEntries(JSON.parse(row.field_names).map(key=>[key,
        key==='shipments'?shipments.all(id,row.line_no).map(s=>({...s})):
        Object.hasOwn(fields,key)?row[fields[key]]:extra[key]
      ]));
    });
  } catch(error) {
    db.exec('ROLLBACK TO item_schema; RELEASE item_schema');
    throw error;
  }
}
