export function creditMemoDocument(memo: {
 status?: string;
 memo_number?: number;
 memo_date: string;
 kind: string;
 disposition: string;
 subtotal?: number;
 tax_amount?: number | null;
 tax_review_required?: boolean;
 notes: string;
 lines: {description: string; quantity: number; unit_price: number}[];
}, customer: string | null, company: {company_name?: string | null; company_email?: string | null; company_logo_url?: string | null}, invoiceNumber?: string | null): string;
