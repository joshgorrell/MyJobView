import AdditionalLaborPhases, { additionalLaborPerUnit, snapshotAdditionalLabor, validAdditionalLaborPhases, type AdditionalLaborPhase } from '../Products/AdditionalLaborPhases';
import { notify } from '../../lib/feedback';
import ProductStatusNotice from '../Products/ProductStatusNotice';
import { useState, useEffect, useRef } from 'react';
import { createWorkspacePortal as createPortal } from '../ui/workspacePortal';
import { X, Package, Plus, Check, Loader2, Copy, ArrowLeft, Search, Pencil } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { formatCurrency } from '../../lib/utils';
import { Product, ProposalRoom } from '../../lib/types';
import SinglePageProductForm from '../Products/SinglePageProductForm';
import ProductSelector from './ProductSelector';
import { loadSearchPackages, matchesPackageSearch, type ProductPackage } from './InlineProductSearch';
import { buildPackageProposalRows } from './packageProposalRows';
import ProductDetailPanel, { ProposalClassPicker, type ProductDetailPanelData } from '../Products/ProductDetailPanel';
import { CatalogTaxonomyFilters, catalogTaxonomy, type CatalogTaxonomy } from '../Products/CatalogTaxonomyFilters';
import ConfirmModal from '../ui/ConfirmModal';
import { createProposalClass } from './proposalClasses';

interface AddItemToAreasModalProps {
  proposalId: string;
  rooms: ProposalRoom[];
  activeAreaId?: string;
  defaultAreaIds?: string[];
  initialCatalogItem?: { productId: string; quantity: number };
  onClose: () => void;
  onItemsAdded: () => void;
  onRoomsUpdate?: (rooms: ProposalRoom[]) => void;
}

interface MasterProductFull extends Omit<Product, 'category' | 'subcategory'> {
  manufacturer_model_number?: string | null;
  manufacturer?: { name: string } | null;
  vendor?: { vendor_name: string } | null;
  category?: { name: string } | null;
  subcategory?: { name: string } | null;
  labor_phase?: { name: string; default_price: number | null } | null;
  sales_description?: string | null;
  upc?: string | null;
  inventory_type?: string | null;
  item_color?: string | null;
  item_size?: string | null;
  manufacturer_url?: string | null;
  supplier_url?: string | null;
  product_sheet_url?: string | null;
  install_video_url?: string | null;
  specifications?: string | null;
  msrp?: number | null;
}

interface ProposalClass {
  id: string;
  name: string;
  color: string;
}

interface LaborPhaseOpt {
  id: string;
  name: string;
  default_price: number | null;
}

interface PendingAccessory {
  tempId: string;
  product: Product;
  quantity: number;
  unit_price: number;
  cost: number;
  description: string;
}

function initialRoomSelection(rooms: ProposalRoom[], defaults?: string[], activeAreaId?: string) {
  const candidates = defaults ?? (activeAreaId ? [activeAreaId] : []);
  return new Set(candidates.filter(id => rooms.some(room => room.id === id)));
}

export default function AddItemToAreasModal({
  proposalId,
  rooms: initialRooms,
  activeAreaId,
  defaultAreaIds,
  initialCatalogItem,
  onClose,
  onItemsAdded,
  onRoomsUpdate,
}: AddItemToAreasModalProps) {
  const { profile, companySettings } = useAuth();
  const canEditProducts = profile?.can_edit_products ?? false;

  const [products, setProducts] = useState<(Product & CatalogTaxonomy)[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedSubcategory, setSelectedSubcategory] = useState('');
  const [selectedVendor, setSelectedVendor] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [packages, setPackages] = useState<ProductPackage[]>([]);
  const [selectedPackage, setSelectedPackage] = useState<ProductPackage | null>(null);
  const [packageClass, setPackageClass] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setPackages([]);
    if (companySettings?.id) void loadSearchPackages(companySettings.id).then(rows => { if (active) setPackages(rows); }).catch(error => { if (active) notify('Packages could not be loaded.', { theme: 'violet', tone: 'error' }); console.error(error); });
    return () => { active = false; };
  }, [companySettings?.id]);

  const itemSaveLock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [masterProduct, setMasterProduct] = useState<MasterProductFull | null>(null);
  const [laborPhases, setLaborPhases] = useState<LaborPhaseOpt[]>([]);
  const [classes, setClasses] = useState<ProposalClass[]>([]);
  const [localRooms, setLocalRooms] = useState<ProposalRoom[]>(initialRooms);
  const [selectedRooms, setSelectedRooms] = useState<Set<string>>(
    () => initialRoomSelection(initialRooms, defaultAreaIds, activeAreaId)
  );
  const [newAreaName, setNewAreaName] = useState('');
  const [areaPickerOpen, setAreaPickerOpen] = useState(false);
  const areaQuery = newAreaName.trim().toLowerCase();
  const matchingAreas = localRooms.filter(room => room.name.toLowerCase().includes(areaQuery));
  const exactArea = localRooms.find(room => room.name.trim().toLowerCase() === areaQuery);
  const areaMutationLock = useRef(false);
  const [creatingArea, setCreatingArea] = useState(false);
  const [editingAreaId, setEditingAreaId] = useState<string | null>(null);
  const [editingAreaName, setEditingAreaName] = useState('');
  const [roomLineItems, setRoomLineItems] = useState<Record<string, { product_id: string | null }[]>>({});
  const [showNewProductForm, setShowNewProductForm] = useState(false);
  const [pendingAccessories, setPendingAccessories] = useState<PendingAccessory[]>([]);
  const [showAccessorySelector, setShowAccessorySelector] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{ title: string; message: string; onConfirm: () => void } | null>(null);

  const [form, setForm] = useState({
    description: '',
    quantity: 1,
    unit: 'ea',
    unit_price: 0,
    cost: 0,
    class_id: '',
    labor_hours: 0,
    labor_rate: 0,
    labor_phase_id: '',
    item_type: 'material' as 'material' | 'labor' | 'other',
    task_notes: '',
    show_task_notes: false,
    is_taxable: true,
    is_hidden: false,
    is_customer_supplied: false,
    display_mode: 'itemized' as 'itemized' | 'bundle' | 'collapsed',
  });

  useEffect(() => {
    void loadAll(initialCatalogItem);
  }, []);

  useEffect(() => {
    if (selectedProduct?.id && !String(selectedProduct.id).startsWith('null')) {
      loadMasterProduct(selectedProduct.id);
    } else {
      setMasterProduct(null);
    }
  }, [selectedProduct]);

  async function handleCreateClass(name: string) {
    if (profile?.role !== 'admin') return null;
    try {
      const created = await createProposalClass(name, classes.length);
      if (!created) return null;
      setClasses(prev => [...prev, created]);
      return created;
    } catch (error) {
      console.error('Unable to create class:', error);
      notify('Unable to create class. Please try again.', { theme: 'violet', tone: 'error' });
      return null;
    }
  }

  async function loadAll(prefill?: AddItemToAreasModalProps['initialCatalogItem']) {
    const [prodsRes, phasesRes, classesRes, itemsRes, prefillRes] = await Promise.all([
      supabase.from('products').select('*, catalog_category:product_categories!products_category_id_fkey(name), catalog_subcategory:product_subcategories!products_subcategory_id_fkey(name), default_vendor:vendors!products_default_vendor_id_fkey(vendor_name)').eq('is_active', true).order('sku'),
      supabase.from('labor_phases').select('id, name, default_price').eq('is_active', true).order('sort_order'),
      supabase.from('proposal_classes').select('id, name, color').eq('is_active', true).order('name'),
      supabase.from('proposal_line_items').select('room_id, product_id').eq('proposal_id', proposalId).is('parent_item_id', null),
      prefill && profile?.organization_id ? supabase.from('products').select('*').eq('organization_id', profile.organization_id)
        .eq('id', prefill.productId).eq('is_active', true).maybeSingle() : null,
    ]);
    const loadedProducts = (prodsRes.data || []).map(p => ({ ...p, ...catalogTaxonomy(p) })) as (Product & CatalogTaxonomy)[];
    if (prodsRes.data) setProducts(loadedProducts);
    if (phasesRes.data) setLaborPhases(phasesRes.data);
    if (classesRes.data) setClasses(classesRes.data);
    if (itemsRes.data) {
      const byRoom: Record<string, { product_id: string | null }[]> = {};
      for (const it of itemsRes.data as any[]) {
        const key = it.room_id || '_no_room';
        if (!byRoom[key]) byRoom[key] = [];
        byRoom[key].push({ product_id: it.product_id });
      }
      setRoomLineItems(byRoom);
    }
    if (prefill) {
      if (prefillRes?.data && !prefillRes.error && !phasesRes.error) {
        handleProductSelect(prefillRes.data as Product, prefill.quantity, phasesRes.data || []);
      } else {
        notify('This catalog suggestion could not be loaded. Select a current catalog product.', { theme: 'violet', tone: 'error' });
      }
    }
    setLoading(false);
    return loadedProducts;
  }

  async function loadMasterProduct(productId: string) {
    const { data } = await supabase
      .from('products')
      .select(`
        id, sku, name, description, unit, unit_price, cost, our_price,
        default_labor_hours, image_url, product_link, manufacturer_model_number,
        item_type, is_taxable, is_active, is_discontinued, labor_phase_id, class_id, sales_description,
        manufacturer:manufacturers(name),
        vendor:vendors!products_default_vendor_id_fkey(vendor_name),
        category:product_categories(name),
        subcategory:product_subcategories(name),
        labor_phase:labor_phases(name, default_price)
      `)
      .eq('id', productId)
      .maybeSingle().overrideTypes<MasterProductFull, { merge: false }>();
    if (data) setMasterProduct(data as MasterProductFull);
  }

  const modelSearchRank = (p: Product) => {
    const q = searchQuery.trim().toLowerCase();
    const model = String((p as any).manufacturer_model_number || '').trim().toLowerCase();
    const sku = String(p.sku || '').trim().toLowerCase();
    if (!q) return 0;
    if (model === q) return 0;
    if (model.startsWith(q)) return 1;
    if (model.includes(q)) return 2;
    if (sku === q) return 3;
    if (sku.includes(q)) return 4;
    return 5;
  };
  const filteredProducts = products.filter(p => {
    if (selectedCategory && p.categoryName !== selectedCategory) return false;
    if (selectedSubcategory && p.subcategoryName !== selectedSubcategory) return false;
    if (selectedVendor && p.vendorName !== selectedVendor) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return (
      p.sku?.toLowerCase().includes(q) ||
      (p as any).manufacturer_model_number?.toLowerCase().includes(q) ||
      p.name?.toLowerCase().includes(q) ||
      p.description?.toLowerCase().includes(q) ||
      p.categoryName.toLowerCase().includes(q) || p.subcategoryName.toLowerCase().includes(q) ||
      p.vendorName.toLowerCase().includes(q)
    );
  }).sort((a, b) => modelSearchRank(a) - modelSearchRank(b));

  const filteredPackages = selectedCategory || selectedSubcategory || selectedVendor ? [] : packages.filter(pkg => matchesPackageSearch(pkg, searchQuery));

  const [additionalLabor, setAdditionalLabor] = useState<AdditionalLaborPhase[]>([]);

  function handleProductSelect(product: Product, quantity = 1, availablePhases = laborPhases) {
    setSelectedPackage(null);
    setSelectedProduct(product);
    setAdditionalLabor(product.additional_labor_phases || []);
    const basePrice = product.unit_price || (product as any).our_price || 0;
    const phase = product.labor_phase_id
      ? availablePhases.find(p => p.id === product.labor_phase_id)
      : null;

    setForm({
      description: product.description || '',
      quantity,
      unit: product.unit || 'ea',
      unit_price: basePrice,
      cost: product.cost || 0,
      class_id: (product as any).class_id || '',
      labor_hours: product.default_labor_hours || 0,
      labor_rate: phase?.default_price || 0,
      labor_phase_id: product.labor_phase_id || '',
      item_type: ((product as any).item_type || 'material') as 'material' | 'labor' | 'other',
      task_notes: '',
      show_task_notes: false,
      is_taxable: product.is_taxable ?? true,
      is_hidden: false,
      is_customer_supplied: false,
      display_mode: 'itemized',
    });
    setPendingAccessories([]);
  }

  async function handleProductCreated(productData: any) {
    const refreshedProducts = await loadAll();
    if (productData?.id) {
      const product = refreshedProducts.find(p => p.id === productData.id);
      if (product) {
        handleProductSelect(product);
        setShowNewProductForm(false);
      } else {
        notify('The product was saved, but could not be loaded into this proposal. Close and reopen Add Item to try again.', { theme: 'violet', tone: 'error' });
      }
    }
  }

  function toggleRoom(roomId: string) {
    setSelectedRooms(previous => {
      const next = new Set(previous);
      if (next.has(roomId)) next.delete(roomId);
      else next.add(roomId);
      return next;
    });
  }

  async function handleCreateArea() {
    if (!newAreaName.trim() || areaMutationLock.current) return;
    if (exactArea) {
      setSelectedRooms(previous => new Set([...previous, exactArea.id]));
      setNewAreaName('');
      return;
    }
    areaMutationLock.current = true;
    setCreatingArea(true);
    try {
      const { data: prop, error: proposalError } = await supabase.from('proposals').select('organization_id').eq('id', proposalId).single();
      if (proposalError) throw proposalError;
      if (!prop?.organization_id) throw new Error('Proposal organization is unavailable.');
      const { data, error } = await supabase
        .from('proposal_rooms')
        .insert({ proposal_id: proposalId, organization_id: prop.organization_id, name: newAreaName.trim(), sort_order: localRooms.length })
        .select()
        .single();
      if (error) throw error;
      const updated = [...localRooms, data as ProposalRoom];
      setLocalRooms(updated);
      if (onRoomsUpdate) onRoomsUpdate(updated);
      setSelectedRooms(previous => new Set([...previous, data.id]));
      setNewAreaName(current => current === newAreaName ? '' : current);
    } catch (err: any) {
      notify('Failed to create area: ' + err.message, { theme: 'violet', tone: 'error' });
    } finally {
      areaMutationLock.current = false;
      setCreatingArea(false);
    }
  }

  async function handleRenameArea() {
    if (!editingAreaId || !editingAreaName.trim() || areaMutationLock.current) return;
    areaMutationLock.current = true;
    setCreatingArea(true);
    try {
      const { data, error } = await supabase.from('proposal_rooms').update({ name: editingAreaName.trim() })
        .eq('id', editingAreaId).eq('proposal_id', proposalId).select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('This area could not be found or updated.');
      const updated = localRooms.map(room => room.id === editingAreaId ? { ...room, name: editingAreaName.trim() } : room);
      setLocalRooms(updated);
      onRoomsUpdate?.(updated);
      setEditingAreaId(null);
      setEditingAreaName('');
    } catch (err: any) {
      notify('Failed to rename area: ' + err.message, { theme: 'violet', tone: 'error' });
    } finally {
      areaMutationLock.current = false;
      setCreatingArea(false);
    }
  }

  function addPendingAccessory(product: Product | null) {
    if (!product) return;
    const acc: PendingAccessory = {
      tempId: `pending-${Date.now()}-${Math.random()}`,
      product,
      quantity: 1,
      unit_price: product.unit_price || (product as any).our_price || 0,
      cost: product.cost || 0,
      description: product.description || '',
    };
    setPendingAccessories(prev => [...prev, acc]);
    setShowAccessorySelector(false);
  }

  function removePendingAccessory(tempId: string) {
    setConfirmModal({
      title: 'Remove Accessory',
      message: 'Remove this accessory from the item?',
      onConfirm: () => {
        setPendingAccessories(prev => prev.filter(a => a.tempId !== tempId));
        setConfirmModal(null);
      },
    });
  }

  function handlePanelChange(field: keyof ProductDetailPanelData, value: any) {
    const fieldMap: Record<string, string> = {
      quantity: 'quantity',
      unit: 'unit',
      unitPrice: 'unit_price',
      cost: 'cost',
      laborHours: 'labor_hours',
      laborRate: 'labor_rate',
      laborPhaseId: 'labor_phase_id',
      classId: 'class_id',
      taskNotes: 'task_notes',
      showTaskNotes: 'show_task_notes',
      isTaxable: 'is_taxable',
      isHidden: 'is_hidden',
      isCustomerSupplied: 'is_customer_supplied',
      description: 'description',
    };
    const formKey = fieldMap[field];
    if (formKey) {
      setForm(f => ({ ...f, [formKey]: value }));
    }
    if (field === 'laborPhaseId' && value) {
      const ph = laborPhases.find(p => p.id === value);
      if (ph?.default_price) {
        setForm(f => ({ ...f, labor_rate: ph.default_price! }));
      }
    }
  }

  async function handleSave() {
    if (itemSaveLock.current || saving || saved) return;
    if (!selectedProduct) { notify('Please select a product', { theme: 'violet', tone: 'warning' }); return; }
    if (!form.is_customer_supplied && (!form.cost || form.cost <= 0)) {
      notify('Cost is required. Please enter a unit cost greater than $0 before saving.', { theme: 'violet', tone: 'warning' });
      return;
    }
    itemSaveLock.current = true;
    setSaving(true);
    try {
      if (!validAdditionalLaborPhases(additionalLabor, form.labor_phase_id)) {
        throw new Error('Select distinct labor phases and enter positive hours for each additional phase.');
      }
      const phaseLines = snapshotAdditionalLabor(additionalLabor, laborPhases, form.quantity);
      const effPrice = form.is_customer_supplied ? 0 : form.unit_price;
      const effCost = form.is_customer_supplied ? 0 : form.cost;
      const effLaborHrs = form.labor_hours;
      const effLaborRate = form.labor_rate;
      const laborTotalVal = effLaborHrs * form.quantity * effLaborRate;
      const effLineTotal = form.is_customer_supplied ? 0 : form.quantity * form.unit_price;
      const roomIds = selectedRooms.size === 0 ? [null] : Array.from(selectedRooms);

      const rows: any[] = [];
      for (const roomId of roomIds) {
        const parentId = crypto.randomUUID();
        const mainItem: any = {
          id: parentId,
          parent_item_id: null,
          proposal_id: proposalId,
          room_id: roomId,
          product_id: selectedProduct.id,
          description: form.description,
          quantity: form.quantity,
          unit: form.unit,
          unit_price: effPrice,
          cost: effCost,
          line_total: effLineTotal,
          class_id: form.class_id || null,
          labor_phase_id: form.labor_phase_id || null,
          labor_hours: effLaborHrs || null,
          labor_rate: effLaborRate || null,
          labor_total: laborTotalVal || null,
          item_type: form.item_type || 'material',
          task_notes: form.task_notes || null,
          show_task_notes: form.show_task_notes,
          is_taxable: form.is_taxable,
          is_hidden: form.is_hidden,
          is_customer_supplied: form.is_customer_supplied,
          is_custom: false,
          display_mode: pendingAccessories.length > 0 ? form.display_mode : null,
          sort_order: 9999,
        };
        rows.push(mainItem);
        // Standard labor lines carry the phase and rate through the existing
        // proposal approval and project workflow.
        rows.push(...phaseLines.map((phase, index) => ({
          proposal_id: proposalId,
          room_id: roomId,
          description: `${form.description || selectedProduct.name || selectedProduct.sku} — ${phase.name}`,
          quantity: form.quantity,
          unit: form.unit,
          unit_price: 0,
          cost: 0,
          line_total: 0,
          class_id: form.class_id || null,
          labor_phase_id: phase.phase_id,
          labor_hours: phase.hours,
          labor_rate: phase.rate,
          labor_total: phase.total,
          item_type: 'labor',
          is_taxable: form.is_taxable,
          is_hidden: form.is_hidden,
          is_custom: true,
          sort_order: 9999 + index + 1,
        })));

        if (pendingAccessories.length > 0) {
          const accItems = pendingAccessories.map((a, i) => ({
            proposal_id: proposalId,
            room_id: roomId,
            product_id: a.product.id,
            parent_item_id: parentId,
            description: a.description,
            quantity: a.quantity,
            unit: a.product.unit || 'each',
            unit_price: a.unit_price,
            cost: a.cost,
            line_total: a.quantity * a.unit_price,
            sort_order: 10000 + i,
            is_custom: false,
          }));
          rows.push(...accItems);
        }
      }
      // One database statement: either every room and its accessories are inserted, or none.
      const { error } = await supabase.from('proposal_line_items').insert(rows, { defaultToNull: false });
      if (error) throw error;
      setSaved(true);
      setSaving(false);
      setTimeout(() => { onItemsAdded(); }, 600);
    } catch (err: any) {
      setSaving(false);
      itemSaveLock.current = false;
      notify('Failed to add items: ' + err.message, { theme: 'violet', tone: 'error' });
    }
  }

  async function handleSavePackage() {
    if (!selectedPackage || itemSaveLock.current || saving || saved) return;
    itemSaveLock.current = true;
    setSaving(true);
    try {
      const rows = buildPackageProposalRows(selectedPackage, proposalId, Array.from(selectedRooms), packageClass);
      const { error } = await supabase.from('proposal_line_items').insert(rows);
      if (error) throw error;
      setSaved(true);
      setTimeout(onItemsAdded, 600);
    } catch (error: any) {
      itemSaveLock.current = false;
      notify('Failed to add package: ' + error.message, { theme: 'violet', tone: 'error' });
    } finally { setSaving(false); }
  }

  // Live financials
  const lineTotal = form.is_customer_supplied ? 0 : form.quantity * form.unit_price;
  const laborTotalCalc = ((form.labor_hours || 0) * (form.labor_rate || 0) + additionalLaborPerUnit(additionalLabor, laborPhases)) * form.quantity;
  const totalRevenue = lineTotal + laborTotalCalc;
  const accessoriesTotal = pendingAccessories.reduce((s, a) => s + a.quantity * a.unit_price, 0);

  // Build panelData for ProductDetailPanel
  const selectedTaxonomy = selectedProduct ? catalogTaxonomy({
    ...selectedProduct,
    catalog_category: masterProduct?.category,
    catalog_subcategory: masterProduct?.subcategory,
    default_vendor: masterProduct?.vendor,
  }) : null;
  const panelData: ProductDetailPanelData | null = selectedProduct ? {
    productId: selectedProduct.id ?? null,
    productName: selectedProduct.name || '',
    modelNumber: (selectedProduct as any).manufacturer_model_number || masterProduct?.manufacturer_model_number || null,
    sku: selectedProduct.sku || masterProduct?.sku || null,
    upc: (selectedProduct as any).upc ?? masterProduct?.upc ?? null,
    category: selectedTaxonomy?.categoryName || null,
    subcategory: selectedTaxonomy?.subcategoryName || null,
    inventoryType: masterProduct?.inventory_type ?? (selectedProduct as any).inventory_type ?? null,
    itemColor: masterProduct?.item_color ?? (selectedProduct as any).item_color ?? null,
    itemSize: masterProduct?.item_size ?? (selectedProduct as any).item_size ?? null,
    manufacturerName: masterProduct?.manufacturer?.name || null,
    vendorName: selectedTaxonomy?.vendorName || null,
    imageUrl: (selectedProduct as any).image_url || masterProduct?.image_url || null,
    manufacturerUrl: masterProduct?.manufacturer_url ?? null,
    supplierUrl: masterProduct?.supplier_url ?? null,
    productSheetUrl: masterProduct?.product_sheet_url ?? null,
    installVideoUrl: masterProduct?.install_video_url ?? null,
    description: form.description || null,
    specifications: masterProduct?.specifications ?? null,
    unitPrice: form.unit_price,
    cost: form.cost,
    msrp: masterProduct?.msrp ? Number(masterProduct.msrp) : null,
    quantity: form.quantity,
    unit: form.unit,
    laborHours: form.labor_hours,
    laborRate: form.labor_rate,
    laborPhaseId: form.labor_phase_id || null,
    laborPhaseName: masterProduct?.labor_phase?.name || null,
    classId: form.class_id || null,
    taskNotes: form.task_notes,
    showTaskNotes: form.show_task_notes,
    isTaxable: form.is_taxable,
    isHidden: form.is_hidden,
    isCustomerSupplied: form.is_customer_supplied,
  } : null;

  const modal = (
    <div className="theme-workspace fixed inset-0 bg-black/50 z-[60] overflow-y-auto p-2 sm:p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-5xl mx-auto min-w-0 flex flex-col">

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div className="min-w-0 flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4 text-blue-600" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900 leading-tight">Add Item to Proposal</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {selectedPackage ? 'Review saved package details' : selectedProduct ? 'Configure item details and pricing' : 'Search products and packages or create a product'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="min-w-0 p-3 sm:p-4">
          {/* Step 1: Product Selection */}
          {!selectedProduct && !selectedPackage ? (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1.5">Search Products &amp; Packages</label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search model #, product, package, SKU..."
                    className="w-full pl-10 pr-4 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                    autoFocus
                  />
                </div>
              </div>

              <CatalogTaxonomyFilters theme="light" products={products} category={selectedCategory} subcategory={selectedSubcategory} vendor={selectedVendor}
                onCategory={setSelectedCategory} onSubcategory={setSelectedSubcategory} onVendor={setSelectedVendor} />

              {canEditProducts && (
                <button
                  onClick={() => setShowNewProductForm(true)}
                  className="w-full px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg flex items-center justify-center gap-2 font-medium text-sm transition-colors shadow-sm"
                >
                  <Plus className="w-4 h-4" />Create New Catalog Product
                </button>
              )}

              {filteredPackages.length > 0 && <div className="border border-gray-200 rounded-lg bg-white divide-y divide-gray-100">
                {filteredPackages.map(pkg => <button key={pkg.id} type="button" onClick={() => { setSelectedPackage(pkg); setPackageClass(null); }} className="w-full p-3 text-left flex items-start gap-3 hover:bg-blue-50">
                  <Package className="w-4 h-4 text-amber-600 shrink-0 mt-1" />
                  <div className="min-w-0 flex-1"><div className="font-semibold text-gray-900 break-words">{pkg.package_name}</div><div className="text-xs text-gray-500">Package · {pkg.package_sku || ''} {pkg.items?.length} items</div></div>
                  <span className="text-sm font-medium text-gray-900 shrink-0">{formatCurrency(Number(pkg.package_price ?? 0))}</span>
                </button>)}
              </div>}
              <div className="border border-gray-200 rounded-lg bg-white">
                {loading ? (
                  <div className="p-8 text-center text-gray-400 text-sm">Loading products...</div>
                ) : filteredProducts.length === 0 ? (
                  <div className="p-8 text-center text-gray-400 text-sm">
                    <p>{searchQuery ? 'No products match your search.' : 'No products available.'}</p>
                    {canEditProducts && <p className="mt-2">Create a catalog product above, then finish adding it to this proposal.</p>}
                  </div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {filteredProducts.map(product => (
                      <button
                        key={product.id}
                        onClick={() => handleProductSelect(product)}
                        className="w-full p-3 text-left hover:bg-blue-50 transition-colors flex items-start gap-3"
                      >
                        <Package className="w-4 h-4 text-blue-500 flex-shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-gray-900 text-base break-words">{(product as any).manufacturer_model_number || product.sku || product.name}</div>
                          {((product as any).manufacturer_model_number || product.sku) && <div className="text-sm text-gray-700 break-words">{product.name}</div>}<ProductStatusNotice product={product} />
                          {(product.categoryName || product.subcategoryName || product.vendorName) && <div className="text-xs text-blue-700 mt-0.5">
                            {[product.categoryName, product.subcategoryName, product.vendorName].filter(Boolean).join(' · ')}
                          </div>}
                          {(product as any).manufacturer_model_number && product.sku && product.sku.trim().toLowerCase() !== String((product as any).manufacturer_model_number).trim().toLowerCase() && <div className="text-xs text-gray-500 mt-0.5 break-words">SKU: {product.sku}</div>}
                          {product.description && product.description !== product.name && <div className="text-xs text-gray-500 mt-1 line-clamp-2">{product.description}</div>}
                        </div>
                        <div className="text-right flex-shrink-0">
                          <div className="text-gray-900 font-medium text-sm">
                            {formatCurrency(product.unit_price || (product as any).our_price || 0)}
                          </div>
                          <div className="text-xs text-gray-400">per {product.unit || 'ea'}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Back to search */}
              <button
                onClick={() => { setSelectedProduct(null); setSelectedPackage(null); setMasterProduct(null); setPendingAccessories([]); }}
                className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 font-medium transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />Back to Search
              </button>

              {/* Area Selection */}
              <div className="border border-gray-200 rounded-lg overflow-hidden bg-white">
                <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b border-gray-200">
                  <h3 className="text-sm font-medium text-gray-700 flex items-center gap-2">
                    <Copy className="w-4 h-4 text-gray-400" />Room / Area
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-500">{selectedRooms.size} selected</span>
                    <button type="button" onClick={() => setSelectedRooms(new Set(localRooms.map(room => room.id)))}
                      disabled={localRooms.length === 0 || selectedRooms.size === localRooms.length}
                      className="text-xs font-medium text-blue-700 hover:text-blue-900 disabled:text-gray-400 disabled:cursor-not-allowed">
                      Select all
                    </button>
                    <button type="button" onClick={() => setSelectedRooms(new Set())}
                      disabled={selectedRooms.size === 0}
                      className="text-xs font-medium text-blue-700 hover:text-blue-900 disabled:text-gray-400 disabled:cursor-not-allowed">
                      Clear
                    </button>
                  </div>
                </div>
                <div className="px-4 pb-4 space-y-3">
                  <div className="flex flex-wrap gap-2 pt-2">
                    {localRooms.filter(room => selectedRooms.has(room.id)).map(room => (
                      <button key={room.id} type="button" onClick={() => toggleRoom(room.id)} aria-label={`Remove ${room.name}`} className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-sm text-blue-800 break-words">
                        {room.name}<X className="w-3 h-3 shrink-0" />
                      </button>
                    ))}
                  </div>
                  <input type="search" aria-label="Search or create room" aria-expanded={areaPickerOpen} aria-controls="proposal-room-choices"
                    value={newAreaName} onFocus={() => setAreaPickerOpen(true)}
                    onChange={e => { setNewAreaName(e.target.value); setAreaPickerOpen(true); }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && newAreaName.trim()) { e.preventDefault(); void handleCreateArea(); }
                      if (e.key === 'Escape') { e.stopPropagation(); setAreaPickerOpen(false); }
                    }}
                    placeholder="Search or create room..."
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm"
                  />
                  {areaPickerOpen && <div id="proposal-room-choices" className="space-y-1 bg-gray-50 border border-gray-200 rounded-lg p-2">
                    <button type="button" onClick={() => setAreaPickerOpen(false)} className="text-sm text-blue-700">Done</button>
                    {matchingAreas.map(room => {
                      const isSelected = selectedRooms.has(room.id);
                      const isActive = room.id === activeAreaId;
                      const existingItems = roomLineItems[room.id];
                      const isDuplicate = existingItems && selectedProduct && !String(selectedProduct.id).startsWith('null') &&
                        existingItems.some(it => it.product_id === selectedProduct.id);
                      return (
                        <div key={room.id} className={`flex items-center gap-2 px-2 py-1.5 rounded transition-colors ${isSelected ? 'bg-blue-50' : 'hover:bg-gray-100'}`}>
                          <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                            <input type="checkbox" checked={isSelected}
                              onChange={() => toggleRoom(room.id)}
                              className="rounded border-gray-300 text-blue-600 focus:ring-blue-500/30" />
                            {editingAreaId !== room.id && <span className="text-xs text-gray-700 truncate">{room.name}</span>}
                          </label>
                          {editingAreaId === room.id && (
                              <input type="text" value={editingAreaName} autoFocus disabled={creatingArea}
                                aria-label={`New name for ${room.name} area`}
                                onChange={event => setEditingAreaName(event.target.value)}
                                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void handleRenameArea(); } }}
                                className="flex-1 min-w-0 px-2 py-1 text-xs border border-blue-300 rounded bg-white" />
                          )}
                          {isDuplicate && (
                            <span className="text-xs px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded font-medium">Already in area</span>
                          )}
                          {isActive && (
                            <span className="text-xs px-1.5 py-0.5 bg-blue-600 text-white rounded">Active</span>
                          )}
                          {editingAreaId === room.id ? (
                            <button type="button" onClick={() => void handleRenameArea()} disabled={creatingArea || !editingAreaName.trim()}
                              aria-label={`Save ${room.name} area name`} className="p-1 text-blue-700 disabled:opacity-40"><Check className="w-3.5 h-3.5" /></button>
                          ) : (
                            <button type="button" disabled={creatingArea} onClick={() => { setEditingAreaId(room.id); setEditingAreaName(room.name); }}
                              aria-label={`Rename ${room.name} area`} className="p-1 text-gray-500 hover:text-blue-700"><Pencil className="w-3.5 h-3.5" /></button>
                          )}
                        </div>
                      );
                    })}
                    {areaQuery && !exactArea && <button type="button" disabled={creatingArea} onClick={handleCreateArea} className="w-full text-left px-2 py-3 text-blue-700 font-medium break-words">+ Create “{newAreaName.trim()}”</button>}
                    {!areaQuery && localRooms.length === 0 && <p className="text-sm text-gray-500">Type a room name to create one.</p>}
                  </div>}
                  {localRooms.length > 0 && selectedRooms.size === 0 && <p className="text-xs text-amber-700">No area selected. This item will appear in Unassigned.</p>}
                </div>
              </div>

              {selectedPackage && <section className="rounded-lg border border-gray-200 p-4 space-y-3">
                <h3 className="font-semibold text-gray-900">{selectedPackage.package_name}</h3>
                <p className="text-xs text-gray-500">Saved package pricing and labor will be copied as configured, once per selected area.</p>
                <ProposalClassPicker classes={classes} value={packageClass} onChange={setPackageClass} onCreateClass={profile?.role === 'admin' ? handleCreateClass : undefined} />
                {selectedPackage.items?.map(item => <div key={item.id} className="border-t border-gray-200 py-2 text-sm text-gray-900"><div className="font-medium break-words">{item.product?.manufacturer_model_number || item.product?.sku || item.product?.name}</div><div>{item.quantity} × {formatCurrency(Number(item.package_unit_price ?? item.product?.our_price ?? 0))}</div>{item.include_labor && <div className="text-xs text-gray-500">Labor: {item.package_labor_hours ?? item.product?.default_labor_hours ?? 0}h {item.package_labor_per_line ? 'for this line' : 'per unit'} × {formatCurrency(Number(item.package_labor_rate ?? item.product?.labor_phases?.default_price ?? 0))}/hr</div>}</div>)}
              </section>}

              {/* Product Detail Panel — same component as Edit Item Details */}
              {panelData && (
                <ProductDetailPanel
                  mode="edit"
                  compactDescription
                  data={panelData}
                  laborPhases={laborPhases}
                  classes={classes}
                  onCreateClass={profile?.role === 'admin' ? handleCreateClass : undefined}
                  onChange={handlePanelChange}
                />
              )}

              {/* Customer Supplied Banner */}
              {selectedProduct && additionalLabor.length > 0 && (
                <section className="rounded-lg border border-gray-200 bg-white p-3" aria-label="Additional labor phases">
                  <h3 className="mb-2 text-sm font-semibold">Additional labor phases</h3>
                  <AdditionalLaborPhases rows={additionalLabor} phases={laborPhases} primaryPhase={form.labor_phase_id} onChange={setAdditionalLabor} />
                </section>
              )}
              {selectedProduct && form.is_customer_supplied && (
                <div className="flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                  <Package className="w-4 h-4 text-amber-500 flex-shrink-0" />
                  <p className="text-xs text-amber-700 font-medium">
                    Customer Supplied — material cost is set to $0 and excluded from totals. Labor and accessories are still billed.
                  </p>
                </div>
              )}

              {/* Accessories Section */}
              {selectedProduct && <div className="border border-gray-200 rounded-lg overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b border-gray-200">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">Accessories &amp; Add-ons</h3>
                    <p className="text-xs text-gray-500 mt-0.5">Items nested under this product</p>
                  </div>
                  <button
                    onClick={() => setShowAccessorySelector(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 rounded-lg text-xs text-white font-medium transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />Add Accessory
                  </button>
                </div>

                <div className="p-4">
                  {pendingAccessories.length > 0 ? (
                    <>
                      <div className="flex gap-1.5 mb-3">
                        {(['itemized', 'bundle', 'collapsed'] as const).map(mode => (
                          <button key={mode}
                            onClick={() => setForm(f => ({ ...f, display_mode: mode }))}
                            className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                              form.display_mode === mode
                                ? 'bg-blue-600 text-white'
                                : 'bg-gray-100 text-gray-500 hover:text-gray-700 hover:bg-gray-200 border border-gray-200'
                            }`}>
                            {mode}
                          </button>
                        ))}
                      </div>
                      <p className="text-xs text-gray-400 mb-3">
                        {form.display_mode === 'itemized' && 'Show all items as separate line items'}
                        {form.display_mode === 'bundle' && 'Show only parent item with total including accessories'}
                        {form.display_mode === 'collapsed' && 'Show parent with text summary of accessories'}
                      </p>
                      <div className="space-y-1.5">
                        {pendingAccessories.map(acc => (
                          <div key={acc.tempId} className="flex items-center gap-3 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg">
                            <Package className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium text-gray-900 truncate">{acc.description}</p>
                              <p className="text-xs text-gray-500 mt-0.5">
                                {acc.quantity} {acc.product.unit || 'ea'} × {formatCurrency(acc.unit_price)} = {formatCurrency(acc.quantity * acc.unit_price)}
                              </p>
                            </div>
                            <button onClick={() => removePendingAccessory(acc.tempId)}
                              className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors shrink-0">
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="text-center py-6 text-gray-400">
                      <Package className="w-8 h-8 mx-auto mb-2 opacity-40" />
                      <p className="text-xs">No accessories added yet</p>
                    </div>
                  )}
                </div>
              </div>}

            </div>
          )}
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 z-10 px-3 sm:px-5 py-3 border-t border-gray-200 bg-gray-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-4">
            {selectedPackage && <div><div className="text-xs text-gray-500 uppercase tracking-wide">Package total</div><div className="text-xl font-bold text-gray-900">{formatCurrency(Number(selectedPackage.package_price ?? 0) * Math.max(1, selectedRooms.size))}</div></div>}
            {selectedProduct && (
              <div>
                <div className="text-xs text-gray-500 uppercase tracking-wide">{selectedRooms.size > 1 ? `Total for ${selectedRooms.size} areas` : 'Line Total'}</div>
                <div className="text-xl font-bold text-gray-900">
                  {formatCurrency(((form.is_customer_supplied ? laborTotalCalc : totalRevenue) + accessoriesTotal) * Math.max(1, selectedRooms.size))}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onClose}
              className="px-4 py-1.5 text-gray-700 hover:bg-gray-200 rounded-lg text-sm font-medium transition-colors"
            >
              Cancel
            </button>
            {(selectedProduct || selectedPackage) && (
              <button
                onClick={selectedPackage ? handleSavePackage : handleSave}
                disabled={saving || saved || creatingArea}
                className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-medium transition-colors shadow-sm ${
                  saved ? 'bg-green-600 text-white'
                    : saving ? 'bg-blue-400 text-white cursor-not-allowed'
                      : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {saved ? <><Check className="w-3.5 h-3.5" />Added</> : saving ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />Adding...</> : <>
                  <Plus className="w-3.5 h-3.5" />
                  {selectedRooms.size === 0 ? 'Add Item' : `Add to ${selectedRooms.size} Area${selectedRooms.size !== 1 ? 's' : ''}`}
                </>}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Sub-modals */}
      {showNewProductForm && (
        <SinglePageProductForm onSave={handleProductCreated} onClose={() => setShowNewProductForm(false)} />
      )}

      {showAccessorySelector && (
        <ProductSelector showCreateActions={false} onSelect={addPendingAccessory} onClose={() => setShowAccessorySelector(false)} />
      )}

      <ConfirmModal
        isOpen={!!confirmModal}
        title={confirmModal?.title ?? ''}
        message={confirmModal?.message ?? ''}
        variant="danger"
        onConfirm={() => confirmModal?.onConfirm()}
        onCancel={() => setConfirmModal(null)}
      />
    </div>
  );

  return createPortal(modal, document.body);
}
