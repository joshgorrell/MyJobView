import { revealAskMJVTarget, type AskMJVReference } from '../AIAssistant/AskMJV';
import { PurchasingCounts, PurchasingHistory, type PurchasingProgress } from './SalesOrderPurchasingProgress';
import { notify } from '../../lib/feedback';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { Package, Loader2, Hash, Tag, ChevronDown, ChevronRight, LayoutList, Clock, Wrench, Building2, LayoutGrid, List, Columns2 as Columns, Check, Printer, AlertCircle, ShoppingCart, Layers, X } from 'lucide-react';
import type { SalesOrderFull } from './SalesOrderDetail';
import { SalesOrderProductDetailModal } from './SalesOrderProductDetailModal';
import {
  LineItemGrid,
  type GridLineItem,
  type GridColumnKey,
  DEFAULT_COLUMNS,
} from '../Shared/LineItemGrid';

interface SalesOrderProductsTabProps {
  askTarget?: AskMJVReference | null;
  order: SalesOrderFull;
}

type ProductLineItem = GridLineItem & { poReplacement?: boolean };

interface POReplacement {
  line_id: string;
  product_id: string;
  product_name: string;
  model_number: string | null;
  unit_cost: number;
}

interface Room {
  id: string;
  name: string;
  sort_order: number;
}

type GroupBy = 'room' | 'manufacturer' | 'vendor';
type ViewMode = 'grid' | 'clean';

function fmt(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}


function isVisibleItem(item: GridLineItem): boolean {
  const t = item.item_type?.toLowerCase();
  if (!t) return !!item.product_id;
  return t === 'material' || t === 'product' || t === 'both' || t === 'labor';
}

const GROUP_OPTIONS: { id: GroupBy; label: string }[] = [
  { id: 'room', label: 'By Room' },
  { id: 'manufacturer', label: 'By Manufacturer' },
  { id: 'vendor', label: 'By Vendor' },
];

const COLUMN_OPTIONS: { key: GridColumnKey; label: string }[] = [
  { key: 'manufacturer', label: 'Manufacturer' },
  { key: 'sku', label: 'SKU' },
  { key: 'description', label: 'Description' },
  { key: 'roomOrGroup', label: 'Room / Area' },
  { key: 'cost', label: 'Cost' },
  { key: 'price', label: 'Price' },
  { key: 'laborPhase', label: 'Labor Phase' },
  { key: 'laborHrs', label: 'Labor Hrs' },
  { key: 'laborRate', label: 'Labor Rate' },
  { key: 'laborTotal', label: 'Labor Total' },
  { key: 'lineTotal', label: 'Line Total' },
];

const STORAGE_KEY = 'so_products_columns_v2';

function loadColumnPrefs(): Set<GridColumnKey> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as GridColumnKey[];
      if (Array.isArray(arr) && arr.length > 0) return new Set(arr);
    }
  } catch {}
  return new Set(DEFAULT_COLUMNS);
}

function saveColumnPrefs(cols: Set<GridColumnKey>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(cols)));
  } catch {}
}

function summarizeDuplicates(items: ProductLineItem[]): ProductLineItem[] {
  const byProduct = new Map<string, ProductLineItem[]>();
  items.forEach(item => {
    const arr = byProduct.get(item.product_id) || [];
    arr.push(item);
    byProduct.set(item.product_id, arr);
  });
  const merged: ProductLineItem[] = [];
  byProduct.forEach(group => {
    if (group.length === 1) {
      merged.push(group[0]);
    } else {
      const first = group[0];
      const totalQty = group.reduce((s, i) => s + (i.quantity || 0), 0);
      const totalLine = group.reduce((s, i) => s + (i.line_total || 0), 0);
      const totalLaborHrs = group.reduce((s, i) => s + (i.labor_hours || 0), 0);
      const totalLaborTotal = group.reduce((s, i) => s + (i.labor_total || 0), 0);
      merged.push({
        ...first,
        id: `merged-${first.product_id}`,
        product_id: first.product_id,
        quantity: totalQty,
        line_total: totalLine,
        labor_hours: totalLaborHrs || null,
        labor_total: totalLaborTotal || null,
        _roomName: undefined,
      });
    }
  });
  return merged;
}

export function SalesOrderProductsTab({ order, askTarget }: SalesOrderProductsTabProps) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [items, setItems] = useState<ProductLineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [groupBy, setGroupBy] = useState<GroupBy>('vendor');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selectedItem, setSelectedItem] = useState<ProductLineItem | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [visibleColumns, setVisibleColumns] = useState<Set<GridColumnKey>>(loadColumnPrefs);
  const [showColumnsMenu, setShowColumnsMenu] = useState(false);
  const [showGroupMenu, setShowGroupMenu] = useState(false);
  const [stockMap, setStockMap] = useState<Record<string, number>>({});
  const [purchasingProgress, setPurchasingProgress] = useState<Map<string, PurchasingProgress>>(new Map());
  const [purchasingHistory, setPurchasingHistory] = useState<{ progress: PurchasingProgress; product: string } | null>(null);

  function openPurchasingHistory(item: GridLineItem, progress: PurchasingProgress) {
    setPurchasingHistory({ progress, product: item.description });
  }

  function renderPurchasingProgress(item: GridLineItem) {
    const progress = purchasingProgress.get(item.id);
    return progress ? <PurchasingCounts progress={progress} sold={item.quantity}
      onHistory={() => openPurchasingHistory(item, progress)} /> : null;
  }

  function renderPurchaseColumn(item: GridLineItem, status: 'requested' | 'ordered') {
    const progress = purchasingProgress.get(item.id);
    if (!progress) return null;
    const quantity = progress[status];
    return (
      <div className="whitespace-nowrap">
        {quantity > 0 && (
          <button type="button" className="text-cyan-300 underline"
            aria-label={`${quantity} ${status} for ${item.description}, view history`}
            onClick={(event) => { event.stopPropagation(); openPurchasingHistory(item, progress); }}>
            {quantity}
          </button>
        )}
        {status === 'ordered' && progress.draft > 0 && (
          <button type="button" className="block ml-auto text-cyan-300 underline"
            onClick={(event) => { event.stopPropagation(); openPurchasingHistory(item, progress); }}>
            Draft PO {progress.draft}
          </button>
        )}
        {status === 'ordered' && progress.awaiting_staging > 0 && (
          <span className="block text-gray-400">Awaiting Staging {progress.awaiting_staging}</span>
        )}
        {status === 'requested' && progress.needs_sourcing > 0 && (
          <span className="block text-amber-300">Needs Sourcing {progress.needs_sourcing}</span>
        )}
      </div>
    );
  }

  const [requestingItem, setRequestingItem] = useState<ProductLineItem | null>(null);
  const [requestSaving, setRequestSaving] = useState(false);
  const [summarize, setSummarize] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkRequestSaving, setBulkRequestSaving] = useState(false);
  const columnsMenuRef = useRef<HTMLDivElement>(null);
  const groupMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (order.proposal_id) loadData();
  }, [order.proposal_id]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (columnsMenuRef.current && !columnsMenuRef.current.contains(e.target as Node)) {
        setShowColumnsMenu(false);
      }
      if (groupMenuRef.current && !groupMenuRef.current.contains(e.target as Node)) {
        setShowGroupMenu(false);
      }
    }
    if (showColumnsMenu || showGroupMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showColumnsMenu, showGroupMenu]);

  async function loadData() {
    try {
      const [roomsRes, itemsRes, replacementsRes, splitsRes, progressRes] = await Promise.all([
        supabase
          .from('proposal_rooms')
          .select('id, name, sort_order')
          .eq('proposal_id', order.proposal_id)
          .order('sort_order'),
        supabase
          .from('proposal_line_items')
          .select(`
            id, description, quantity, unit, unit_price, line_total, cost,
            item_type, is_hidden, parent_item_id, sort_order, room_id, product_id,
            labor_hours, labor_rate, labor_total, labor_phase_id,
            products(name, sku, vendor, cost, manufacturers(name), vendors:default_vendor_id(vendor_name)),
            labor_phases(name),
            proposal_classes(name, color)
          `)
          .eq('proposal_id', order.proposal_id)
          .order('sort_order'),
        supabase.rpc('get_sales_order_po_replacements', { p_sales_order_id: order.id }),
        supabase.rpc('get_sales_order_po_split_equipment', { p_sales_order_id: order.id }),
        supabase.rpc('get_sales_order_purchasing_progress', { p_sales_order_id: order.id }),
      ]);

      if (roomsRes.error) throw roomsRes.error;
      if (itemsRes.error) throw itemsRes.error;

      const roomMap: Record<string, string> = {};
      (roomsRes.data || []).forEach((r: any) => { roomMap[r.id] = r.name; });

      if (replacementsRes.error) throw replacementsRes.error;
      const replacementRows: POReplacement[] = replacementsRes.data ?? [];
      const replacements = new Map(replacementRows.map((replacement) => [replacement.line_id, replacement]));
      if (splitsRes.error) throw splitsRes.error;
      const splitRows: Array<{ line_id: string; equipment: string; unit_cost: number }> = splitsRes.data ?? [];
      const splits = new Map(splitRows.map((split) => [split.line_id, split]));
      const allItems: ProductLineItem[] = (itemsRes.data || []).map((item: any) => {
        const prod = Array.isArray(item.products) ? item.products[0] ?? null : item.products;
        if (prod) {
          prod.vendors = Array.isArray(prod.vendors) ? prod.vendors[0] ?? null : prod.vendors;
        }
        const replacement = replacements.get(item.id);
        const split = splits.get(item.id);
        return {
          ...item,
          description: split?.equipment ?? replacement?.product_name ?? item.description,
          product_id: replacement?.product_id ?? item.product_id,
          cost: split?.unit_cost ?? replacement?.unit_cost ?? item.cost,
          poReplacement: Boolean(replacement || split),
          products: split
            ? { ...prod, name: split.equipment, sku: split.equipment, cost: split.unit_cost }
            : replacement
            ? { name: replacement.product_name, sku: replacement.model_number, vendor: null, cost: replacement.unit_cost }
            : prod,
          labor_phases: Array.isArray(item.labor_phases) ? item.labor_phases[0] ?? null : item.labor_phases,
          proposal_classes: Array.isArray(item.proposal_classes) ? item.proposal_classes[0] ?? null : item.proposal_classes,
          _roomName: item.room_id ? (roomMap[item.room_id] ?? null) : null,
        };
      });

      setRooms(roomsRes.data || []);
      setItems(allItems);
      if (progressRes.error) console.error('Error loading purchasing progress:', progressRes.error);
      const progressRows: PurchasingProgress[] = progressRes.data ?? [];
      setPurchasingProgress(new Map(progressRows.map((row) => [row.line_id, row])));

      const productIds = allItems.map(i => i.product_id).filter(Boolean) as string[];
      if (productIds.length > 0) {
        const { data: invData } = await supabase
          .from('product_inventory')
          .select('product_id, quantity_on_hand')
          .in('product_id', productIds);
        const stock: Record<string, number> = {};
        (invData || []).forEach((row: any) => {
          stock[row.product_id] = (stock[row.product_id] || 0) + (row.quantity_on_hand || 0);
        });
        setStockMap(stock);
      }
    } catch (error) {
      console.error('Error loading products:', error);
    } finally {
      setLoading(false);
    }
  }

  function toggleSection(key: string) {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleColumn(key: GridColumnKey) {
    const next = new Set(visibleColumns);
    if (next.has(key)) {
      if (next.size > 1) next.delete(key);
    } else {
      next.add(key);
    }
    setVisibleColumns(next);
    saveColumnPrefs(next);
  }

  function toggleSelectItem(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectSection(_sectionKey: string, sectionItemIds: string[]) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      const allSelected = sectionItemIds.length > 0 && sectionItemIds.every(id => next.has(id));
      if (allSelected) {
        sectionItemIds.forEach(id => next.delete(id));
      } else {
        sectionItemIds.forEach(id => next.add(id));
      }
      return next;
    });
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  async function submitPartRequest(item: ProductLineItem) {
    if (!item.product_id || !item.quantity || item.poReplacement) return;
    setRequestSaving(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const userId = userData.user?.id;
      if (!userId) { notify('You must be signed in to request parts', { theme: 'violet', tone: 'warning' }); return; }

      const { data: req, error: reqError } = await supabase
        .from('product_requests')
        .insert({
          requested_by: userId,
          request_type: 'job',
          sales_order_id: order.id,
          priority: 'normal',
          status: 'pending',
          notes: `Auto-generated from Sales Order ${order.order_number} - ${item.description}`,
        })
        .select()
        .single();
      if (reqError) throw reqError;

      const { error: itemError } = await supabase
        .from('product_request_items')
        .insert({
          request_id: req.id,
          product_id: item.product_id,
          product_name: item.description || item.products?.name || '',
          model_number: item.products?.sku || null,
          vendor: item.products?.vendors?.vendor_name || item.products?.vendor || null,
          quantity_requested: item.quantity,
          proposal_line_item_id: item.id,
          estimated_cost: item.cost ? item.cost * item.quantity : null,
        });
      if (itemError) throw itemError;

      notify('Parts request created successfully! Purchasing has been notified.', { theme: 'violet', tone: 'success' });
      setRequestingItem(null);
      void loadData();
    } catch (err: any) {
      notify(`Error creating parts request: ${err.message}`, { theme: 'violet', tone: 'error' });
    } finally {
      setRequestSaving(false);
    }
  }

  async function submitBulkPartRequest(selected: ProductLineItem[]) {
    const requestable = selected.filter(i => i.product_id && i.quantity && !i.poReplacement && isVisibleItem(i) && !i.is_hidden);
    if (requestable.length === 0) {
      notify('No requestable products selected.', { theme: 'violet', tone: 'warning' });
      return;
    }

    setBulkRequestSaving(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const userId = userData.user?.id;
      if (!userId) { notify('You must be signed in to request parts', { theme: 'violet', tone: 'warning' }); return; }

      // Group by vendor so each vendor gets its own clean request.
      const byVendor = new Map<string, ProductLineItem[]>();
      requestable.forEach(item => {
        const vendor = item.products?.vendors?.vendor_name || item.products?.vendor || 'No Vendor';
        const arr = byVendor.get(vendor) || [];
        arr.push(item);
        byVendor.set(vendor, arr);
      });

      let createdCount = 0;
      for (const [vendor, vendorItems] of byVendor) {
        // Keep source lines distinct. Combining equal SKUs here destroys the
        // allocation identity needed when a consolidated PO serves many jobs.
        const { data: req, error: reqError } = await supabase
          .from('product_requests')
          .insert({
            requested_by: userId,
            request_type: 'job',
            sales_order_id: order.id,
            priority: 'normal',
            status: 'pending',
            notes: `Auto-generated from Sales Order ${order.order_number} - ${vendor} (${vendorItems.length} product${vendorItems.length !== 1 ? 's' : ''})`,
          })
          .select()
          .single();
        if (reqError) throw reqError;

        const itemsToInsert = vendorItems.map(item => ({
          request_id: req.id,
          product_id: item.product_id,
          product_name: item.description || item.products?.name || '',
          model_number: item.products?.sku || null,
          vendor: vendor,
          quantity_requested: item.quantity,
          proposal_line_item_id: item.id,
          estimated_cost: item.cost ? item.cost * item.quantity : null,
        }));

        const { error: itemError } = await supabase
          .from('product_request_items')
          .insert(itemsToInsert);
        if (itemError) throw itemError;
        createdCount++;
      }

      notify(`Created ${createdCount} parts request${createdCount !== 1 ? 's' : ''} (${byVendor.size} vendor${byVendor.size !== 1 ? 's' : ''}). Purchasing has been notified.`, { theme: 'violet', tone: 'success' });
      void loadData();
      clearSelection();
    } catch (err: any) {
      notify(`Error creating parts requests: ${err.message}`, { theme: 'violet', tone: 'error' });
    } finally {
      setBulkRequestSaving(false);
    }
  }

  useEffect(() => {
    if (!askTarget || loading) return;
    setSummarize(false);
    setCollapsed(new Set());
    const frame = window.requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-sales-line="${askTarget.id}"]`);
      if (row) revealAskMJVTarget(row);
      else {
        const item = items.find(candidate => candidate.id === askTarget.id);
        if (item) setSelectedItem(item);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [askTarget, loading, items]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="w-6 h-6 text-blue-400 animate-spin" />
      </div>
    );
  }

  const visibleItems = items.filter(i => isVisibleItem(i) && !i.is_hidden);
  const displayItems = summarize ? summarizeDuplicates(visibleItems) : visibleItems;

  if (visibleItems.length === 0 && !selectedItem) {
    return (
      <div className="text-center py-16">
        <Package className="w-10 h-10 text-gray-600 mx-auto mb-3" />
        <p className="text-gray-400 mb-1">No items found.</p>
        <p className="text-sm text-gray-600">This proposal has no visible line items.</p>
      </div>
    );
  }

  const grandTotal = displayItems.reduce((sum, i) => sum + (i.line_total || 0), 0);
  const totalQty = displayItems.reduce((sum, i) => sum + (i.quantity || 0), 0);
  const totalLaborHours = displayItems.reduce((sum, i) => sum + (i.labor_hours || 0), 0);
  const totalLaborTotal = displayItems.reduce((sum, i) => sum + (i.labor_total || 0), 0);

  const sections = buildSections(displayItems, groupBy, rooms);
  const roomOrGroupLabel = 'Room / Area';

  const selectedItems = displayItems.filter(i => selectedIds.has(i.id));
  const hasSelection = selectedItems.length > 0;

  return (
    <div className="space-y-4 pb-20">
      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-surface rounded-lg border border-subtle p-3">
          <div className="flex items-center gap-2 mb-2">
            <Package className="w-4 h-4 text-blue-400" />
            <span className="text-xs text-gray-400">Line Items</span>
          </div>
          <div className="text-lg font-bold text-white">{displayItems.length}</div>
          <div className="text-[10px] text-gray-600 mt-0.5">{summarize ? 'summarized' : 'total items'}</div>
        </div>
        <div className="bg-surface rounded-lg border border-subtle p-3">
          <div className="flex items-center gap-2 mb-2">
            <Hash className="w-4 h-4 text-teal-400" />
            <span className="text-xs text-gray-400">Quantity</span>
          </div>
          <div className="text-lg font-bold text-white">{fmt(totalQty)}</div>
          <div className="text-[10px] text-gray-600 mt-0.5">units total</div>
        </div>
        <div className="bg-surface rounded-lg border border-subtle p-3">
          <div className="flex items-center gap-2 mb-2">
            <Clock className="w-4 h-4 text-amber-400" />
            <span className="text-xs text-gray-400">Labor Hours</span>
          </div>
          <div className="text-lg font-bold text-white">{fmt(totalLaborHours)}</div>
          <div className="text-[10px] text-gray-600 mt-0.5">${fmt(totalLaborTotal)} labor</div>
        </div>
        <div className="bg-surface rounded-lg border border-subtle p-3">
          <div className="flex items-center gap-2 mb-2">
            <Tag className="w-4 h-4 text-green-400" />
            <span className="text-xs text-gray-400">Line Total</span>
          </div>
          <div className="text-lg font-bold text-green-400">${fmt(grandTotal)}</div>
          <div className="text-[10px] text-gray-600 mt-0.5">before tax &amp; modifiers</div>
        </div>
      </div>

      {/* Toolbar row */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {/* View toggle */}
        <div className="flex items-center gap-0.5 bg-gray-800 border border-gray-700 rounded-lg p-1">
          <button
            onClick={() => setViewMode('clean')}
            title="Clean view"
            className={`flex items-center justify-center w-7 h-7 rounded transition-colors ${
              viewMode === 'clean'
                ? 'bg-blue-600 text-white'
                : 'text-gray-500 hover:text-white hover:bg-gray-700/50'
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setViewMode('grid')}
            title="Grid view"
            className={`flex items-center justify-center w-7 h-7 rounded transition-colors ${
              viewMode === 'grid'
                ? 'bg-blue-600 text-white'
                : 'text-gray-500 hover:text-white hover:bg-gray-700/50'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Separator */}
        <div className="w-px h-5 bg-gray-700 mx-0.5" />

        {/* Group by dropdown */}
        <div className="relative" ref={groupMenuRef}>
          <button
            onClick={() => setShowGroupMenu(v => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
              showGroupMenu
                ? 'bg-gray-700 border-gray-600 text-white'
                : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white hover:bg-gray-700/50'
            }`}
          >
            <LayoutList className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{GROUP_OPTIONS.find(o => o.id === groupBy)?.label ?? 'Group'}</span>
            <ChevronDown className="w-3 h-3 opacity-60" />
          </button>
          {showGroupMenu && (
            <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1 z-50 bg-gray-800 border border-gray-700 rounded-lg shadow-xl min-w-[160px] max-w-[calc(100vw-1rem)] py-1">
              <div className="px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Group by</div>
              {GROUP_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  onClick={() => { setGroupBy(opt.id); setCollapsed(new Set()); setShowGroupMenu(false); }}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-gray-700 transition-colors text-left"
                >
                  <span className={groupBy === opt.id ? 'text-white font-medium' : 'text-gray-400'}>{opt.label}</span>
                  {groupBy === opt.id && <Check className="w-3.5 h-3.5 text-blue-400" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Separator */}
        <div className="w-px h-5 bg-gray-700 mx-0.5" />

        {/* Expand / Collapse all */}
        <button
          onClick={() => {
            const allKeys = sections.map(s => s.key);
            const allCollapsed = allKeys.every(k => collapsed.has(k));
            if (allCollapsed) {
              setCollapsed(new Set());
            } else {
              setCollapsed(new Set(allKeys));
            }
          }}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-gray-700 bg-gray-800 text-gray-400 hover:text-white hover:bg-gray-700/50 transition-colors whitespace-nowrap"
        >
          {sections.every(s => collapsed.has(s.key))
            ? <><ChevronDown className="w-3.5 h-3.5" /><span className="hidden sm:inline"> Expand All</span></>
            : <><ChevronRight className="w-3.5 h-3.5" /><span className="hidden sm:inline"> Collapse All</span></>
          }
        </button>

        {/* Separator */}
        <div className="w-px h-5 bg-gray-700 mx-0.5" />

        {/* Summarize Duplicates toggle */}
        <button
          onClick={() => {
            setSummarize(v => !v);
            clearSelection();
          }}
          title="Merge identical products into single rows"
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
            summarize
              ? 'bg-blue-600 border-blue-500 text-white'
              : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white hover:bg-gray-700/50'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Summarize</span>
        </button>

        {/* Columns (grid mode only) */}
        {viewMode === 'grid' && (
          <>
            <div className="w-px h-5 bg-gray-700 mx-0.5" />
            <div className="relative" ref={columnsMenuRef}>
              <button
                onClick={() => setShowColumnsMenu(v => !v)}
                title="Toggle columns"
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                  showColumnsMenu
                    ? 'bg-gray-700 border-gray-600 text-white'
                    : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white hover:bg-gray-700/50'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Columns</span>
              </button>
              {showColumnsMenu && (
                <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1 z-50 bg-gray-800 border border-gray-700 rounded-lg shadow-xl min-w-[180px] max-w-[calc(100vw-1rem)] py-1">
                  {COLUMN_OPTIONS.map(({ key, label }) => (
                    <button
                      key={key}
                      onClick={() => toggleColumn(key)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-gray-700 transition-colors text-left"
                    >
                      <span className={`w-4 h-4 flex items-center justify-center rounded border flex-shrink-0 ${
                        visibleColumns.has(key)
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'border-gray-600 text-transparent'
                      }`}>
                        {visibleColumns.has(key) && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span className={visibleColumns.has(key) ? 'text-white' : 'text-gray-400'}>{label}</span>
                    </button>
                  ))}
                  <div className="border-t border-gray-700 mt-1 pt-1 px-3 pb-1 flex gap-2">
                    <button
                      onClick={() => {
                        const all = new Set<GridColumnKey>(COLUMN_OPTIONS.map(c => c.key));
                        setVisibleColumns(all);
                        saveColumnPrefs(all);
                      }}
                      className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
                    >
                      Show all
                    </button>
                    <span className="text-gray-700">·</span>
                    <button
                      onClick={() => {
                        const minimal = new Set<GridColumnKey>(['description', 'qty', 'price', 'lineTotal']);
                        setVisibleColumns(minimal);
                        saveColumnPrefs(minimal);
                      }}
                      className="text-xs text-gray-500 hover:text-gray-300 transition-colors"
                    >
                      Minimal
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* Spacer */}
        <div className="flex-1" />

        {/* Print */}
        <button
          onClick={() => window.print()}
          title="Print report"
          className="flex items-center justify-center w-8 h-8 rounded-lg border border-gray-700 bg-gray-800 text-gray-400 hover:text-white hover:bg-gray-700/50 transition-colors"
        >
          <Printer className="w-3.5 h-3.5" />
        </button>
      </div>

      {viewMode === 'grid' ? (
        <LineItemGrid
          sections={sections}
          renderProgress={renderPurchasingProgress}
          quantityLabel="Sold"
          progressColumns={[
            { label: 'Requested', render: (item) => renderPurchaseColumn(item, 'requested') },
            { label: 'Ordered', render: (item) => renderPurchaseColumn(item, 'ordered') },
          ]}
          visibleColumns={new Set<GridColumnKey>([
            ...[...visibleColumns].filter((column) => groupBy !== 'room' || column !== 'roomOrGroup'),
            'qty',
          ])}
          roomOrGroupLabel={roomOrGroupLabel}
          onRowClick={setSelectedItem}
          onSkuClick={setSelectedItem}
          collapsedSections={collapsed}
          onToggleSection={toggleSection}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelectItem}
          onToggleSelectSection={(sectionKey: string) => {
            const section = sections.find(s => s.key === sectionKey);
            if (section) toggleSelectSection(sectionKey, section.items.map(i => i.id));
          }}
        />
      ) : (
        <CleanView
          renderProgress={renderPurchasingProgress}
          sections={sections}
          collapsedSections={collapsed}
          onToggleSection={toggleSection}
          onClickItem={setSelectedItem}
          onSkuClick={setSelectedItem}
          groupBy={groupBy}
          stockMap={stockMap}
          requestingItem={requestingItem}
          setRequestingItem={setRequestingItem}
          submitPartRequest={submitPartRequest}
          requestSaving={requestSaving}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelectItem}
          onToggleSelectSection={toggleSelectSection}
        />
      )}

      {purchasingHistory && <PurchasingHistory {...purchasingHistory} onClose={() => setPurchasingHistory(null)} />}
      {/* Bulk request action bar */}
      {hasSelection && (
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-gray-900/95 backdrop-blur border-t border-blue-500/30 px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 text-sm text-white">
              <ShoppingCart className="w-4 h-4 text-blue-400 flex-shrink-0" />
              <span className="font-medium">{selectedItems.length}</span>
              <span className="text-gray-400">item{selectedItems.length !== 1 ? 's' : ''} selected</span>
            </div>
            {(() => {
              const vendors = new Set(selectedItems.map(i => i.products?.vendors?.vendor_name || i.products?.vendor || 'No Vendor'));
              if (vendors.size > 1) {
                return <span className="text-xs text-amber-400 hidden sm:inline">({vendors.size} vendors — will create {vendors.size} separate requests)</span>;
              }
              return null;
            })()}
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={clearSelection}
              className="flex items-center gap-1 px-3 py-1.5 text-sm text-gray-400 hover:text-white transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Clear</span>
            </button>
            <button
              onClick={() => submitBulkPartRequest(selectedItems)}
              disabled={bulkRequestSaving}
              className="flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              {bulkRequestSaving ? (
                <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Creating...</>
              ) : (
                <><ShoppingCart className="w-3.5 h-3.5" /> Request Selected</>
              )}
            </button>
          </div>
        </div>
      )}

      {selectedItem && (
        <SalesOrderProductDetailModal
          lineItem={selectedItem}
          onClose={() => setSelectedItem(null)}
          onSaved={() => {
            setSelectedItem(null);
            loadData();
          }}
          orderId={order.id}
          proposalId={order.proposal_id}
          projectId={order.project?.id ?? null}
        />
      )}

      {/* Single-item request modal (clean view) */}
      {requestingItem && !hasSelection && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-2">Request Parts</h3>
            <p className="text-sm text-gray-600 mb-4">
              This will create a parts request for purchasing to order. The item will be linked to this sales order.
            </p>
            <div className="space-y-2 mb-4">
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Product:</span>
                <span className="font-medium text-gray-900">{requestingItem.description || requestingItem.products?.name}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Quantity needed:</span>
                <span className="font-medium text-gray-900">{requestingItem.quantity}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">On hand:</span>
                <span className="font-medium text-gray-900">{stockMap[requestingItem.product_id!] || 0}</span>
              </div>
            </div>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setRequestingItem(null)}
                className="px-4 py-2 text-sm text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => submitPartRequest(requestingItem)}
                disabled={requestSaving}
                className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
              >
                {requestSaving ? 'Creating...' : 'Create Request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface SectionDef {
  key: string;
  label: string;
  items: ProductLineItem[];
}

function buildSections(items: ProductLineItem[], groupBy: GroupBy, rooms: Room[]): SectionDef[] {
  if (groupBy === 'room') {
    const roomOrder = rooms.map(r => r.id);
    const grouped: Record<string, ProductLineItem[]> = {};
    const roomNames: Record<string, string> = {};
    rooms.forEach(r => { roomNames[r.id] = r.name; });

    items.forEach(item => {
      const key = item.room_id ?? '__none__';
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(item);
    });

    const keys = [...roomOrder.filter(id => grouped[id]), ...(grouped['__none__'] ? ['__none__'] : [])];
    return keys.map(key => ({
      key,
      label: key === '__none__' ? 'No Room / Area' : (roomNames[key] ?? 'Unknown Room'),
      items: grouped[key],
    }));
  }

  if (groupBy === 'manufacturer') {
    const grouped: Record<string, ProductLineItem[]> = {};
    items.forEach(item => {
      const key = item.products?.manufacturers?.name ?? '__none__';
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(item);
    });
    return Object.entries(grouped)
      .sort(([a], [b]) => (a === '__none__' ? 1 : b === '__none__' ? -1 : a.localeCompare(b)))
      .map(([key, its]) => ({ key, label: key === '__none__' ? 'No Manufacturer' : key, items: its }));
  }

  if (groupBy === 'vendor') {
    const grouped: Record<string, ProductLineItem[]> = {};
    items.forEach(item => {
      const key = item.products?.vendors?.vendor_name ?? item.products?.vendor ?? '__none__';
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(item);
    });
    return Object.entries(grouped)
      .sort(([a], [b]) => (a === '__none__' ? 1 : b === '__none__' ? -1 : a.localeCompare(b)))
      .map(([key, its]) => ({ key, label: key === '__none__' ? 'No Vendor' : key, items: its }));
  }

  return [];
}

function CleanView({
  sections,
  renderProgress,
  collapsedSections,
  onToggleSection,
  onClickItem,
  onSkuClick,
  groupBy,
  stockMap,
  requestingItem,
  setRequestingItem,
  submitPartRequest,
  requestSaving,
  selectedIds,
  onToggleSelect,
  onToggleSelectSection,
}: {
  sections: SectionDef[];
  renderProgress: (item: GridLineItem) => React.ReactNode;
  collapsedSections: Set<string>;
  onToggleSection: (key: string) => void;
  onClickItem: (item: ProductLineItem) => void;
  onSkuClick: (item: ProductLineItem) => void;
  groupBy: GroupBy;
  stockMap: Record<string, number>;
  requestingItem: ProductLineItem | null;
  setRequestingItem: (item: ProductLineItem | null) => void;
  submitPartRequest: (item: ProductLineItem) => Promise<void>;
  requestSaving: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectSection: (sectionKey: string, sectionItemIds: string[]) => void;
}) {
  return (
    <div className="space-y-3">
      {sections.map(section => {
        const sectionTotal = section.items.reduce((s, i) => s + (i.line_total || 0), 0);
        const isCollapsed = collapsedSections.has(section.key);
        const sectionIds = section.items.map(i => i.id);
        const sectionAll = sectionIds.length > 0 && sectionIds.every(id => selectedIds.has(id));
        const sectionSome = !sectionAll && sectionIds.some(id => selectedIds.has(id));

        return (
          <div key={section.key} className="rounded-lg border border-gray-700 overflow-hidden">
            <button
              onClick={() => onToggleSection(section.key)}
              className="w-full flex items-center justify-between px-4 py-3 bg-gray-800/50 hover:bg-gray-800/70 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                {isCollapsed
                  ? <ChevronRight className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                  : <ChevronDown className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                }
                <input
                  type="checkbox"
                  checked={sectionAll}
                  ref={el => { if (el) el.indeterminate = sectionSome; }}
                  onChange={(e) => { e.stopPropagation(); onToggleSelectSection(section.key, sectionIds); }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-3.5 h-3.5 rounded border-gray-600 bg-gray-700 text-blue-500 cursor-pointer accent-blue-500 flex-shrink-0"
                />
                {(groupBy === 'manufacturer' || groupBy === 'vendor') && (
                  <Building2 className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" />
                )}
                <span className="text-sm font-semibold text-blue-400 truncate">{section.label}</span>
                <span className="text-xs text-gray-500 flex-shrink-0">
                  {section.items.length} item{section.items.length !== 1 ? 's' : ''}
                </span>
              </div>
              <span className="text-sm font-semibold text-gray-300 flex-shrink-0 ml-3">${fmt(sectionTotal)}</span>
            </button>

            {!isCollapsed && (
              <div className="divide-y divide-gray-700/40">
                {section.items.map(item => (
                  <CleanItemRow
                    key={item.id}
                    item={item}
                    progress={renderProgress(item)}
                    onClickItem={onClickItem}
                    onSkuClick={onSkuClick}
                    stockMap={stockMap}
                    requestingItem={requestingItem}
                    setRequestingItem={setRequestingItem}
                    submitPartRequest={submitPartRequest}
                    requestSaving={requestSaving}
                    selected={selectedIds.has(item.id)}
                    onToggleSelect={() => onToggleSelect(item.id)}
                  />
                ))}
                <div className="px-4 py-3 bg-gray-800/30 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-400">Section Subtotal</span>
                  <span className="text-sm font-bold text-white">${fmt(sectionTotal)}</span>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CleanItemRow({
  item,
  progress,
  onClickItem,
  onSkuClick,
  stockMap,
  requestingItem: _requestingItem,
  setRequestingItem,
  submitPartRequest: _submitPartRequest,
  requestSaving: _requestSaving,
  selected,
  onToggleSelect,
}: {
  item: ProductLineItem;
  progress?: React.ReactNode;
  onClickItem: (item: ProductLineItem) => void;
  onSkuClick: (item: ProductLineItem) => void;
  stockMap: Record<string, number>;
  requestingItem: ProductLineItem | null;
  setRequestingItem: (item: ProductLineItem | null) => void;
  submitPartRequest: (item: ProductLineItem) => Promise<void>;
  requestSaving: boolean;
  selected: boolean;
  onToggleSelect: () => void;
}) {
  const sku = item.products?.sku;
  const classColor = item.proposal_classes?.color;
  const isLaborOnly = item.item_type?.toLowerCase() === 'labor';
  const hasLabor = item.labor_hours != null && item.labor_hours > 0;

  return (
    <div
      data-sales-line={item.id}
      className="px-4 py-3 cursor-pointer hover:bg-gray-800/30 transition-colors"
      onClick={() => onClickItem(item)}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelect}
            onClick={(e) => e.stopPropagation()}
            className="mt-1.5 w-3.5 h-3.5 rounded border-gray-600 bg-gray-700 text-blue-500 cursor-pointer accent-blue-500 flex-shrink-0"
          />
          {classColor && (
            <span className="mt-1.5 w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: classColor }} />
          )}
          <div className="min-w-0">
            {isLaborOnly ? (
              <div className="flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                <span className="text-sm text-gray-200">{item.description}</span>
              </div>
            ) : sku ? (
              <>
                <div
                  className="font-mono text-xs text-cyan-400 hover:text-cyan-300 underline underline-offset-2 decoration-dashed cursor-pointer"
                  onClick={(e) => { e.stopPropagation(); onSkuClick(item); }}
                >
                  {sku}
                </div>
                <div className="text-sm text-gray-200 mt-0.5">{item.description}</div>
              </>
            ) : (
              <div className="text-sm text-gray-200">{item.description}</div>
            )}
            {item.labor_phases?.name && (
              <div className="text-xs text-gray-500 mt-0.5">{item.labor_phases.name}</div>
            )}
            {item._roomName && (
              <div className="text-xs text-gray-600 mt-0.5">{item._roomName}</div>
            )}
          </div>
        </div>
        <div className="text-right flex-shrink-0">
          <div className="text-sm font-semibold text-white">${fmt(item.line_total)}</div>
          {!isLaborOnly && (
            <div className="text-xs text-gray-500 mt-0.5">
              {item.quantity}{item.unit ? ` ${item.unit}` : ''} &times; ${fmt(item.unit_price)}
            </div>
          )}
          {hasLabor && (
            <div className="flex items-center justify-end gap-1 mt-0.5">
              <Clock className="w-3 h-3 text-amber-400" />
              <span className="text-xs text-amber-400">{fmt(item.labor_hours!)} hrs</span>
            </div>
          )}
          {/* Stock indicator and request button */}
          {progress}
          {item.poReplacement && <span className="text-xs text-blue-400">PO substitution</span>}
          {!item.poReplacement && item.product_id && item.quantity && !isLaborOnly && (
            <div className="mt-1.5 flex items-center justify-end gap-2">
              {(() => {
                const onHand = stockMap[item.product_id!] || 0;
                const needsOrder = onHand < item.quantity;
                if (!needsOrder) {
                  return (
                    <span className="inline-flex items-center gap-1 text-xs text-green-400">
                      <Check className="w-3 h-3" />
                      In Stock
                    </span>
                  );
                }
                return (
                  <>
                    <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                      <AlertCircle className="w-3 h-3" />
                      Needs Ordering ({onHand} on hand)
                    </span>
                    <button
                      onClick={(e) => { e.stopPropagation(); setRequestingItem(item); }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors"
                    >
                      <ShoppingCart className="w-3 h-3" />
                      Request
                    </button>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
