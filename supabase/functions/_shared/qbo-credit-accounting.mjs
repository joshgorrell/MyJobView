const cents=v=>Math.round(Number(v)*100);
export function buildCreditAccountingExport({entry,memo,customerId,items=[]}){
 if(!/^\d+$/.test(customerId)||!Number.isSafeInteger(Number(entry.amount_cents))||Number(entry.amount_cents)<=0||memo.status!=='issued'||memo.tax_review_required||!/^\d{4}-\d{2}-\d{2}$/.test(memo.memo_date))throw Error('Credit accounting mapping unavailable');
 const amount=Number(entry.amount_cents);
 const common={CustomerRef:{value:customerId},TxnDate:memo.memo_date,PrivateNote:'MJV credit '+entry.id};
 if(entry.entry_kind==='advance'){
 if(cents(memo.subtotal)!==amount||Number(memo.tax_amount)!==0)throw Error('Advance amount mismatch');
 return {type:'payment',entity:'Payment',payload:{...common,TotalAmt:amount/100}};
 }
 if(entry.entry_kind!=='adjustment'||Number(memo.tax_amount)!==0||cents(memo.subtotal)!==amount||items.length!==memo.lines.length)throw Error('Credit memo tax or item mapping requires review');
 const Line=memo.lines.map((l,i)=>{
 if(!/^\d+$/.test(items[i])||!Number.isFinite(Number(l.quantity))||Number(l.quantity)<=0||!Number.isFinite(Number(l.unit_price))||Number(l.unit_price)<0)throw Error('Credit item mapping unavailable');
 return {DetailType:'SalesItemLineDetail',Description:l.description,Amount:cents(Number(l.quantity)*Number(l.unit_price))/100,SalesItemLineDetail:{ItemRef:{value:items[i]},Qty:Number(l.quantity),UnitPrice:Number(l.unit_price),TaxCodeRef:{value:'NON'}}};
 });
 if(Line.reduce((s,l)=>s+cents(l.Amount),0)!==amount)throw Error('Credit lines mismatch');
 return {type:'credit_memo',entity:'CreditMemo',payload:{...common,Line}};
}
export function verifyCreditAccountingExport({remote,document,entry,customerId}){
 if(!remote||!/^\d+$/.test(String(remote.Id))||String(remote.CustomerRef?.value)!==customerId||remote.PrivateNote!==document.payload.PrivateNote||remote.TxnDate!==document.payload.TxnDate||cents(remote.TotalAmt)!==Number(entry.amount_cents))throw Error('Accounting export evidence mismatch');
 if(document.type==='payment'&&(cents(remote.UnappliedAmt)!==Number(entry.amount_cents)||(remote.Line??[]).some(l=>(l.LinkedTxn??[]).length)))throw Error('Advance is not unapplied');
 if(document.type==='credit_memo'&&(cents(remote.TxnTaxDetail?.TotalTax??0)!==0||cents(remote.Balance)!==Number(entry.amount_cents)))throw Error('Credit memo balance mismatch');
 return String(remote.Id);
}
