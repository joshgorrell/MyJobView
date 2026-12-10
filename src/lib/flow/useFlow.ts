import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabase';
import { useAuth } from '../../contexts/AuthContext';
import { FlowEvent, FlowFilters } from './types';

const PAGE_SIZE = 50;
export function useFlow(filters: FlowFilters) {
  const { profile } = useAuth();
  const [events, setEvents] = useState<FlowEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [olderError, setOlderError] = useState('');
  const [pending, setPending] = useState(0);
  const [connected, setConnected] = useState(false);
  const generation = useRef(0);
  const loadingMoreVersion = useRef<number | null>(null);
  const readRevision = useRef(0);
  const eventsRef = useRef(events); eventsRef.current = events;
  const filterKey = JSON.stringify(filters);
  const filterRef = useRef(filters); filterRef.current = filters;
  const channelId = useRef(crypto.randomUUID());
  const userId = profile?.id;
  const organizationId = profile?.organization_id;

  const refresh = useCallback(async () => {
    const version = ++generation.current;
    setLoading(true); setLoadingMore(false); setError(''); setOlderError(''); setPending(0);
    try {
      const { data, error: failure } = await supabase.rpc('get_flow_events', { p_filters: filterRef.current, p_limit: PAGE_SIZE });
      if (failure) throw failure;
      if (version !== generation.current) return;
      setEvents((data || []) as FlowEvent[]); setHasMore((data || []).length === PAGE_SIZE);
    } catch (failure) {
      if (version === generation.current) setError(failure instanceof Error ? failure.message : 'Flow could not load. Please retry.');
    } finally { if (version === generation.current) setLoading(false); }
  }, []);

  const invalidate = useCallback(() => { generation.current++; }, []);
  useEffect(() => {
    setEvents([]); setHasMore(false);
    if (userId) void refresh();
    return invalidate;
  }, [filterKey, userId, refresh, invalidate]);

  const loadMore = async () => {
    const version = generation.current;
    if (loading || loadingMoreVersion.current === version || !hasMore || !events.length) return;
    loadingMoreVersion.current = version;
    setLoadingMore(true);
    setOlderError('');
    try {
      const { data, error: failure } = await supabase.rpc('get_flow_events', {
        p_filters: filterRef.current, p_before: events[events.length - 1].id, p_limit: PAGE_SIZE,
      });
      if (failure) throw failure;
      if (version !== generation.current) return;
      setEvents(previous => [...previous, ...(data || []).filter((e: FlowEvent) => !previous.some(p => p.id === e.id))]);
      setHasMore((data || []).length === PAGE_SIZE);
    } catch {
      if (version === generation.current) setOlderError('Older activity could not load. Please retry.');
    } finally {
      if (loadingMoreVersion.current === version) loadingMoreVersion.current = null;
      if (version === generation.current) setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!userId || !organizationId) return;
    let disposed = false;
    let checkRunning = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (disposed || checkRunning || document.hidden) return;
      const version = generation.current;
      const readsAtStart = readRevision.current;
      checkRunning = true;
      try {
        const current = eventsRef.current;
        const { data, error: failure } = await supabase.rpc('get_flow_events', { p_filters: filterRef.current, p_limit: PAGE_SIZE });
        if (failure) throw failure;
        if (disposed || version !== generation.current) return;
        const newest = (data || []) as FlowEvent[];
        // Do not reorder a list someone is reading. Polling also catches missed realtime messages.
        if (readsAtStart !== readRevision.current) return;
        if (!current.length && newest.length) {
          setEvents(newest); setHasMore(newest.length === PAGE_SIZE); setPending(0);
          return;
        }
        const topId = current[0]?.id || 0;
        const known = new Set(current.map(e => e.id));
        setPending(newest.filter(e => !known.has(e.id) && (e.id > topId || filterRef.current.new_only || filterRef.current.viewed_only)).length);
        if (current.length) {
          const { data: views, error: viewError } = await supabase.from('flow_event_views').select('event_id').eq('user_id', userId).in('event_id', current.map(e => e.id));
          if (viewError) throw viewError;
          if (disposed || version !== generation.current || readsAtStart !== readRevision.current) return;
          const viewed = new Set((views || []).map(v => v.event_id));
          setEvents(previous => previous.map(e => ({ ...e, viewed: viewed.has(e.id) })));
          if (filterRef.current.new_only && current.every(e => viewed.has(e.id))) {
            // Retain the expanded row only while the current page is still being read.
            // Once new unread activity arrives, use its actual page boundary.
            if (newest.length) setEvents(newest);
            setHasMore(newest.length === PAGE_SIZE); setPending(0);
          }
        }
      } catch { /* Keep the last usable list; the refresh action surfaces query failures. */ }
      finally { checkRunning = false; }
    };
    const queueCheck = () => { clearTimeout(timer); timer = setTimeout(() => void check(), 300); };
    const channel = supabase.channel(`flow:${channelId.current}:${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'flow_events', filter: `organization_id=eq.${organizationId}` }, queueCheck)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'flow_event_views', filter: `user_id=eq.${userId}` }, queueCheck)
      .subscribe(status => { if (!disposed) { setConnected(status === 'SUBSCRIBED'); if (status === 'SUBSCRIBED') queueCheck(); } });
    const interval = setInterval(() => void check(), 30000);
    document.addEventListener('visibilitychange', queueCheck);
    window.addEventListener('flow-views-changed', queueCheck);
    window.addEventListener('focus', queueCheck);
    return () => {
      disposed = true; clearInterval(interval); clearTimeout(timer);
      document.removeEventListener('visibilitychange', queueCheck); window.removeEventListener('flow-views-changed', queueCheck);
      window.removeEventListener('focus', queueCheck);
      void supabase.removeChannel(channel);
    };
  }, [userId, organizationId, filterKey]);

  const markAllViewed = async (scope: Pick<FlowFilters, 'contact_id' | 'project_id' | 'work_order_id'> = {}) => {
    if (!userId) return false;
    try {
      let before: number | undefined;
      let total = 0;
      for (;;) {
        const { data, error: fetchError } = await supabase.rpc('get_flow_events', {
          p_filters: { ...scope, new_only: true }, p_limit: PAGE_SIZE,
          ...(before === undefined ? {} : { p_before: before }),
        });
        if (fetchError) throw fetchError;
        const page = (data || []) as FlowEvent[];
        if (!page.length) break;
        const { error: writeError } = await supabase.from('flow_event_views').upsert(
          page.map(event => ({ event_id: event.id, user_id: userId })),
          { onConflict: 'user_id,event_id', ignoreDuplicates: true },
        );
        if (writeError) throw writeError;
        total += page.length;
        if (page.length < PAGE_SIZE) break;
        const lastId = page[page.length - 1].id;
        if (before !== undefined && lastId >= before) throw new Error('Activity pagination did not advance');
        before = lastId;
      }
      if (total) { readRevision.current++; window.dispatchEvent(new Event('flow-views-changed')); }
      await refresh();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not mark all activity viewed. Please retry.');
      return false;
    }
  };

  const markViewed = async (ids: number[], viewed = true) => {
    if (!userId || !ids.length) return;
    const version = generation.current;
    readRevision.current++;
    try {
      const result = viewed
        ? await supabase.from('flow_event_views').upsert(ids.map(id => ({ event_id: id, user_id: userId })), { onConflict: 'user_id,event_id', ignoreDuplicates: true })
        : await supabase.from('flow_event_views').delete().eq('user_id', userId).in('event_id', ids);
      if (result.error) throw result.error;
      if (version === generation.current) setEvents(previous => previous.map(e => ids.includes(e.id) ? { ...e, viewed } : e));
      window.dispatchEvent(new Event('flow-views-changed'));
    } catch { setError('Viewed status could not be saved. Please try again.'); }
  };
  return { events, loading, loadingMore, hasMore, error, olderError, pending, connected, refresh, loadMore, markViewed, markAllViewed };
}
