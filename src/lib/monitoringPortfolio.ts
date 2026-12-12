/** Contracted monitoring revenue only. Payment collection and ownership are separate measures. */
export interface MonitoringContractRate {
  agreement_type: string | null;
  monthly_price: number | null;
  mail_invoice_fee: number | null;
  /** Present only when an applied-rate lookup supplies the current amount; null means unresolved. */
  current_monthly_cents?: number | null;
}

export function isMonitoringAgreement(contract: MonitoringContractRate): boolean {
  // Legacy agreements predate the type column; the migration defaults these to monitoring.
  return (contract.agreement_type ?? 'monitoring') === 'monitoring';
}

export function monitoringRmrCents(contract: MonitoringContractRate): number | null {
  if (!isMonitoringAgreement(contract)) return 0;
  if (contract.current_monthly_cents !== undefined) {
    const cents = contract.current_monthly_cents;
    return cents !== null && Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
  }
  if (contract.monthly_price === null || !Number.isFinite(contract.monthly_price)) return null;
  const fee = contract.mail_invoice_fee ?? 0;
  if (!Number.isFinite(fee) || fee < 0) return null;
  const cents = Math.round(contract.monthly_price * 100) - Math.round(fee * 100);
  return cents >= 0 ? cents : null;
}

export function summarizeMonitoringRates(contracts: MonitoringContractRate[]) {
  let cents = 0;
  let unknownCount = 0;
  let count = 0;
  for (const contract of contracts) {
    if (!isMonitoringAgreement(contract)) continue;
    count++;
    const rate = monitoringRmrCents(contract);
    if (rate === null) unknownCount++;
    else cents += rate;
  }
  return { cents, unknownCount, count };
}

export interface AppliedMonitoringRate {
  contract_id: string;
  current_monthly_cents: number | null;
}

export function appliedMonitoringRateMap(applications: AppliedMonitoringRate[]) {
  const current = new Map<string,number|null>();
  for (const row of applications) {
    // A paginated read can cross an application boundary; conflicting values require refresh.
    if (current.has(row.contract_id) && current.get(row.contract_id)!==row.current_monthly_cents) current.set(row.contract_id,null);
    else current.set(row.contract_id,row.current_monthly_cents);
  }
  return current;
}

/** An unavailable lookup must never present signed values as verified current rates. */
export function withAppliedMonitoringRates<T extends MonitoringContractRate & {id:string}>(contracts:T[], applications:AppliedMonitoringRate[] | null): T[] {
  if (applications === null) return contracts.map(contract=>({...contract,current_monthly_cents:null}));
  const current=appliedMonitoringRateMap(applications);
  return contracts.map(contract=>current.has(contract.id)?{...contract,current_monthly_cents:current.get(contract.id)!}:contract);
}

type ProjectionPage<T> = {data:T[] | null; error:unknown};

/** Read the authorized history in stable pages. A failed page invalidates the entire lookup. */
export async function loadMonitoringApplications<T extends AppliedMonitoringRate>(
  readPage: (offset: number) => PromiseLike<{data: unknown; error: unknown}>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await readPage(offset);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Monitoring rate history unavailable');
    rows.push(...data as T[]);
    if (data.length < 500) return rows;
  }
}

/** Unknown or unauthorized revenue is not zero; an empty verified portfolio is zero. */
export function knownMonitoringRmr(summary: ReturnType<typeof summarizeMonitoringRates> | null): number | null {
  if (summary === null || (summary.count > 0 && summary.count === summary.unknownCount)) return null;
  return summary.cents;
}

/** Retry only missing optional schema columns, never authorization or transport errors. */
export async function loadMonitoringProjection<T>(
  readPage:(extended:boolean,offset:number)=>PromiseLike<ProjectionPage<T>>,
  optionalColumns:readonly string[],
  normalizeLegacy:(row:T)=>T,
):Promise<{rows:T[];extended:boolean}> {
  async function readAll(extended:boolean) {
    const rows:T[]=[];
    for(let offset=0;;offset+=500) {
      const {data,error}=await readPage(extended,offset);
      if(error) throw error;
      const page=data??[];
      rows.push(...page);
      if(page.length<500) return rows;
    }
  }
  try {return {rows:await readAll(true),extended:true};}
  catch(error) {
    const err=error as {code?:string;message?:string}|null;
    if(!err || !['42703','PGRST204'].includes(err.code??'') ||
       !optionalColumns.some(column=>new RegExp('\\b'+column+'\\b','i').test(err.message??''))) throw error;
    // Restart pagination, so no mixed-schema or duplicate rows survive a mid-read failure.
    return {rows:(await readAll(false)).map(normalizeLegacy),extended:false};
  }
}
