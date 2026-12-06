const cents=v=>Math.round(Number(v)*100);
export function buildQboCreditApplication({applicationId,amountCents,customerId,invoice,credit}){
 if(!Number.isSafeInteger(amountCents)||amountCents<=0||!/^\d+$/.test(customerId)||!/^\d+$/.test(String(invoice?.Id))||!/^\d+$/.test(String(credit?.Id))||String(invoice.CustomerRef?.value)!==customerId||String(credit.CustomerRef?.value)!==customerId||!(cents(invoice.Balance)>=amountCents)||!(cents(credit.Balance)>=amountCents))throw Error('Credit application mapping or balance mismatch');
 return {CustomerRef:{value:customerId},TotalAmt:0,PrivateNote:'MJV application '+applicationId,Line:[{Amount:amountCents/100,LinkedTxn:[{TxnId:String(invoice.Id),TxnType:'Invoice'}]},{Amount:amountCents/100,LinkedTxn:[{TxnId:String(credit.Id),TxnType:'CreditMemo'}]}]};
}
export function verifyQboCreditApplication(remote,payload){
 if(!remote||!/^\d+$/.test(String(remote.Id))||remote.PrivateNote!==payload.PrivateNote||String(remote.CustomerRef?.value)!==payload.CustomerRef.value||Number(remote.TotalAmt)!==0||Number(remote.UnappliedAmt??0)!==0||remote.Line?.length!==2)throw Error('Credit application evidence mismatch');
 for(const expected of payload.Line){
 const matches=remote.Line.filter(l=>l.LinkedTxn?.length===1&&l.LinkedTxn[0].TxnType===expected.LinkedTxn[0].TxnType&&String(l.LinkedTxn[0].TxnId)===expected.LinkedTxn[0].TxnId&&cents(l.Amount)===cents(expected.Amount));
 if(matches.length!==1)throw Error('Credit application links mismatch');
 }
 return String(remote.Id);
}
