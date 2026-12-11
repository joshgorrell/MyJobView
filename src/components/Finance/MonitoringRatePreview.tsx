import { useState, useRef, useEffect } from 'react';
import { monitoringRateNotice } from '../../lib/monitoringRateNotice';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';
import { appliedMonitoringRateMap } from '../../lib/monitoringPortfolio';
import { previewRateAdjustment, type RateCandidate } from '../../lib/monitoringRateAdjustments';

type RateApplication = {proposal_id:string;contract_id:string;period_start:string;applied_at:string;previous_amount:number;applied_amount:number;current_monthly_cents:number|null};
type ScheduleReadiness = {proposal_id:string;next_billing_date:string|null;calendar_months:number|null;readiness:string};
const readinessLabels: Record<string,string> = {
  applied:'Applied to recurring billing',
  inactive_agreement:'Agreement inactive',
  rate_changed:'Rate changed — review again',
  review_superseded:'Newer review — reauthorization required',
  notice_changed:'Notice wording changed — review again',
  review_required:'Review evidence incomplete',
  schedule_unverified:'Billing schedule not verified',
  awaiting_billing_boundary:'Waiting for eligible billing period',
  prepaid_period:'Prepaid period protected',
  issued_period_overlap:'Existing issued period overlaps — review required',
  awaiting_billing_date:'Waiting for billing date',
  boundary_due_review_required:'Billing boundary due — execution not enabled',
};

export default function MonitoringRatePreview({ accounts, organizationId, canEditCosts }: { accounts: (RateCandidate & { label: string })[]; organizationId: string; canEditCosts: boolean }) {
  const [history,setHistory] = useState<{id:string;request_id:string;contract_id:string;effective_date:string;original_monthly_cents:number;proposed_monthly_cents:number;created_at:string}[]>([]);
  const [approvedIds,setApprovedIds] = useState<string[]>([]);
  const [cancelledIds,setCancelledIds] = useState<string[]>([]);
  const [cancelId,setCancelId] = useState('');
  const [cancelReason,setCancelReason] = useState('');
  async function cancelAuthorization() {
    if (!canEditCosts || approvalBusy || applicationError || applications[cancelId] || schedule[cancelId]?.readiness==='applied' || !cancelId || !cancelReason.trim()) return;
    setApprovalBusy(true); setApprovalMessage('');
    try {
      const {error}=await supabase.rpc('cancel_monitoring_rate_approval',{p_organization_id:organizationId,p_proposal_id:cancelId,p_reason:cancelReason.trim()});
      if(error) throw new Error(error.message);
      setCancelId(''); setCancelReason('');
      setApprovalMessage('Authorization cancelled. Original history retained.');
      await loadHistory();
    } catch(e) {setApprovalMessage(e instanceof Error?e.message:'Cancellation failed.');}
    finally {setApprovalBusy(false);}
  }
  const [approvalSelection,setApprovalSelection] = useState<string[]>([]);
  const [approvalBusy,setApprovalBusy] = useState(false);
  const [approvalMessage,setApprovalMessage] = useState('');
  async function approveSelected() {
    if (!canEditCosts || approvalBusy || !approvalSelection.length) return;
    setApprovalBusy(true); setApprovalMessage('');
    try {
      const {data,error}=await supabase.rpc('approve_monitoring_rate_proposals',{p_organization_id:organizationId,p_proposal_ids:approvalSelection});
      if(error) throw new Error(error.message);
      setApprovalSelection([]);
      setApprovalMessage(String(data)+' proposals administratively approved. No billing changes scheduled.');
      await loadHistory();
    } catch(e) {setApprovalMessage(e instanceof Error?e.message:'Approval failed. No partial batch approved.');}
    finally {setApprovalBusy(false);}
  }
  const [applications,setApplications] = useState<Record<string,RateApplication>>({});
  const [applicationError,setApplicationError] = useState(false);
  const [schedule,setSchedule] = useState<Record<string,ScheduleReadiness>>({});
  const [scheduleError,setScheduleError] = useState(false);
  const historyRequest=useRef(0);
  const [historyError,setHistoryError] = useState(false);
  const [historyLoading,setHistoryLoading] = useState(true);
  async function loadHistory() {
    const requestId=++historyRequest.current;
    setHistoryLoading(true); setHistoryError(false); setScheduleError(false); setSchedule({}); setApplications({}); setApplicationError(false);
    setCancelId(''); setApprovalSelection([]);
    try {
      const rows: typeof history = [];
      const approved: string[] = [];
      const cancelled: string[] = [];
      for(let offset=0;;offset+=500) {
        const {data,error}=await supabase.from('security_monitoring_rate_proposals').select('id,request_id,contract_id,effective_date,original_monthly_cents,proposed_monthly_cents,created_at').eq('organization_id',organizationId).order('created_at',{ascending:false}).order('id').range(offset,offset+499);
        if(error) throw error;
        const page=data??[];
        rows.push(...page);
        for(let i=0;i<page.length;i+=100) {
          const {data:approvals,error:approvalError}=await supabase.from('security_monitoring_rate_approvals').select('proposal_id,cancelled_at').eq('organization_id',organizationId).in('proposal_id',page.slice(i,i+100).map(row=>row.id));
          if(approvalError) throw approvalError;
          approved.push(...(approvals??[]).filter(row=>!row.cancelled_at).map(row=>row.proposal_id));
          cancelled.push(...(approvals??[]).filter(row=>row.cancelled_at).map(row=>row.proposal_id));
        }
        if(page.length<500) break;
      }
      if(requestId!==historyRequest.current) return;
      setApprovedIds(approved);
      setCancelledIds(cancelled);
      setApprovalSelection([]);
      setHistory(rows);
      try {
        const applied:Record<string,RateApplication>={};
        for(let offset=0;;offset+=500) {
          const {data,error}=await supabase.rpc('monitoring_rate_application_history',{p_organization_id:organizationId}).order('period_start').order('proposal_id').range(offset,offset+499);
          if(error) throw error;
          const page=(data??[]) as RateApplication[];
          for(const row of page) applied[row.proposal_id]=row;
          if(page.length<500) break;
        }
        if(requestId===historyRequest.current) setApplications(applied);
      } catch {if(requestId===historyRequest.current) setApplicationError(true);}
      if(approved.length) {
        try {
          const readiness:Record<string,ScheduleReadiness>={};
          for(let offset=0;;offset+=500) {
            const {data,error}=await supabase.rpc('monitoring_rate_schedule_readiness',{p_organization_id:organizationId}).order('effective_date').order('proposal_id').range(offset,offset+499);
            if(error) throw error;
            const page=(data??[]) as ScheduleReadiness[];
            for(const row of page) readiness[row.proposal_id]=row;
            if(page.length<500) break;
          }
          if(requestId===historyRequest.current) setSchedule(readiness);
        } catch {if(requestId===historyRequest.current) setScheduleError(true);}
      }
    } catch {if(requestId===historyRequest.current) {setHistory([]);setHistoryError(true);}}
    finally {if(requestId===historyRequest.current) setHistoryLoading(false);}
  }
  useEffect(()=>{void loadHistory();return ()=>{historyRequest.current++;};},[organizationId]);
  const [noticeSubject,setNoticeSubject] = useState('Proposed monitoring service rate adjustment');
  const [noticeIntro,setNoticeIntro] = useState('Thank you for trusting us with your security needs.');
  const [noticeClosing,setNoticeClosing] = useState('Please contact our office with any questions.');
  const [noticeOverrides,setNoticeOverrides] = useState<Record<string,string>>({});
  const [campaignId,setCampaignId] = useState('');
  const [campaignMessage,setCampaignMessage] = useState('');
  const [campaignBusy,setCampaignBusy] = useState(false);
  const [campaignSubject,setCampaignSubject] = useState('Proposed monitoring service rate adjustment');
  const [campaignIntro,setCampaignIntro] = useState('Thank you for trusting us with your security needs.');
  const [campaignClosing,setCampaignClosing] = useState('Please contact our office with any questions.');
  async function saveCampaign() {
    if (!campaignId || campaignBusy || !canEditCosts || !campaignSubject.trim()) return;
    setCampaignBusy(true); setCampaignMessage('');
    try {
      const ids:string[]=[];
      for(let offset=0;;offset+=500) {
        const {data,error}=await supabase.from('security_monitoring_rate_proposals').select('id').eq('organization_id',organizationId).eq('request_id',campaignId).order('id').range(offset,offset+499);
        if(error) throw new Error(error.message);
        ids.push(...(data??[]).map(row=>row.id));
        if(ids.length>5000) throw new Error('Campaign exceeds 5000 proposals');
        if(!data || data.length<500) break;
      }
      if(!ids.length) throw new Error('Campaign unavailable');
      const {data,error}=await supabase.rpc('save_monitoring_rate_campaign_drafts',{p_organization_id:organizationId,p_proposal_ids:ids,p_subject:campaignSubject.trim(),p_introduction:campaignIntro,p_closing:campaignClosing});
      if(error) throw new Error(error.message);
      setCampaignMessage(String(data)+' drafts saved. Individual messages preserved. Nothing sent.');
      setReviewId('');
    } catch(e) {setCampaignMessage(e instanceof Error?e.message:'Unable to save campaign');}
    finally {setCampaignBusy(false);}
  }
  const [draftBusy,setDraftBusy] = useState(false);
  const [draftMessage,setDraftMessage] = useState('');
  const [reviewId,setReviewId] = useState('');
  const [decision,setDecision] = useState('needs_review');
  const [evidence,setEvidence] = useState('');
  const [notice,setNotice] = useState('');
  const [delivered,setDelivered] = useState('');
  const [earliest,setEarliest] = useState('');
  const [prepaid,setPrepaid] = useState('');
  const [reviewBusy,setReviewBusy] = useState(false);
  const [reviewMessage,setReviewMessage] = useState('');
  const [reviews,setReviews] = useState<{id:string;decision:string;evidence:string;created_at:string}[]>([]);
  useEffect(()=>{
    let current = true;
    setReviews([]);
    setEvidence(''); setDecision('needs_review'); setNotice(''); setDelivered(''); setEarliest(''); setPrepaid('');
    if(reviewId) void (async()=>{
      const {data,error}=await supabase.from('security_monitoring_rate_reviews').select('id,decision,evidence,created_at').eq('organization_id',organizationId).eq('proposal_id',reviewId).order('created_at',{ascending:false}).limit(100);
      if(current) {if(error) setReviewMessage('Review history unavailable.'); else setReviews(data ?? []);}
    })();
    return ()=>{current=false;};
  },[reviewId,organizationId]);
  async function recordReview() {
    if(reviewBusy || !canEditCosts || !history.some(row=>row.id===reviewId) || !evidence.trim()) return;
    setReviewBusy(true); setReviewMessage('');
    try {
      const {error}=await supabase.rpc('record_monitoring_rate_review',{p_organization_id:organizationId,p_proposal_id:reviewId,p_decision:decision,p_evidence:evidence.trim(),p_notice_required:notice===''?null:notice==='yes',p_notice_delivered_on:delivered||null,p_earliest_allowed_date:earliest||null,p_prepaid_through:prepaid||null});
      if(error) throw new Error(error.message);
      setReviewId('');
      setReviewMessage('Review recorded. No billing change authorized.');
    } catch(e) {setReviewMessage(e instanceof Error?e.message:'Unable to record review.');}
    finally {setReviewBusy(false);}
  }
  useEffect(()=>{
    let current=true;
    setDraftMessage('');
    if (!reviewId) return;
    setDraftBusy(true);
    void (async()=>{
      try {
        const {data,error}=await supabase.from('security_monitoring_rate_notice_drafts').select('subject,introduction,closing,individual_message').eq('organization_id',organizationId).eq('proposal_id',reviewId).maybeSingle();
        if (!current) return;
        if(error) throw new Error(error.message);
        if(data) {
          setNoticeSubject(data.subject);setNoticeIntro(data.introduction);setNoticeClosing(data.closing);
          setNoticeOverrides(old=>({...old,[reviewId]:data.individual_message}));
        }
      } catch(e) {if(current)setDraftMessage(e instanceof Error?e.message:'Draft unavailable');}
      finally {if(current)setDraftBusy(false);}
    })();
    return ()=>{current=false;};
  },[reviewId,organizationId]);
  async function saveNoticeDraft() {
    if(draftBusy||!canEditCosts||!reviewId||!noticeSubject.trim())return;
    setDraftBusy(true);setDraftMessage('');
    try {
      const {error}=await supabase.rpc('save_monitoring_rate_notice_draft',{p_organization_id:organizationId,p_proposal_id:reviewId,p_subject:noticeSubject.trim(),p_introduction:noticeIntro,p_closing:noticeClosing,p_individual_message:noticeOverrides[reviewId]??''});
      if(error)throw new Error(error.message);
      setDraftMessage('Draft saved. No notice sent.');
    } catch(e){setDraftMessage(e instanceof Error?e.message:'Unable to save draft');}
    finally{setDraftBusy(false);}
  }
  const noticeProposal = history.find(row=>row.id===reviewId);
  const noticeDraft = noticeProposal ? monitoringRateNotice({customer:accounts.find(a=>a.id===noticeProposal.contract_id)?.label ?? 'Customer',originalCents:noticeProposal.original_monthly_cents,proposedCents:noticeProposal.proposed_monthly_cents,effectiveDate:noticeProposal.effective_date}) : null;
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState('');
  const request = useRef<{key:string; id:string} | null>(null);
  const [amount,setAmount] = useState('2');
  const [kind,setKind] = useState<'fixed'|'percentage'>('fixed');
  const [date,setDate] = useState('');
  const [excluded,setExcluded] = useState<string[]>([]);
  const [query,setQuery] = useState('');
  const [termFilter,setTermFilter] = useState('all');
  const input = /^\d+(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount)*100) : 0;
  const adjustment = kind === 'fixed' ? {kind, cents:input} as const : {kind,basisPoints:input} as const;
  const appliedBaselines = appliedMonitoringRateMap(Object.values(applications));
  const ratesUnavailable = historyLoading || historyError || applicationError;
  const rows = accounts.map(a=>({...a,monthlyRateCents:ratesUnavailable?null:appliedBaselines.has(a.id)?appliedBaselines.get(a.id)!:a.monthlyRateCents})).filter(a=>a.label.toLowerCase().includes(query.toLowerCase()) && (termFilter==='all' || (termFilter==='expired' && date && a.initialTermEnd && a.initialTermEnd < date) || (termFilter==='unknown' && !a.initialTermEnd))).map(a=>{
    const skip = excluded.includes(a.id);
    const result = previewRateAdjustment({...a,excluded:skip},adjustment,date);
    const delta = a.monthlyRateCents === null || !Number.isSafeInteger(input) || input <= 0 ? null : kind==='fixed'?input:Math.round(a.monthlyRateCents*input/10000);
    return {...a,...result,skip,delta};
  });
  const scenario = rows.reduce((sum,a)=>sum+(!a.skip && a.delta!==null?a.delta:0),0);
  const eligible = rows.filter(a=>a.proposedRateCents!==null);
  const selected = rows.filter(a=>!a.skip && a.delta!==null && a.delta>0 && a.monthlyRateCents!==null && Number.isSafeInteger(a.monthlyRateCents+a.delta) && a.monthlyRateCents+a.delta<=2147483647).map(a=>({id:a.id,originalMonthlyCents:a.monthlyRateCents!,proposedMonthlyCents:a.monthlyRateCents!+a.delta!}));
  async function save() {
    if (saving || ratesUnavailable || !canEditCosts || !selected.length || !date) return;
    const key = JSON.stringify([date,selected]);
    if (request.current?.key !== key) request.current={key,id:crypto.randomUUID()};
    setSaving(true); setMessage('');
    try {
      const {data,error}=await supabase.rpc('save_monitoring_rate_proposals',{p_organization_id:organizationId,p_request_id:request.current.id,p_effective_date:date,p_rows:selected});
      if(error) throw new Error(error.message);
      setMessage(String(data)+' rate changes saved. No billing changes scheduled.');
      await loadHistory();
    } catch(e) {setMessage(e instanceof Error?e.message:'Unable to save proposals.');}
    finally {setSaving(false);}
  }
  return <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
    <h3 className="font-semibold text-gray-900">Rate increase campaigns</h3>
    <p className="text-sm text-gray-600">Planning only. Scenario totals are not approved increases. Contract eligibility, notice and prepaid periods must be verified before scheduling.</p>
    {applicationError && <p role="alert" className="text-sm text-amber-700">Applied rate history is unavailable. Refresh history before preparing another campaign.</p>}
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <label>Increase type<select className="block border rounded p-2 w-full" value={kind} onChange={e=>setKind(e.target.value==='fixed'?'fixed':'percentage')}><option value="fixed">Monthly dollars</option><option value="percentage">Percentage</option></select></label>
      <label>Increase<input className="block border rounded p-2 w-full" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
      <label>Proposed effective date<input className="block border rounded p-2 w-full" type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    </div>
    <label>Initial term status<select className="block border rounded p-2 w-full" value={termFilter} onChange={e=>setTermFilter(e.target.value)}><option value="all">All active agreements</option><option value="expired">Estimated term ended before effective date</option><option value="unknown">Missing term information</option></select></label>
    <label>Search agreements<input className="block border rounded p-2 w-full" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
      <div>Scenario monthly increase: <strong>{formatCurrency(scenario/100)}</strong></div>
      <div>Scenario annual increase: <strong>{formatCurrency(scenario*12/100)}</strong></div>
      <div>Verified eligible: <strong>{eligible.length} / {rows.length}</strong></div>
    </div>
    {canEditCosts && <div><button type="button" disabled={saving||ratesUnavailable||!date||!selected.length} onClick={()=>void save()} className="bg-blue-600 text-white rounded px-3 py-2 disabled:opacity-50">{saving?'Saving…':'Save '+selected.length+' rate changes'}</button><p className="text-sm text-gray-600">Saving does not verify eligibility, approve an increase or schedule billing.</p></div>}
    {message && <p role="status" className="text-sm">{message}</p>}
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Include','Agreement','Estimated term end','Current monthly','Scenario monthly','Eligibility exceptions'].map(x=><th key={x} className="p-2">{x}</th>)}</tr></thead><tbody>
      {rows.map(a=><tr key={a.id} className="border-t"><td className="p-2"><input type="checkbox" aria-label={'Include '+a.label} checked={!a.skip} onChange={e=>setExcluded(old=>e.target.checked?old.filter(id=>id!==a.id):[...old,a.id])}/></td><td className="p-2">{a.label}</td><td className="p-2">{a.initialTermEnd ?? "Unknown"}</td><td className="p-2">{a.monthlyRateCents===null?'—':formatCurrency(a.monthlyRateCents/100)}</td><td className="p-2">{a.skip||a.delta===null||a.monthlyRateCents===null?'—':formatCurrency((a.monthlyRateCents+a.delta)/100)}</td><td className="p-2">{a.reasons.join('; ')||'Verified'}</td></tr>)}
    </tbody></table></div>
    <div className="border-t pt-4">
      <h4 className="font-semibold">Saved rate increase campaigns</h4>
      <p className="text-sm text-gray-600">All saved rate changes. Administrative authorization does not schedule billing.</p>
      {scheduleError && <p role="status" className="text-sm text-amber-700">Billing readiness could not be loaded. Authorizations are not proof that billing is scheduled.</p>}
      <button type="button" onClick={()=>void loadHistory()} disabled={historyLoading} className="text-blue-700 underline">Refresh history</button>
      {historyLoading ? <p>Loading history…</p> : historyError ? <p role="alert">Proposal history unavailable.</p> : !history.length ? <p>No saved proposals.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Agreement','Requested date','Original rate','Proposed rate','Created','Approval','Billing readiness'].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{history.map(row=><tr key={row.id} className="border-t"><td className="p-2">{accounts.find(a=>a.id===row.contract_id)?.label ?? row.contract_id}</td><td className="p-2">{row.effective_date}</td><td className="p-2">{formatCurrency(row.original_monthly_cents/100)}</td><td className="p-2">{formatCurrency(row.proposed_monthly_cents/100)}</td><td className="p-2">{row.created_at.slice(0,10)}</td><td className="p-2">{applications[row.id] || schedule[row.id]?.readiness==='applied'?'Applied':cancelledIds.includes(row.id)?'Cancelled':approvedIds.includes(row.id)?(canEditCosts && !applicationError && !scheduleError && !!schedule[row.id]?<button type="button" disabled={approvalBusy} className="text-blue-700 underline" onClick={()=>{setCancelId(row.id);setCancelReason('');}}>Authorized · cancel</button>:'Authorized'):canEditCosts?<label className="flex gap-2 items-center"><input type="checkbox" disabled={approvalBusy} checked={approvalSelection.includes(row.id)} onChange={e=>setApprovalSelection(old=>e.target.checked?[...old,row.id]:old.filter(id=>id!==row.id))}/>Select</label>:'Pending'}</td><td className="p-2 min-w-[12rem]">{applications[row.id] ? <><div className="font-medium text-green-700">Applied · {applications[row.id].period_start}</div><div className="text-xs text-gray-500">Cycle amount: {formatCurrency(Number(applications[row.id].previous_amount))} → {formatCurrency(Number(applications[row.id].applied_amount))}</div></> : approvedIds.includes(row.id) ? scheduleError || !schedule[row.id] ? 'Readiness unavailable' : <><div className="font-medium">{readinessLabels[schedule[row.id].readiness] ?? 'Review required'}</div><div className="text-xs text-gray-500">Next billing: {schedule[row.id].next_billing_date ?? 'Unknown'}{schedule[row.id].calendar_months ? ' · '+schedule[row.id].calendar_months+' month cycle' : ''}</div></> : '—'}</td></tr>)}</tbody></table></div>}
      {canEditCosts && !historyLoading && !historyError && <div className="border rounded p-4 space-y-2">
        <h4 className="font-semibold">Campaign authorization</h4>
        <p className="text-sm text-gray-600">Select reviewed rate changes above. The entire batch is rejected if any proposal fails server-side eligibility checks. Approval does not send notices or change billing.</p>
        <button type="button" disabled={approvalBusy||!approvalSelection.length} onClick={()=>void approveSelected()} className="bg-blue-600 text-white rounded px-3 py-2 disabled:opacity-50">Authorize {approvalSelection.length} selected rate changes</button>
        {cancelId && <div className="border rounded p-3 space-y-2"><label className="block">Cancellation reason<textarea className="block border rounded p-2 w-full" maxLength={4000} value={cancelReason} onChange={e=>setCancelReason(e.target.value)}/></label><button type="button" disabled={approvalBusy||!cancelReason.trim()} onClick={()=>void cancelAuthorization()} className="border rounded px-3 py-2">Confirm cancellation</button> <button type="button" disabled={approvalBusy} onClick={()=>setCancelId('')}>Keep authorization</button></div>}
        {approvalMessage && <p role="status">{approvalMessage}</p>}
      </div>}
      {canEditCosts && <section className="border rounded p-4 space-y-3">
        <h4 className="font-semibold">Bulk campaign notice wording</h4>
        <p className="text-sm text-gray-600">Applies shared wording to every proposal in the selected saved request, including records outside the recent history list. Individual additional messages are preserved. No notices are sent.</p>
        <fieldset disabled={campaignBusy||draftBusy} className="space-y-3">
          <label className="block">Saved campaign<select className="block border rounded p-2 w-full" value={campaignId} onChange={e=>setCampaignId(e.target.value)}><option value="">Select campaign</option>{[...new Map(history.map(row=>[row.request_id,row])).values()].map(row=><option key={row.request_id} value={row.request_id}>{row.created_at.slice(0,10)} · effective {row.effective_date} · {row.request_id.slice(0,8)}</option>)}</select></label>
          <label className="block">Subject<input className="block border rounded p-2 w-full" maxLength={250} value={campaignSubject} onChange={e=>setCampaignSubject(e.target.value)}/></label>
          <label className="block">Introduction<textarea className="block border rounded p-2 w-full" maxLength={4000} value={campaignIntro} onChange={e=>setCampaignIntro(e.target.value)}/></label>
          <label className="block">Closing<textarea className="block border rounded p-2 w-full" maxLength={4000} value={campaignClosing} onChange={e=>setCampaignClosing(e.target.value)}/></label>
          <button type="button" disabled={!campaignId||!campaignSubject.trim()||campaignBusy} onClick={()=>void saveCampaign()} className="bg-blue-600 text-white rounded px-3 py-2 disabled:opacity-50">Save shared wording for entire campaign</button>
        </fieldset>
        {campaignMessage && <p role="status">{campaignMessage}</p>}
      </section>}
      <div className="border-t pt-4 space-y-3">
        <h4 className="font-semibold">Contract and notice review</h4>
        <p className="text-sm text-gray-600">Record verified evidence for one saved proposal. This does not approve, send notices or schedule billing.</p>
        <label className="block">Saved rate change<select disabled={reviewBusy||draftBusy} className="block border rounded p-2 w-full" value={reviewId} onChange={e=>setReviewId(e.target.value)}><option value="">Select rate change</option>{history.map(row=><option key={row.id} value={row.id}>{accounts.find(a=>a.id===row.contract_id)?.label ?? row.contract_id} — {row.effective_date} — {formatCurrency(row.proposed_monthly_cents/100)}</option>)}</select></label>
        {noticeDraft && canEditCosts && <section className="border rounded p-4 space-y-3">
          <h4 className="font-semibold">Editable notice draft</h4>
          <p className="text-sm text-gray-600">Shared wording can be reused across previews. Save stores wording for the selected proposal only. Nothing is sent.</p>
          <fieldset disabled={draftBusy} className="space-y-3"><label className="block">Shared subject<input className="block border rounded p-2 w-full" maxLength={250} value={noticeSubject} onChange={e=>setNoticeSubject(e.target.value)}/></label>
          <label className="block">Shared introduction<textarea className="block border rounded p-2 w-full" maxLength={4000} value={noticeIntro} onChange={e=>setNoticeIntro(e.target.value)}/></label>
          <label className="block">Shared closing<textarea className="block border rounded p-2 w-full" maxLength={4000} value={noticeClosing} onChange={e=>setNoticeClosing(e.target.value)}/></label>
          <label className="block">Individual additional message<textarea className="block border rounded p-2 w-full" maxLength={4000} value={noticeOverrides[reviewId]??''} onChange={e=>setNoticeOverrides(old=>({...old,[reviewId]:e.target.value}))}/></label>
          <button type="button" disabled={draftBusy||!noticeSubject.trim()} onClick={()=>void saveNoticeDraft()} className="bg-blue-600 text-white rounded px-3 py-2">Save notice draft</button></fieldset>
          {draftMessage && <p role="status">{draftMessage}</p>}
          <div className="border rounded p-3 whitespace-pre-wrap text-sm"><strong>{noticeSubject}</strong><p>{noticeIntro}</p><p>{noticeDraft.body}</p><p>{noticeOverrides[reviewId]}</p><p>{noticeClosing}</p></div>
        </section>}
        {reviewId && <>
          {reviews.map(r=><div key={r.id} className="border rounded p-2 text-sm"><strong>{r.decision.replace(/_/g,' ')}</strong> · {r.created_at.slice(0,10)}<p className="whitespace-pre-wrap">{r.evidence}</p></div>)}
          {canEditCosts && <fieldset disabled={reviewBusy} className="space-y-3">
            <label className="block">Review decision<select className="block border rounded p-2 w-full" value={decision} onChange={e=>setDecision(e.target.value)}><option value="needs_review">Needs further review</option><option value="ineligible">Ineligible</option><option value="reviewed">Evidence reviewed (not approval)</option></select></label>
            <label className="block">Contractual evidence and authorization details<textarea className="block border rounded p-2 w-full" maxLength={4000} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
            <label className="block">Notice required<select className="block border rounded p-2 w-full" value={notice} onChange={e=>setNotice(e.target.value)}><option value="">Unknown</option><option value="yes">Yes</option><option value="no">No</option></select></label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label>Notice delivered<input className="block border rounded p-2 w-full" type="date" value={delivered} onChange={e=>setDelivered(e.target.value)}/></label>
              <label>Earliest permitted date<input className="block border rounded p-2 w-full" type="date" value={earliest} onChange={e=>setEarliest(e.target.value)}/></label>
              <label>Paid through date<input className="block border rounded p-2 w-full" type="date" value={prepaid} onChange={e=>setPrepaid(e.target.value)}/></label>
            </div>
            <button type="button" disabled={reviewBusy||!evidence.trim()||(decision==='reviewed'&&(!notice||!earliest||!prepaid||(notice==='yes'&&!delivered)))} onClick={()=>void recordReview()} className="bg-blue-600 text-white rounded px-3 py-2 disabled:opacity-50">Record review evidence</button>
          </fieldset>}
        </>}
        {reviewMessage && <p role="status">{reviewMessage}</p>}
      </div>
    </div>
  </section>;
}
