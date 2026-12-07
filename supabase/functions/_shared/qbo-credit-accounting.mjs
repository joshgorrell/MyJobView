const cents=v=>Math.round(Number(v)*100);
/** @param {{entry:any,memo:any,customerId:string,items?:string[],originalInvoice?:any}} input */
export function buildCreditAccountingExport({entry,memo,customerId,items=[],originalInvoice=null}){
 if(!/^\d+$/.test(customerId)||!Number.isSafeInteger(Number(entry.amount_cents))||Number(entry.amount_cents)<=0||memo.status!=='issued'||memo.tax_review_required||!/^\d{4}-\d{2}-\d{2}$/.test(memo.memo_date))throw Error('Credit accounting mapping unavailable');
 const amount=Number(entry.amount_cents);
 const common={CustomerRef:{value:customerId},TxnDate:memo.memo_date,PrivateNote:'MJV credit '+entry.id};
 if(entry.entry_kind==='advance'){
 if(cents(memo.subtotal)!==amount||Number(memo.tax_amount)!==0)throw Error('Advance amount mismatch');
 return {type:'payment',entity:'Payment',payload:{...common,TotalAmt:amount/100}};
 }
 const tax=cents(memo.tax_amount);
 if(entry.entry_kind!=='adjustment'||!Number.isSafeInteger(tax)||tax<0||cents(memo.subtotal)+tax!==amount||items.length!==memo.lines.length)throw Error('Credit memo tax or item mapping requires review');
 if(tax>0&&(!originalInvoice||String(originalInvoice.CustomerRef?.value)!==customerId||!originalInvoice.TxnTaxDetail?.TxnTaxCodeRef?.value||cents(originalInvoice.TxnTaxDetail.TotalTax)<tax||memo.lines.some(l=>!l.source_line_id||l.is_taxable!==true)))throw Error('Historical tax mapping requires review');
 const Line=memo.lines.map((l,i)=>{
 if(!/^\d+$/.test(items[i])||!Number.isFinite(Number(l.quantity))||Number(l.quantity)<=0||!Number.isFinite(Number(l.unit_price))||Number(l.unit_price)<0)throw Error('Credit item mapping unavailable');
 return {DetailType:'SalesItemLineDetail',Description:l.description,Amount:cents(Number(l.quantity)*Number(l.unit_price))/100,SalesItemLineDetail:{ItemRef:{value:items[i]},Qty:Number(l.quantity),UnitPrice:Number(l.unit_price),TaxCodeRef:{value:tax>0?'TAX':'NON'}}};
 });
 if(Line.reduce((s,l)=>s+cents(l.Amount),0)!==amount-tax)throw Error('Credit lines mismatch');
 return {type:'credit_memo',entity:'CreditMemo',payload:{...common,Line,...(tax>0?{TxnTaxDetail:{TxnTaxCodeRef:originalInvoice.TxnTaxDetail.TxnTaxCodeRef,TotalTax:tax/100}}:{})}};
}
export function verifyCreditAccountingExport({remote,document,entry,customerId}){
 if(!remote||!/^\d+$/.test(String(remote.Id))||String(remote.CustomerRef?.value)!==customerId||remote.PrivateNote!==document.payload.PrivateNote||remote.TxnDate!==document.payload.TxnDate||cents(remote.TotalAmt)!==Number(entry.amount_cents))throw Error('Accounting export evidence mismatch');
 if(document.type==='payment'&&(cents(remote.UnappliedAmt)!==Number(entry.amount_cents)||(remote.Line??[]).some(l=>(l.LinkedTxn??[]).length)))throw Error('Advance is not unapplied');
 if(document.type==='credit_memo'&&(cents(remote.TxnTaxDetail?.TotalTax??0)!==cents(document.payload.TxnTaxDetail?.TotalTax??0)||cents(remote.Balance)!==Number(entry.amount_cents)))throw Error('Credit memo balance mismatch');
 return String(remote.Id);
}
