import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const org = "10000000-0000-0000-0000-000000000001",
  other = "10000000-0000-0000-0000-000000000002",
  staff = "20000000-0000-0000-0000-000000000001",
  viewer = "20000000-0000-0000-0000-000000000002",
  va = "30000000-0000-0000-0000-000000000001",
  vb = "30000000-0000-0000-0000-000000000002",
  foreign = "30000000-0000-0000-0000-000000000003",
  warehouse = "40000000-0000-0000-0000-000000000001",
  secondWarehouse = "40000000-0000-0000-0000-000000000002",
  foreignWarehouse = "40000000-0000-0000-0000-000000000003",
  office = "50000000-0000-0000-0000-000000000001",
  product = "60000000-0000-0000-0000-000000000001";
const ids = [1, 2, 3].map((n) => "70000000-0000-0000-0000-00000000000" + n),
  reqs = [1, 2, 3].map((n) => "80000000-0000-0000-0000-00000000000" + n),
  jobs = [1, 2, 3].map((n) => "90000000-0000-0000-0000-00000000000" + n);
await db.exec(`create role authenticated;create role anon;create role service_role;create schema auth;create schema private;
create function auth.uid() returns uuid language sql as $$select coalesce(nullif(current_setting('test.actor',true),''),'${staff}')::uuid$$;
create table organizations(id uuid primary key);insert into organizations values('${org}'),('${other}');
create table profiles(id uuid primary key,organization_id uuid,role text,can_create_purchase_orders boolean);insert into profiles values('${staff}','${org}','technician',true),('${viewer}','${org}','technician',false);
create function get_user_org_id() returns uuid language sql set search_path=public as $$select organization_id from profiles where id=auth.uid()$$;
create table work_orders(id uuid primary key);create table projects(id uuid primary key);create table sales_orders(id uuid primary key);create table service_requests(id uuid primary key);
create table products(id uuid primary key,organization_id uuid,is_active boolean not null default true);
insert into products(id,organization_id) values('${product}','${org}');
create table purchase_order_items(id uuid primary key default gen_random_uuid(),product_id uuid references products,po_id uuid,organization_id uuid,quantity_ordered numeric);
create table contacts(id uuid primary key,organization_id uuid);
create table vendors(id uuid primary key,organization_id uuid,vendor_name text);insert into vendors values('${va}','${org}','Vendor A'),('${vb}','${org}','Vendor B'),('${foreign}','${other}','Foreign');
create table warehouses(id uuid primary key,organization_id uuid);insert into warehouses values('${warehouse}','${org}'),('${secondWarehouse}','${org}'),('${foreignWarehouse}','${other}');
create table company_offices(id uuid primary key,organization_id uuid,office_name text,address_line1 text,city text,state text,zip text);insert into company_offices values('${office}','${org}','HQ','Address','Topeka','KS','66601');
create table purchase_orders(id uuid primary key default gen_random_uuid(),organization_id uuid,po_number text default gen_random_uuid()::text,vendor_id uuid,warehouse_id uuid,status text default 'draft',created_by uuid,order_date date,expected_date date,subtotal numeric,total numeric,shipping_cost numeric default 0,tax_amount numeric default 0,internal_note text,external_note text,bill_to_office_id uuid,ship_to_office_id uuid,ship_to_contact_id uuid,bill_to_name text,bill_to_address text,bill_to_city text,bill_to_state text,bill_to_zip text,ship_to_name text,ship_to_address text,ship_to_city text,ship_to_state text,ship_to_zip text,received_date date);
create table product_requests(id uuid primary key,organization_id uuid,status text default 'pending',work_order_id uuid,project_id uuid,sales_order_id uuid,service_request_id uuid);
create table product_request_items(id uuid primary key,organization_id uuid,request_id uuid,product_id uuid,product_name text,model_number text,vendor text,quantity_requested integer,purchase_order_id uuid,ordered_quantity integer,ordered_status text,work_order_id uuid,project_id uuid,sales_order_id uuid,service_request_id uuid);
create table po_items(id uuid primary key default gen_random_uuid(),po_id uuid references purchase_orders on delete cascade,organization_id uuid,product_id uuid,product_name text,model_number text,vendor text,quantity integer,unit_price numeric,total_price numeric,product_request_item_id uuid,quantity_received integer default 0,received_at timestamptz,created_at timestamptz default now());
create table product_inventory(id uuid default gen_random_uuid(),organization_id uuid,product_id uuid,warehouse_id uuid,quantity_on_hand numeric,quantity_reserved numeric,quantity_available numeric generated always as (quantity_on_hand-quantity_reserved) stored,unique(product_id,warehouse_id));
create table stock_movements(organization_id uuid,product_id uuid,warehouse_id uuid,movement_type text,quantity numeric,quantity_before numeric,quantity_after numeric,reference_type text,reference_id uuid,notes text,created_by uuid);
alter table purchase_orders enable row level security;alter table po_items enable row level security;create policy baseline on purchase_orders for all to authenticated using(true) with check(true);create policy baseline on po_items for all to authenticated using(true) with check(true);
alter table product_requests enable row level security;alter table product_request_items enable row level security;
`);
for (let n = 0; n < 3; n++) {
  await db.query("insert into work_orders values($1)", [jobs[n]]);
  await db.query(
    "insert into product_requests(id,organization_id,work_order_id) values($1,$2,$3)",
    [reqs[n], org, jobs[n]],
  );
  await db.query(
    "insert into product_request_items(id,organization_id,request_id,product_id,product_name,model_number,vendor,quantity_requested) values($1,$2,$3,$4,$5,$6,$7,$8)",
    [
      ids[n],
      org,
      reqs[n],
      product,
      "Same Product",
      "MODEL",
      "Vendor A",
      [3, 5, 1][n],
    ],
  );
}
await db.exec(
  await readFile(
    "supabase/migrations/20261006185842_purchasing_quote_requests.sql",
    "utf8",
  ),
);
await db.exec(await readFile("supabase/migrations/20261008222600_catalog_product_lifecycle.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261122000100_lock_issued_purchase_order_line_prices.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261122000200_close_issued_po_snapshot_bypasses.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261209013000_purchasing_receiving_location.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261209020000_purchasing_po_closeout.sql", "utf8"));

const replacementProduct = "60000000-0000-0000-0000-000000000002";
await db.exec(`
  alter table products add column name text, add column sku text;
  insert into products(id,organization_id,name,sku) values('${replacementProduct}','${org}','Replacement model','NEW-1');
  alter table sales_orders add column organization_id uuid, add column order_number text, add column proposal_id uuid, add column status text;
  create table proposal_line_items(id uuid primary key,organization_id uuid,proposal_id uuid,product_id uuid,quantity numeric,cost numeric,is_hidden boolean);
  create table po_line_allocations(po_item_id uuid,organization_id uuid,sales_order_id uuid,proposal_line_item_id uuid,quantity numeric,id uuid default gen_random_uuid(),product_id uuid);
`);
await db.exec(await readFile("supabase/migrations/20261209021500_purchasing_stock_item_substitution.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261209023500_purchasing_job_item_substitution.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261209111500_purchasing_partial_stock_substitution.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261209123500_purchasing_partial_job_substitution.sql", "utf8"));
await db.exec(await readFile("supabase/migrations/20261209125500_purchasing_request_partial_substitution.sql", "utf8"));
await db.exec(`
  alter table profiles add column first_name text, add column last_name text;
  alter table warehouses add column name text;
  alter table purchase_orders add column submitted_at timestamptz, add column submitted_by uuid;
  alter table product_request_items add column proposal_line_item_id uuid;
  alter table product_requests add column created_at timestamptz default now(), add column requested_by uuid;
  update profiles set first_name='Casey',last_name='Buyer' where id='${staff}';
`);
await db.exec(await readFile("supabase/migrations/20261209132500_purchasing_sales_order_fulfillment.sql", "utf8"));
await db.exec(`create trigger protect_allocated_po_line_identity_write before update of product_id, po_id, organization_id
 on po_items for each row execute function protect_allocated_po_line_identity()`);

await db.exec(
  "grant usage on schema public,auth to authenticated;grant select on profiles,vendors,warehouses,company_offices,product_requests,product_request_items to authenticated;grant all on purchase_orders,po_items to authenticated;set role authenticated",
);
const sources = ids.map((id, n) => ({
  id,
  job_reference: ["Jones", "Weller", "Wilson"][n],
  unit_price: 10,
}));
const create = async (quote, vendors, retry) =>
  (
    await db.query(
      "select create_request_purchase_document($1,$2,$3,$4,$5,$6) id",
      [sources, vendors, warehouse, quote, { office_id: office }, retry],
    )
  ).rows[0].id;
const quote = await create(
  true,
  [va, vb],
  "a0000000-0000-0000-0000-000000000001",
);
assert.equal(
  await create(true, [va, vb], quote),
  quote,
  "Creation retry returns same quote",
);
assert.equal(
  (
    await db.query(
      "select count(*) n from product_request_items where purchase_order_id is not null",
    )
  ).rows[0].n,
  0,
  "RFQs never place orders",
);
assert.deepEqual(
  (
    await db.query(
      "select job_reference,quantity from po_items where po_id=$1 order by job_reference",
      [quote],
    )
  ).rows.map((x) => [x.job_reference, x.quantity]),
  [
    ["Jones", 3],
    ["Weller", 5],
    ["Wilson", 1],
  ],
);
await assert.rejects(
  db.query("select convert_purchase_quote($1,$2)", [quote, va]),
  /complete vendor quote/,
);
const ls = (
  await db.query("select id,job_reference from po_items where po_id=$1", [
    quote,
  ])
).rows;
const prices = Object.fromEntries(
  ls.map((l) => [l.id, { Jones: 10, Weller: 9, Wilson: 8 }[l.job_reference]]),
);
await db.query(
  "update purchase_quote_vendors set unit_prices=$1,shipping_cost=12,tax_amount=2,quoted_at=now() where quote_id=$2 and vendor_id=$3",
  [prices, quote, vb],
);
const po = (
  await db.query("select convert_purchase_quote($1,$2) id", [quote, vb])
).rows[0].id;
assert.equal(
  (await db.query("select total from purchase_orders where id=$1", [po]))
    .rows[0].total,
  "97.00",
);
assert.equal(
  (await db.query("select convert_purchase_quote($1,$2) id", [quote, vb]))
    .rows[0].id,
  po,
  "Conversion retry is idempotent",
);
assert.equal(
  (
    await db.query(
      "select count(*) n from product_request_items where ordered_status='po_created'",
    )
  ).rows[0].n,
  3,
);
await assert.rejects(
  create(false, [va], "a0000000-0000-0000-0000-000000000002"),
  /already on a PO/,
);
assert.equal(
  (await db.query("select count(*) n from purchase_orders")).rows[0].n,
  2,
  "Failed order rolls back entirely",
);
// Vendor catalog repricing must not mutate the already-created PO line snapshots.
const beforeVendorRefresh = (await db.query(
  "select id,unit_price,total_price from po_items where po_id=$1 order by id", [po]
)).rows;
await db.exec("reset role");
await db.query("update products set is_active=false where id=$1", [product]);
await db.query("update products set is_active=true where id=$1", [product]);
await db.exec("set role authenticated");
const afterVendorRefresh = (await db.query(
  "select id,unit_price,total_price from po_items where po_id=$1 order by id", [po]
)).rows;
assert.deepEqual(afterVendorRefresh, beforeVendorRefresh,
  "Catalog changes must preserve every historical PO unit and extended price");
await db.query("update purchase_orders set status='submitted' where id=$1", [
  po,
]);
assert.equal(
  (
    await db.query(
      "select count(*) n from product_request_items where ordered_status='ordered'",
    )
  ).rows[0].n,
  3,
);
const polines = (
  await db.query("select id,job_reference from po_items where po_id=$1", [po])
).rows;
// Issued purchase-order prices must remain immutable, even for a direct DB write.
await assert.rejects(
  db.query("update po_items set unit_price=unit_price+1 where id=$1", [polines[0].id]),
  /historical snapshots/,
);
await assert.rejects(
  db.query("update po_items set total_price=total_price+1 where id=$1", [polines[0].id]),
  /historical snapshots/,
);
await assert.rejects(
  db.query("update po_items set quantity=quantity+1 where id=$1", [polines[0].id]),
  /historical snapshots/,
);
await assert.rejects(
  db.query("delete from po_items where id=$1", [polines[0].id]),
  /cannot be deleted/,
);
await assert.rejects(
  db.query("update purchase_orders set status='draft' where id=$1", [po]),
  /cannot be reopened/,
);
const quantities = polines.map((l) => ({
  id: l.id,
  quantity: { Jones: 2, Weller: 5, Wilson: 1 }[l.job_reference],
}));
const receipt = "b0000000-0000-0000-0000-000000000001";
await db.query("select receive_purchase_document($1,$2,$3)", [
  po,
  quantities,
  receipt,
]);
await db.query("select receive_purchase_document($1,$2,$3)", [
  po,
  quantities,
  receipt,
]);
assert.equal(
  (await db.query("select status from purchase_orders where id=$1", [po]))
    .rows[0].status,
  "partial",
);
const archive = () => db.query("update purchase_orders set archived_at=now() where id=$1", [po]);
await assert.rejects(archive(), /Receive every line in full/);
await assert.rejects(
  db.query("update purchase_orders set status='received', archived_at=now() where id=$1", [po]),
  /Receive every line in full/,
);
await db.exec("reset role");
assert.equal(
  (
    await db.query(
      "select quantity_on_hand,quantity_available from product_inventory",
    )
  ).rows[0].quantity_on_hand,
  "8",
);
assert.equal(
  (await db.query("select count(*) n from purchase_receipt_lines")).rows[0].n,
  3,
);
await db.exec("set role authenticated");
await assert.rejects(
  db.query("select receive_purchase_document($1,$2,$3)", [
    po,
    [{ id: polines.find((l) => l.job_reference === "Jones").id, quantity: 2 }],
    "b0000000-0000-0000-0000-000000000002",
  ]),
  /Invalid receipt quantity/,
);
const finalQuantity = [{ id: polines.find((l) => l.job_reference === "Jones").id, quantity: 1 }];
const finalReceipt = "b0000000-0000-0000-0000-000000000003";
await assert.rejects(
  db.query("select receive_purchase_document($1,$2,$3,$4)", [po, finalQuantity, finalReceipt, foreignWarehouse]),
  /Invalid receiving location/,
);
await db.query("select receive_purchase_document($1,$2,$3,$4)", [po, finalQuantity, finalReceipt, secondWarehouse]);
await db.exec("reset role");
assert.deepEqual(
  (await db.query("select warehouse_id, quantity_on_hand from product_inventory order by warehouse_id")).rows,
  [{ warehouse_id: warehouse, quantity_on_hand: "8" }, { warehouse_id: secondWarehouse, quantity_on_hand: "1" }],
);
assert.equal(
  (await db.query("select warehouse_id from purchase_receipt_batches where id=$1", [finalReceipt])).rows[0].warehouse_id,
  secondWarehouse,
);
await db.exec("set role authenticated");
assert.equal(
  (await db.query("select status from purchase_orders where id=$1", [po]))
    .rows[0].status,
  "received",
);
await db.exec(`set test.actor='${viewer}'`);
assert.equal((await archive()).affectedRows, 0);
await db.exec(`set test.actor='${staff}'`);
await archive();
const archived = (await db.query("select status, archived_at, archived_by from purchase_orders where id=$1", [po])).rows[0];
assert.equal(archived.status, "received");
assert.ok(archived.archived_at);
assert.equal(archived.archived_by, staff);
await assert.rejects(
  db.query("update po_items set quantity_received=0 where id=$1", [finalQuantity[0].id]),
  /Archived purchase order lines cannot be changed/,
);
await assert.rejects(
  db.query("update po_items set quantity=quantity+1 where id=$1", [finalQuantity[0].id]),
  /Issued purchase order lines are historical snapshots/,
);
await assert.rejects(
  db.query("delete from po_items where id=$1", [finalQuantity[0].id]),
  /Issued purchase order lines cannot be deleted/,
);
await assert.rejects(
  db.query("insert into po_items(po_id,organization_id,quantity) values($1,$2,1)", [po,org]),
  /Archived purchase order lines cannot be changed/,
);
await assert.rejects(
  db.query("update purchase_orders set archived_at=null where id=$1", [po]),
  /Archived purchase orders cannot be reopened/,
);
await assert.rejects(
  create(true, [foreign], "a0000000-0000-0000-0000-000000000003"),
  /Invalid vendor/,
);
const manual = (
  await db.query(
    "select create_request_purchase_document($1,$2,$3,$4,$5,$6) id",
    [
      [
        {
          product_name: "Catalog item",
          quantity: 2,
          unit_price: 7.5,
          job_reference: "Stock",
        },
      ],
      [va, vb],
      warehouse,
      true,
      { office_id: office },
      "a0000000-0000-0000-0000-000000000005",
    ],
  )
).rows[0].id;
assert.equal(
  (
    await db.query(
      "select quantity,job_reference from po_items where po_id=$1",
      [manual],
    )
  ).rows[0].quantity,
  2,
);
await assert.rejects(
  db.query("select receive_purchase_document($1,$2,$3)", [
    manual,
    [{ id: polines[0].id, quantity: 1 }],
    "b0000000-0000-0000-0000-000000000004",
  ]),
  /Only issued purchase orders/,
);
await db.query("delete from purchase_orders where id=$1", [manual]);

const stockPO = "a0000000-0000-0000-0000-000000000031";
await db.query("select create_request_purchase_document($1,$2,$3,false,$4,$5)", [
  [{ product_id: product, product_name: "Old model", quantity: 2, unit_price: 7.5, job_reference: "Stock" }],
  [va], warehouse, { office_id: office, shipping_cost: 4, tax_amount: 1 }, stockPO,
]);
await db.query("update purchase_orders set status='submitted' where id=$1", [stockPO]);
const stockLine = (await db.query("select id from po_items where po_id=$1", [stockPO])).rows[0].id;
const substitute = (lineId, expectedCost = 7.5) => db.query(
  "select replace_unreceived_po_stock_item($1,$2,$3,$4,$5,$6)",
  [lineId, product, expectedCost, 2, replacementProduct, 10.25],
);
await assert.rejects(db.query("update po_items set product_id=$1 where id=$2", [replacementProduct, stockLine]), /historical snapshots/);
await assert.rejects(substitute(stockLine, 8), /line changed/);
await db.exec(`set test.actor='${viewer}'`);
await assert.rejects(substitute(stockLine), /Purchasing permission/);
await db.exec(`set test.actor='${staff}'`);
await db.exec("reset role");
await db.query("insert into po_line_allocations(po_item_id) values($1)", [stockLine]);
await db.exec("set role authenticated");
await assert.rejects(substitute(stockLine), /no complete sales order allocation/);
await db.exec("reset role");
await db.query("delete from po_line_allocations where po_item_id=$1", [stockLine]);
await db.exec("set role authenticated");

await substitute(stockLine);
await assert.rejects(substitute(stockLine), /line changed/);
assert.deepEqual((await db.query(
  "select product_id,model_number,unit_price,total_price from po_items where id=$1", [stockLine],
)).rows[0], { product_id: replacementProduct, model_number: "NEW-1", unit_price: "10.25", total_price: "20.50" });
assert.equal((await db.query("select total from purchase_orders where id=$1", [stockPO])).rows[0].total, "25.50");
await db.exec("reset role");
assert.equal((await db.query("select changed_by from private.po_stock_item_substitutions where po_item_id=$1", [stockLine])).rows[0].changed_by, staff);
await db.exec("set role authenticated");
await db.query("select receive_purchase_document($1,$2,$3)", [
  stockPO, [{id: stockLine, quantity: 1}], "b0000000-0000-0000-0000-000000000031",
]);
await db.exec("reset role");
assert.equal((await db.query("select quantity_on_hand from product_inventory where product_id=$1 and warehouse_id=$2", [replacementProduct, warehouse])).rows[0].quantity_on_hand, "1");
await db.exec("set role authenticated");
const replaceBalance = (received) => db.query("select replace_open_po_item($1,$2,10.25,2,$3,12,'[]'::jsonb,$4)",
  [stockLine,replacementProduct,product,received]);
await assert.rejects(replaceBalance(0), /line changed/);
await replaceBalance(1);
const splitLines = (await db.query("select id,product_id,quantity,quantity_received from po_items where po_id=$1", [stockPO])).rows;
assert.equal(splitLines.length, 2);
assert.deepEqual(splitLines.find((line) => line.id === stockLine), { id: stockLine, product_id: replacementProduct, quantity: 1, quantity_received: 1 });
const splitLine = splitLines.find((line) => line.id !== stockLine);
assert.deepEqual(splitLine, { id: splitLine.id, product_id: product, quantity: 1, quantity_received: 0 });
const splitOrder = (await db.query("select status,total from purchase_orders where id=$1", [stockPO])).rows[0];
assert.deepEqual(splitOrder, {status:"partial",total:"27.25"});
await db.query("select receive_purchase_document($1,$2,$3)", [stockPO,[{id:splitLine.id,quantity:1}],"b0000000-0000-0000-0000-000000000032"]);
assert.equal((await db.query("select status from purchase_orders where id=$1", [stockPO])).rows[0].status, "received");
await db.exec("reset role");
assert.equal((await db.query("select po_item_id from purchase_receipt_lines where batch_id='b0000000-0000-0000-0000-000000000031'")).rows[0].po_item_id, stockLine);
await db.exec("set role authenticated");

const fresh = "70000000-0000-0000-0000-000000000004";
await db.exec("reset role");
await db.query(
  "insert into product_request_items(id,organization_id,request_id,product_name,vendor,quantity_requested) values($1,$2,$3,$4,$5,$6)",
  [fresh, org, reqs[0], "New request", "Vendor A", 2],
);
await db.exec("set role authenticated");
const freshCreate = async (vendor, retry) =>
  (
    await db.query(
      "select create_request_purchase_document($1,$2,$3,$4,$5,$6) id",
      [
        [{ id: fresh, unit_price: 10, job_reference: "Jones" }],
        [vendor],
        warehouse,
        false,
        { office_id: office },
        retry,
      ],
    )
  ).rows[0].id;
await assert.rejects(
  freshCreate(vb, "a0000000-0000-0000-0000-000000000006"),
  /selected vendor/,
);
const draft = await freshCreate(va, "a0000000-0000-0000-0000-000000000007");
await assert.rejects(
  db.query("select receive_purchase_document($1,$2,$3)", [
    draft,
    [{ id: polines[0].id, quantity: 1 }],
    "b0000000-0000-0000-0000-000000000005",
  ]),
  /Only issued purchase orders/,
);
await db.query("delete from purchase_orders where id=$1", [draft]);
assert.equal(
  (
    await db.query(
      "select purchase_order_id from product_request_items where id=$1",
      [fresh],
    )
  ).rows[0].purchase_order_id,
  null,
);
// Real purchasing RPCs: discontinued RFQ and PO require an explicit purchasing choice.
await db.exec('reset role');
await db.query('update products set is_discontinued=true where id=$1',[product]);
await db.exec('set role authenticated');
const overrideRetry='a0000000-0000-0000-0000-000000000020';
const stockPayload=[{product_id:product,product_name:'Remaining vendor stock',model_number:'OLD',quantity:2,unit_price:10}];
const overrideCreate=override=>db.query('select create_request_purchase_document($1,$2,$3,true,$4,$5) id',[stockPayload,[va],warehouse,{office_id:office,discontinued_override:override},overrideRetry]);
await assert.rejects(overrideCreate(false),/explicitly override/);
await overrideCreate(true);
const overrideLines=(await db.query('select * from po_items where po_id=$1',[overrideRetry])).rows;
assert.equal(overrideLines[0].discontinued_override_by,staff);
await db.query('update purchase_quote_vendors set unit_prices=$1,quoted_at=now() where quote_id=$2',[{[overrideLines[0].id]:10},overrideRetry]);
await assert.rejects(db.query('select convert_purchase_quote($1,$2,false)',[overrideRetry,va]),/explicitly override/);
const overridePO=(await db.query('select convert_purchase_quote($1,$2,true) id',[overrideRetry,va])).rows[0].id;
assert.equal((await db.query('select discontinued_override_by from po_items where po_id=$1',[overridePO])).rows[0].discontinued_override_by,staff);
await db.exec('reset role');await db.query('update products set is_active=false where id=$1',[product]);await db.exec('set role authenticated');
await assert.rejects(db.query('select create_request_purchase_document($1,$2,$3,false,$4,$5)',[stockPayload,[va],warehouse,{office_id:office,discontinued_override:true},'a0000000-0000-0000-0000-000000000021']),/Archived/);
const jobPO = "a0000000-0000-0000-0000-000000000032";
const approval = "a0000000-0000-0000-0000-000000000033";
const approvedLine = "a0000000-0000-0000-0000-000000000034";
await db.query("select create_request_purchase_document($1,$2,$3,false,$4,$5)", [
  [{ product_id: replacementProduct, product_name: "Original model", quantity: 2, unit_price: 7.5, job_reference: "SO-1" }],
  [va], warehouse, { office_id: office }, jobPO,
]);
const jobLine = (await db.query("select id from po_items where po_id=$1", [jobPO])).rows[0].id;
await db.exec("reset role");
await db.query("update products set is_active=true,is_discontinued=false,name='New model',sku='NEW-2' where id=$1", [product]);
await db.query("insert into sales_orders(organization_id,order_number,proposal_id,status,id) values($1,'SO-1',$2,'open',$3)", [org, approval, jobs[0]]);
await db.query("insert into proposal_line_items values($1,$2,$3,$4,2,7.5,false)", [approvedLine,org,approval,replacementProduct]);
await db.query("insert into po_line_allocations values($1,$2,$3,$4,2)", [jobLine,org,jobs[0],approvedLine]);
await db.exec("set role authenticated");
await db.query("update purchase_orders set status='submitted' where id=$1", [jobPO]);
const preview = (await db.query("select preview_po_item_replacement($1) jobs", [jobLine])).rows[0].jobs;
assert.equal(preview[0].order_number, "SO-1");
assert.equal(preview[0].current_unit_cost, 7.5);
const replaceJob = (confirmation) => db.query("select replace_unreceived_po_item($1,$2,7.5,2,$3,11,$4)",
  [jobLine,replacementProduct,product,JSON.stringify(confirmation)]);
await assert.rejects(replaceJob([]), /allocations or costs changed/);
await replaceJob(preview);
assert.deepEqual((await db.query("select * from get_sales_order_po_replacements($1)", [jobs[0]])).rows, [
  { line_id: approvedLine, product_id: product, product_name: "New model", model_number: "NEW-2", unit_cost: "11" },
]);
await db.exec("reset role");
assert.deepEqual((await db.query("select product_id,cost from proposal_line_items where id=$1", [approvedLine])).rows[0],
  { product_id: replacementProduct, cost: "7.5" });
await db.exec("set role authenticated");
const splitJobPO = "a0000000-0000-0000-0000-000000000035";
const splitApprovedLine = "a0000000-0000-0000-0000-000000000036";
await db.query("select create_request_purchase_document($1,$2,$3,false,$4,$5)", [
  [{ product_id: replacementProduct, product_name: "Original model", quantity: 3, unit_price: 7.5, job_reference: "SO-1" }],
  [va], warehouse, { office_id: office }, splitJobPO,
]);
const splitJobLine = (await db.query("select id from po_items where po_id=$1", [splitJobPO])).rows[0].id;
await db.exec("reset role");
await db.query("insert into proposal_line_items values($1,$2,$3,$4,3,7.5,false)", [splitApprovedLine,org,approval,replacementProduct]);
await db.exec("create trigger validate_job_split before insert or update on po_line_allocations for each row execute function validate_po_line_allocation()");
await db.query("insert into po_line_allocations(po_item_id,organization_id,sales_order_id,proposal_line_item_id,quantity,product_id) values($1,$2,$3,$4,3,$5)", [splitJobLine,org,jobs[0],splitApprovedLine,replacementProduct]);
await db.exec("set role authenticated");
await db.query("update purchase_orders set status='submitted' where id=$1", [splitJobPO]);
await db.query("select receive_purchase_document($1,$2,$3)", [splitJobPO,[{id:splitJobLine,quantity:1}],"b0000000-0000-0000-0000-000000000035"]);
const splitPreview = (await db.query("select preview_po_item_replacement($1) jobs", [splitJobLine])).rows[0].jobs;
await db.query("select replace_open_po_item($1,$2,7.5,3,$3,12,$4,1)", [splitJobLine,replacementProduct,product,JSON.stringify(splitPreview)]);
const splitEquipment = (await db.query("select * from get_sales_order_po_split_equipment($1)", [jobs[0]])).rows[0];
assert.match(splitEquipment.equipment, /1 × Original model \/ 2 × NEW-2/);
assert.equal(Number(splitEquipment.unit_cost), 10.5);
const expectedReceipt = (await db.query("select id,product_id from po_items where po_id=$1 and id<>$2", [splitJobPO,splitJobLine])).rows[0];
assert.equal(expectedReceipt.product_id,product);
await db.query("select receive_purchase_document($1,$2,$3)", [splitJobPO,[{id:expectedReceipt.id,quantity:2}],"b0000000-0000-0000-0000-000000000036"]);
assert.equal((await db.query("select status from purchase_orders where id=$1", [splitJobPO])).rows[0].status,"received");

await db.exec("reset role");
assert.deepEqual((await db.query("select quantity from po_line_allocations where proposal_line_item_id=$1 order by quantity", [splitApprovedLine])).rows, [{quantity:"1"},{quantity:"2"}]);
await db.exec("set role authenticated");
const requestSplitPO = "a0000000-0000-0000-0000-000000000045";
const requestApprovedLine = "a0000000-0000-0000-0000-000000000046";
await db.query("select create_request_purchase_document($1,$2,$3,false,$4,$5)", [
  [{ product_id: replacementProduct, product_name: "Original model", quantity: 3, unit_price: 7.5, job_reference: "SO-1" }],
  [va], warehouse, { office_id: office }, requestSplitPO,
]);
const requestSplitLine = (await db.query("select id from po_items where po_id=$1", [requestSplitPO])).rows[0].id;
await db.exec("reset role");
await db.query("insert into proposal_line_items values($1,$2,$3,$4,3,7.5,false)", [requestApprovedLine,org,approval,replacementProduct]);
const splitRequest = "a0000000-0000-0000-0000-000000000047";
const splitRequestItem = "a0000000-0000-0000-0000-000000000048";
await db.query("insert into product_requests(id,organization_id,status,sales_order_id) values($1,$2,'ordered',$3)", [splitRequest,org,jobs[0]]);
await db.query("insert into product_request_items(id,organization_id,request_id,product_id,quantity_requested,purchase_order_id,ordered_status) values($1,$2,$3,$4,3,$5,'ordered')", [splitRequestItem,org,splitRequest,replacementProduct,requestSplitPO]);
await db.query("update po_items set product_request_item_id=$1,sales_order_id=$2 where id=$3", [splitRequestItem,jobs[0],requestSplitLine]);
await db.query("insert into po_line_allocations(po_item_id,organization_id,sales_order_id,proposal_line_item_id,quantity,product_id) values($1,$2,$3,$4,3,$5)", [requestSplitLine,org,jobs[0],requestApprovedLine,replacementProduct]);
await db.exec("set role authenticated");
await db.query("update purchase_orders set status='submitted' where id=$1", [requestSplitPO]);
await db.query("select receive_purchase_document($1,$2,$3)", [requestSplitPO,[{id:requestSplitLine,quantity:1}],"b0000000-0000-0000-0000-000000000045"]);
const requestPreview = (await db.query("select preview_po_item_replacement($1) jobs", [requestSplitLine])).rows[0].jobs;
await db.query("select replace_open_po_item($1,$2,7.5,3,$3,12,$4,1)", [requestSplitLine,replacementProduct,product,JSON.stringify(requestPreview)]);
const requestEquipment = (await db.query("select * from get_sales_order_po_split_equipment($1) where line_id=$2", [jobs[0],requestApprovedLine])).rows[0];
assert.match(requestEquipment.equipment, /1 × Original model \/ 2 × NEW-2/);
assert.equal(Number(requestEquipment.unit_cost), 10.5);
const expectedRequestReceipt = (await db.query("select id,product_id,product_request_item_id from po_items where po_id=$1 and id<>$2", [requestSplitPO,requestSplitLine])).rows[0];
assert.equal(expectedRequestReceipt.product_id,product);
assert.equal(expectedRequestReceipt.product_request_item_id,splitRequestItem);
await db.exec("reset role");
assert.equal((await db.query("select ordered_status from product_request_items where id=$1", [splitRequestItem])).rows[0].ordered_status,"ordered");
await db.exec("set role authenticated");
await db.query("select receive_purchase_document($1,$2,$3)", [requestSplitPO,[{id:expectedRequestReceipt.id,quantity:2}],"b0000000-0000-0000-0000-000000000046"]);
assert.equal((await db.query("select status from purchase_orders where id=$1", [requestSplitPO])).rows[0].status,"received");

await db.exec("reset role");
assert.equal((await db.query("select status from product_requests where id=$1", [splitRequest])).rows[0].status,"received");
assert.deepEqual((await db.query("select quantity from po_line_allocations where proposal_line_item_id=$1 order by quantity", [requestApprovedLine])).rows, [{quantity:"1"},{quantity:"2"}]);
await db.exec("set role authenticated");
await db.query("update purchase_orders set submitted_at=now(), submitted_by=$1 where id=$2", [staff,requestSplitPO]);
await db.exec("reset role");
await db.query("update product_request_items set proposal_line_item_id=$1 where id=$2", [requestApprovedLine,splitRequestItem]);
await db.exec("set role authenticated");
const readProgress = () => db.query("select * from get_sales_order_purchasing_progress($1) where line_id=$2", [jobs[0],requestApprovedLine]);
const progress = (await readProgress()).rows[0];
assert.equal(progress.requested,"0");
assert.equal(progress.ordered,"3");
assert.equal(progress.awaiting_staging,"3");
assert.equal(progress.needs_sourcing,"0");
assert.ok(progress.events.some((event) => event.kind === "Ordered" && event.po_id === requestSplitPO && event.employee === "Casey Buyer"));
assert.ok(progress.events.some((event) => event.kind === "Requested"));
assert.equal(progress.events.filter((event) => event.kind === "Received").reduce((sum,event) => sum+event.quantity,0),3);
await db.exec(`set test.actor='${viewer}'`);
assert.ok((await readProgress()).rows[0].events.every((event) => !event.po_id));
await db.exec("reset role");
const outsideOrg = "a0000000-0000-0000-0000-000000000049";
await db.query("insert into profiles(id,organization_id,role,can_create_purchase_orders) values($1,$2,'admin',true)", [outsideOrg,other]);
await db.exec(`set test.actor='${outsideOrg}'; set role authenticated`);
assert.equal((await readProgress()).rows.length,0);
await db.exec(`set test.actor='${viewer}'`);
assert.equal(
  (await db.query("select count(*) n from purchase_orders")).rows[0].n,
  0,
  "Permissionless users cannot read purchasing",
);
await assert.rejects(
  create(true, [va], "a0000000-0000-0000-0000-000000000004"),
  /Purchasing permission/,
);
await db.close();
console.log(
  "RFQ vendor comparison, job-separated PO conversion, permission boundary, atomic receiving and duplicate protection passed.",
);
