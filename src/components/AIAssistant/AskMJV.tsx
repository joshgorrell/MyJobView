import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Mic, Send, Sparkles, X } from 'lucide-react';
import { formatCurrency } from '../../lib/utils';
import { supabase } from '../../lib/supabase';

export type AskMJVReference = { kind: 'line' | 'change_order'; id: string; label: string } |
  { kind: 'scope'; id: string; label: string; text: string };
export type AskMJVAddition = { productId: string; roomId: string; room: string; quantity: number };
type CatalogCandidate = { id: string; name: string; model?: string; unit?: string; price?: number; thumbnail?: string };
type AdditionRequest = {
  requested: string; quantity: number; unit: string; room: string; roomId: string; candidates: CatalogCandidate[];
};
type Draft = { id: string; description?: string; quantity?: number; labor_hours?: number; labor_phase_id?: string | null };
type Answer = {
  message: string;
  additions?: AdditionRequest[];
  references: AskMJVReference[];
  measure: 'quantity' | 'labor' | 'none';
  totals: { unit: string; amount: number }[];
  groups: { room: string; unit: string; amount: number }[];
};
type Props = {
  kind: 'proposal' | 'sales_order';
  id: string;
  getDraft?: () => Draft | undefined;
  onReference: (reference: Exclude<AskMJVReference, { kind: 'scope' }>) => void;
  onReviewAdditions?: (items: AskMJVAddition[]) => void;
};

const formatAmount = (amount: number) => amount.toLocaleString(undefined, { maximumFractionDigits: 6 });
export function revealAskMJVTarget(element: HTMLElement) {
  element.scrollIntoView({ block: 'center', behavior: 'instant' });
  element.tabIndex = -1;
  element.focus({ preventScroll: true });
  element.animate?.([{ boxShadow: 'inset 0 0 0 2px #22d3ee' }, { boxShadow: 'inset 0 0 0 2px transparent' }], { duration: 2200 });
}

function ReviewAdditions({ requests, kind, onReview }: {
  requests: AdditionRequest[];
  kind: Props['kind'];
  onReview?: Props['onReviewAdditions'];
}) {
  const [selected, setSelected] = useState<Record<number, string>>({});
  const ready = requests.every((request, index) => request.candidates.some(candidate => candidate.id === selected[index]));

  return (
    <div className="space-y-2">
      {requests.map((request, index) => (
        <div key={index} className="space-y-1 rounded-lg border border-subtle p-2">
          <p className="font-medium">{request.requested} · {formatAmount(request.quantity)} {request.unit} · {request.room}</p>
          {request.candidates.length === 0 && (
            <p className="text-xs text-muted">No verified catalog match with the requested unit. Check Product Manager.</p>
          )}
          {request.candidates.map(candidate => (
            <label key={candidate.id} className="flex cursor-pointer items-center gap-2 rounded border border-subtle p-2 text-xs">
              <input type="radio" aria-label={`Select ${candidate.name} for ${request.room}`}
                checked={selected[index] === candidate.id}
                onChange={() => setSelected(previous => ({ ...previous, [index]: candidate.id }))} />
              {candidate.thumbnail && <img alt="" src={candidate.thumbnail} className="size-8 object-contain" />}
              <span className="flex-1">
                <span className="block font-medium">{candidate.name}</span>
                {[candidate.model, candidate.unit, candidate.price != null ? formatCurrency(candidate.price) : null].filter(Boolean).join(' · ')}
              </span>
            </label>
          ))}
          {kind === 'proposal' && selected[index] && onReview && (
            <button type="button" className="rounded bg-cyan-700 px-3 py-2 text-xs font-medium text-white"
              onClick={() => onReview([{ productId: selected[index], roomId: request.roomId, room: request.room, quantity: request.quantity }])}>
              Review in Add Item
            </button>
          )}
        </div>
      ))}
      {kind === 'sales_order' && onReview && (
        <button type="button" disabled={!ready} className="rounded bg-cyan-700 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
          onClick={() => onReview(requests.map((request, index) => ({
            productId: selected[index], roomId: request.roomId, room: request.room, quantity: request.quantity,
          })))}>
          Review New Change Order
        </button>
      )}
    </div>
  );
}

export function AskMJV({ kind, id, getDraft, onReference, onReviewAdditions }: Props) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [turns, setTurns] = useState<{ question: string; answer: Answer }[]>([]);
  const requestRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const speech: Partial<Pick<Window, 'SpeechRecognition' | 'webkitSpeechRecognition'>> = window;
  const SpeechRecognition = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;

  useEffect(() => () => {
    requestRef.current?.abort();
    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onresult = recognition.onerror = recognition.onend = null;
      recognition.stop();
    }
  }, []);
  useEffect(() => {
    if (open) textRef.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
  }, [open, turns]);

  function close(restoreFocus = true) {
    recognitionRef.current?.stop();
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }

  function dictate() {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    if (!SpeechRecognition) return;
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.onresult = event => {
      const spoken = Array.from(event.results).map(result => result[0].transcript).join(' ');
      setInput(previous => [previous.trim(), spoken].filter(Boolean).join(' ').slice(0, 4000));
    };
    recognition.onerror = () => setError('Dictation could not capture speech. You can type your question.');
    recognition.onend = () => {
      recognitionRef.current = null;
      setListening(false);
    };
    try {
      recognitionRef.current = recognition;
      setError('');
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setError('Dictation could not start. You can type your question.');
    }
  }

  async function ask(event: FormEvent) {
    event.preventDefault();
    const question = input.trim();
    if (!question || requestRef.current || listening) return;
    const request = new AbortController();
    requestRef.current = request;
    setBusy(true);
    setError('');
    try {
      const messages = [...turns.slice(-9).map(turn => turn.question), question]
        .map(content => ({ role: 'user', content }));
      const { data, error: invokeError } = await supabase.functions.invoke<Answer>('ai-assistant', {
        body: { mode: 'record_question', record: { kind, id, draft: getDraft?.() }, messages },
        signal: request.signal,
      });
      if (invokeError) {
        const body = await invokeError.context?.json?.().catch(() => null);
        throw new Error(body?.error || 'Ask MJV could not load an answer. Try again.');
      }
      if (!data?.message || !Array.isArray(data.references) || !Array.isArray(data.groups) || !Array.isArray(data.totals)) {
        throw new Error('Ask MJV did not return a record answer. Try again.');
      }
      setTurns(previous => [...previous, { question, answer: data }]);
      setInput('');
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : 'Try your question again.');
    } finally {
      requestRef.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return (
    <>
      <button ref={triggerRef} type="button" title="Ask MJV" aria-label="Ask MJV" aria-expanded={open}
        aria-controls={open ? panelId : undefined} onClick={() => open ? close() : setOpen(true)}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-cyan-500 hover:bg-elevated focus-visible:outline focus-visible:outline-cyan-500">
        <Sparkles className="size-4" aria-hidden="true" />
      </button>
      {open && createPortal(
        <section id={panelId} role="dialog" aria-label="Ask MJV"
          onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}
          className="fixed inset-x-2 bottom-2 z-[75] flex max-h-[min(70dvh,36rem)] flex-col overflow-hidden rounded-xl border border-subtle bg-surface text-primary shadow-2xl sm:left-auto sm:right-4 sm:w-[26rem] print:hidden">
          <div className="flex shrink-0 items-center justify-between border-b border-subtle px-4 py-2">
            <h2 className="text-sm font-semibold">Ask MJV</h2>
            <button type="button" onClick={() => close()} aria-label="Close Ask MJV" className="grid size-9 place-items-center rounded-lg hover:bg-elevated"><X className="size-4" /></button>
          </div>
          <div ref={transcriptRef} role="log" className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-3 text-sm">
            {turns.map(({ question, answer }, index) => (
              <article key={index} className="space-y-2">
                <p className="ml-5 whitespace-pre-wrap break-words rounded-lg bg-elevated px-3 py-2 font-medium">{question}</p>
                <p className="whitespace-pre-wrap break-words">{answer.message}</p>
                {answer.totals.length > 0 && (
                  <div className="rounded-lg border border-subtle p-2">
                    <p className="font-semibold">{answer.totals.map(({ unit, amount }) =>
                      answer.measure === 'labor' ? `${formatAmount(amount)} h ${unit}` : `${formatAmount(amount)} ${unit === 'pair' && amount !== 1 ? 'pairs' : unit}`).join(' · ')}</p>
                    {answer.groups.length > 1 && (
                      <ul className="mt-1 text-xs text-muted">
                        {answer.groups.map(({ room, unit, amount }) => (
                          <li key={JSON.stringify([room, unit])}>{room} · {formatAmount(amount)} {answer.measure === 'labor' ? `h ${unit}` : unit}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {answer.additions?.length ? <ReviewAdditions requests={answer.additions} kind={kind}
                  onReview={onReviewAdditions ? items => { close(false); onReviewAdditions(items); } : undefined} /> : null}
                {answer.references.map(reference => reference.kind === 'scope' ? (
                  <details key={`scope:${reference.id}`} className="text-xs">
                    <summary className="cursor-pointer text-cyan-600 underline">{reference.label}</summary>
                    <p className="mt-1 whitespace-pre-wrap break-words">{reference.text}</p>
                  </details>
                ) : (
                  <button key={`${reference.kind}:${reference.id}`} type="button"
                    onClick={() => { if (window.matchMedia('(max-width: 767px)').matches) close(false); onReference(reference); }}
                    className="block max-w-full break-words text-left text-xs text-cyan-600 underline dark:text-cyan-300">
                    {reference.label}
                  </button>
                ))}
              </article>
            ))}
            {busy && <p role="status" className="text-muted">Looking through this {kind === 'proposal' ? 'proposal' : 'sales order'}…</p>}
          </div>
          <form onSubmit={ask} className="shrink-0 border-t border-subtle p-3">
            {error && <p role="alert" className="mb-2 text-xs text-danger">{error}</p>}
            <div className="flex items-end gap-2">
              <textarea ref={textRef} aria-label="Question for Ask MJV" rows={2} maxLength={4000} value={input}
                onChange={event => setInput(event.target.value)} readOnly={busy}
                placeholder={kind === 'proposal' ? 'Ask about this proposal…' : 'Ask about this sales order…'}
                className="min-w-0 flex-1 resize-y rounded-lg border border-subtle bg-canvas px-3 py-2 text-base sm:text-sm"
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }} />
              {SpeechRecognition && <button type="button" onClick={dictate} disabled={busy} aria-label={listening ? 'Stop dictation' : 'Dictate question'}
                aria-pressed={listening} className={`grid size-10 shrink-0 place-items-center rounded-lg hover:bg-elevated ${listening ? 'text-danger' : ''}`}><Mic className="size-4" /></button>}
              <button type="submit" aria-label="Send question" disabled={busy || listening || !input.trim()}
                className="grid size-10 shrink-0 place-items-center rounded-lg bg-cyan-700 text-white disabled:opacity-50"><Send className="size-4" /></button>
            </div>
          </form>
        </section>,
        document.body,
      )}
    </>
  );
}
