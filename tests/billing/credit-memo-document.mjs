import {test} from 'node:test';
import assert from 'node:assert/strict';
import {creditMemoDocument} from '../../src/components/Invoices/creditMemoDocument.mjs';
const memo={memo_number:12,memo_date:'2026-12-06',kind:'adjustment',disposition:'account',subtotal:100,tax_amount:9,tax_review_required:false,notes:'<script>alert(1)</script>',lines:[{description:'Remote & labor',quantity:2,unit_price:50}]};
test('draft print preserves verified tax and escapes all user content',()=>{const html=creditMemoDocument(memo,'<Customer>',{company_name:'Dealer',company_logo_url:'javascript:alert(1)'},'INV-1');assert.match(html,/DRAFT — NOT ISSUED/);assert.match(html,/\$109\.00/);assert.match(html,/Remote &amp; labor/);assert.match(html,/&lt;Customer&gt;/);assert.doesNotMatch(html,/<script>|javascript:/);});
test('unverified tax never displays a final total',()=>{const html=creditMemoDocument({...memo,tax_review_required:true},'Customer',{},null);assert.match(html,/Pending review/);assert.doesNotMatch(html,/\$109\.00/);});

test('issued credit memo shows the verified credit without a draft notice', () => {
 const html = creditMemoDocument({...memo, status: 'issued'}, 'Customer', {}, 'INV-1');
 assert.match(html, /Total credit/);
 assert.match(html, /\$109\.00/);
 assert.match(html, /Original invoice: INV-1/);
 assert.doesNotMatch(html, /DRAFT — NOT ISSUED|Proposed total/);
});
