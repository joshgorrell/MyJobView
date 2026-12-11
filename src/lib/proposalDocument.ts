import { supabase } from './supabase';
export interface ProposalDocument { filename: string; content: string; mimeType: string }

export async function loadProposalDocument(proposalId: string, proposalNumber: string, includePromisePage?: boolean, templateId?: string | null, displayOverrides: Record<string, boolean> = {}, coverPageImage?: string): Promise<ProposalDocument> {
  const { data, error } = await supabase.functions.invoke('generate-proposal-pdf', { body: { proposalId, templateId, coverPageImage, displayOptions: { ...displayOverrides, includePromisePage } } });
  if (error) throw error;
  if (typeof data?.base64 === 'string' && data.base64) return { filename: `Proposal-${proposalNumber}.pdf`, content: data.base64, mimeType: 'application/pdf' };
  if (typeof data === 'string' && /^\s*<!doctype html/i.test(data)) {
    let binary = '';
    for (const byte of new TextEncoder().encode(data)) binary += String.fromCharCode(byte);
    return { filename: `Proposal-${proposalNumber}.html`, content: btoa(binary), mimeType: 'text/html;charset=utf-8' };
  }
  throw new Error('The proposal document could not be generated. Please try again before sending.');
}

function documentBytes(file: ProposalDocument) {
  return Uint8Array.from(atob(file.content), character => character.charCodeAt(0));
}

export function proposalPreviewUrl(file: ProposalDocument): string {
  const bytes = documentBytes(file);
  if (file.mimeType === 'application/pdf') return URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));

  const heading = `<base href="${window.location.origin}/"><style>.print-actions{display:none!important}</style>`;
  const html = new TextDecoder().decode(bytes).replace(/<head[^>]*>/i, match => match + heading);
  return URL.createObjectURL(new Blob([html], { type: file.mimeType }));
}

const letterWidthPx = 720;
const letterHeightPx = 960;

async function createDocumentFrame(file: ProposalDocument) {
  const url = proposalPreviewUrl(file);
  const frame = document.createElement('iframe');
  frame.title = 'Proposal document';
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${letterWidthPx}px;height:${letterHeightPx}px;border:0;pointer-events:none`;
  const remove = () => {
    frame.remove();
    URL.revokeObjectURL(url);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('The proposal document took too long to load.')), 20_000);
      frame.onload = () => { window.clearTimeout(timer); resolve(); };
      frame.onerror = () => { window.clearTimeout(timer); reject(new Error('Could not open the proposal document.')); };
      frame.src = url;
      const activeDialog = document.activeElement?.closest('dialog:modal');
      (activeDialog ?? document.body).appendChild(frame);
    });
    return { frame, remove };
  } catch (error) {
    remove();
    throw error;
  }
}

export function printProposalFrame(frame: HTMLIFrameElement): void {
  const printWindow = frame.contentWindow;
  if (!printWindow) throw new Error('Could not open the proposal print dialog.');
  printWindow.focus();
  printWindow.print();
}

export async function printProposalDocument(file: ProposalDocument): Promise<void> {
  const { frame, remove } = await createDocumentFrame(file);
  const timeout = window.setTimeout(remove, 300_000);
  function cleanup() {
    window.clearTimeout(timeout);
    remove();
  }
  frame.contentWindow?.addEventListener('afterprint', cleanup, { once: true });
  try {
    printProposalFrame(frame);
  } catch (error) {
    cleanup();
    throw error;
  }
}

export async function prepareProposalPdf(file: ProposalDocument): Promise<ProposalDocument> {
  if (file.mimeType === 'application/pdf') return file;

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const { frame, remove } = await createDocumentFrame(file);
  try {
    const source = frame.contentDocument;
    if (!source?.body) throw new Error('Could not render the proposal for download.');
    const style = source.createElement('style');
    style.textContent = 'body{padding:0!important;margin:0!important}.cover-page,.styled-cover{height:960px;min-height:0!important}';
    source.head.appendChild(style);
    await source.fonts.ready;

    const body = source.body;
    const bodyTop = body.getBoundingClientRect().top;
    const height = Math.ceil(body.getBoundingClientRect().height);
    const pageBreaks = Array.from(body.querySelectorAll('.page-break, .cover-page, .styled-cover'), element => {
      const rect = element.getBoundingClientRect();
      return Math.round((element.matches('.cover-page, .styled-cover') ? rect.bottom : rect.top) - bodyTop);
    }).sort((a, b) => a - b);
    const indivisible = Array.from(body.querySelectorAll('tr, h1, h2, h3, figure, img'), element => {
      const rect = element.getBoundingClientRect();
      return { top: Math.round(rect.top - bodyTop), bottom: Math.round(rect.bottom - bodyTop) };
    });

    const pdf = new jsPDF({ unit: 'pt', format: 'letter', compress: true });
    // Render one page at a time to keep the canvas bounded on long proposals.
    for (let top = 0; top < height;) {
      const limit = Math.min(top + letterHeightPx, height);
      const nextBreak = pageBreaks.find(position => position > top + 1 && position <= limit);
      const crossing = indivisible.find(rect => rect.top > top + 32 && rect.top < limit && rect.bottom > limit);
      const bottom = nextBreak ?? crossing?.top ?? limit;
      const pageHeight = bottom - top;
      const canvas = await html2canvas(body, {
        width: letterWidthPx,
        height: pageHeight,
        y: top,
        windowWidth: letterWidthPx,
        windowHeight: letterHeightPx,
        scale: 1.5,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
      });
      if (top > 0) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 36, 36, 540, pageHeight * 0.75);
      canvas.width = 0;
      top = bottom;
    }
    const content = pdf.output('datauristring').split(',')[1];
    if (!content) throw new Error('Could not encode proposal PDF.');
    return { filename: file.filename.replace(/\.html$/i, '.pdf'), content, mimeType: 'application/pdf' };
  } finally {
    remove();
  }
}

export async function downloadProposalPdf(file: ProposalDocument): Promise<void> {
  downloadProposalDocument(await prepareProposalPdf(file));
}

export function downloadProposalDocument(file: ProposalDocument): void {
  const url = URL.createObjectURL(new Blob([documentBytes(file)], { type: file.mimeType }));
  const a = document.createElement('a');a.href = url;a.download = file.filename;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
