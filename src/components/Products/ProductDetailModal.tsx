import AdditionalLaborPhases, { additionalLaborPerUnit, validAdditionalLaborPhases, type AdditionalLaborPhase, type LaborPhaseOption } from './AdditionalLaborPhases';
import CatalogProductOverview from './CatalogProductOverview';
import ProductAccessories from './ProductAccessories';
import { useState, useEffect, useRef } from 'react';
import { X, Pencil as Edit, Search, Upload, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { ProductUsageHistory } from './ProductUsageHistory';
import { useAuth } from '../../contexts/AuthContext';
import { type ProductDetailPanelData } from './ProductDetailPanel';
import ProductStatusNotice from './ProductStatusNotice';
import ProductTechsafeExclusion from './ProductTechsafeExclusion';
import { catalogTaxonomy } from './CatalogTaxonomyFilters';

interface ProductDetailModalProps {
  productId: string;
  onClose: () => void;
  onSaved?: () => void;
  onEdit?: () => void;
  onDuplicate?: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
}

export function ProductDetailModal({ productId, onClose, onSaved }: ProductDetailModalProps) {
  const { profile } = useAuth();
  const canEdit = profile?.can_edit_products ?? false;
  const [panelData, setPanelData] = useState<ProductDetailPanelData | null>(null);
  const [productStatus, setProductStatus] = useState<{is_active?: boolean; is_discontinued?: boolean}>({});
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);
  const [editError, setEditError] = useState('');
  const [draft, setDraft] = useState<ProductDetailPanelData | null>(null);
  const [draftNotes, setDraftNotes] = useState({ purchase: '', specifications: '', instructions: '' });
  const [savedCablePrefix,setSavedCablePrefix]=useState('');
  const [cableEnabled,setCableEnabled]=useState(false);
  const [draftCablePrefix,setDraftCablePrefix]=useState('');
  const [cablePrefixes,setCablePrefixes]=useState<{prefix:string;description:string;active:boolean}[]>([]);
  const [prefixError,setPrefixError]=useState('');
  useEffect(()=>{let active=true;setCablePrefixes([]);setPrefixError('');if(profile?.organization_id)void supabase.rpc('list_cable_prefixes').then(({data,error})=>{if(active){if(error)setPrefixError(error.message);else setCablePrefixes(data||[]);}});return()=>{active=false;};},[profile?.organization_id]);
  const [laborPhases, setLaborPhases] = useState<LaborPhaseOption[]>([]);
  const [savedAdditionalLabor, setSavedAdditionalLabor] = useState<AdditionalLaborPhase[]>([]);
  const [draftAdditionalLabor, setDraftAdditionalLabor] = useState<AdditionalLaborPhase[]>([]);
  useEffect(() => {
    let active = true;
    if (profile?.organization_id) {
      void supabase.from('labor_phases').select('id,name,default_price').eq('organization_id', profile.organization_id).eq('is_active', true)
        .then(({ data }) => { if (active) setLaborPhases(data || []); });
    }
    return () => { active = false; };
  }, [profile?.organization_id]);
  const startEditing = () => { if (!canEdit || !panelData) return; setDraft({ ...panelData }); setDraftAdditionalLabor(savedAdditionalLabor); setCableEnabled(!!savedCablePrefix); setDraftCablePrefix(savedCablePrefix); setDraftNotes({ purchase: catalogNotes.purchase || '', specifications: catalogNotes.specifications || '', instructions: catalogNotes.instructions || '' }); setEditError(''); setIsEditing(true); };
  const cancelEditing = () => { if (savingEdits) return; setIsEditing(false); setDraft(null); setEditError(''); };
  const changeField = (key: 'modelNumber' | 'sku' | 'itemColor' | 'unitPrice' | 'cost' | 'quantity' | 'unit' | 'laborHours' | 'description', value: string) => {
    setDraft(prev => prev ? { ...prev, [key]: ['unitPrice','cost','quantity','laborHours'].includes(key) ? Number(value) : value } : prev);
  };
  const saveEdits = async () => {
    if (!draft || savingEdits || !canEdit || !profile?.organization_id) return;
    if (!Number.isFinite(draft.unitPrice) || !Number.isFinite(draft.cost) || !Number.isFinite(draft.quantity) || !Number.isFinite(draft.laborHours) || draft.unitPrice < 0 || draft.cost < 0 || draft.quantity <= 0 || draft.laborHours < 0) {
      setEditError('Enter valid pricing, a quantity greater than zero, and nonnegative labor hours.');
      return;
    }
    if (!validAdditionalLaborPhases(draftAdditionalLabor, draft.laborPhaseId)) {
      setEditError('Select distinct phases and enter positive hours for each additional phase.');
      return;
    }
    if(cableEnabled && (!draftCablePrefix || (draftCablePrefix!==savedCablePrefix && !cablePrefixes.some(p=>p.active&&p.prefix===draftCablePrefix)))){setEditError('Select an active cable prefix.');return;}
    setSavingEdits(true);
    setEditError('');
    try {
      const { data: updated, error } = await supabase.from('products').update({
        manufacturer_model_number: draft.modelNumber, name: draft.modelNumber || panelData?.productName,
        cable_prefix: cableEnabled ? draftCablePrefix : null,
        sku: draft.sku, item_color: draft.itemColor,
        our_price: draft.unitPrice, unit_price: draft.unitPrice, cost: draft.cost,
        margin_percent: draft.unitPrice > 0 ? (draft.unitPrice - draft.cost) / draft.unitPrice * 100 : 0,
        default_qty: draft.quantity,
        unit: draft.unit, default_labor_hours: draft.laborHours, labor_phase_id: draft.laborPhaseId,
        additional_labor_phases: draftAdditionalLabor,
        sales_description: draft.description || null, description: draft.description || null,
        purchase_description: draftNotes.purchase || null,
        specifications: draftNotes.specifications || null, default_install_task: draftNotes.instructions || null,
        updated_at: new Date().toISOString(),
      }).eq('id', productId).eq('organization_id', profile.organization_id).select('id').single();
      if (error) throw error;
      if (!updated) throw new Error('Product update was not confirmed.');
      await loadProduct();
      setIsEditing(false);
      setDraft(null);
      onSaved?.();
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'Could not save product.');
    } finally { setSavingEdits(false); }
  };
  const [activeTab, setActiveTab] = useState<'overview' | 'details' | 'instructions' | 'accessories' | 'history'>('overview');
  const [auditInfo, setAuditInfo] = useState<{ createdAt: string; createdBy: string; updatedAt: string; updatedBy: string } | null>(null);
  const [catalogNotes, setCatalogNotes] = useState<any>({});
  const [defaultTasks, setDefaultTasks] = useState<any[]>([]);
  const [manufacturerId, setManufacturerId] = useState<string | null>(null);
  const [model, setModel] = useState('');
  const [photoOpen, setPhotoOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [checking, setChecking] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [accessoryCount, setAccessoryCount] = useState(0);
  const [accessoryRevision, setAccessoryRevision] = useState(0);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!photoFile) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(photoFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  useEffect(() => {
    if (!photoOpen) return;
    setPhotoError('');
    setPhotoUrl('');
    setPhotoFile(null);
    setSuggestions([]);
    setSuggestionIndex(0);
    if (!profile?.organization_id || !manufacturerId || model.trim().length < 3) return;
    let cancelled = false;
    setChecking(true);
    supabase.from('products')
      .select('id, manufacturer_model_number, image_url')
      .eq('organization_id', profile.organization_id)
      .eq('manufacturer_id', manufacturerId)
      .ilike('manufacturer_model_number', model.trim())
      .not('image_url', 'is', null)
      .limit(20)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) setPhotoError('Could not check your catalog for matching photos.');
        else setSuggestions([...new Set((data || [])
          .filter(p => p.id !== productId && p.manufacturer_model_number?.trim().toLowerCase() === model.trim().toLowerCase() && p.image_url?.trim())
          .map(p => p.image_url!.trim()))]);
        setChecking(false);
      });
    return () => { cancelled = true; };
  }, [photoOpen, profile?.organization_id, manufacturerId, model, productId]);

  function selectFile(file: File) {
    if (!file.type.startsWith('image/') || file.size > 10 * 1024 * 1024) {
      setPhotoError('Choose an image file under 10 MB.');
      return;
    }
    setPhotoError('');
    setPhotoFile(file);
    setPhotoUrl('');
  }

  async function savePhoto() {
    if (!canEdit || !profile?.organization_id || savingPhoto) return;
    setPhotoError('');
    setSavingPhoto(true);
    try {
      let url = photoUrl.trim();
      if (photoFile) {
        const ext = photoFile.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
        const path = `products/${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from('product-images').upload(path, photoFile, { contentType: photoFile.type });
        if (error) throw error;
        url = supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl;
      } else {
        const parsed = new URL(url);
        if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Enter a valid image URL.');
      }
      const { data, error } = await supabase.from('products')
        .update({ image_url: url })
        .eq('id', productId)
        .eq('organization_id', profile.organization_id)
        .select('id')
        .single();
      if (error || !data) throw error || new Error('Could not save this product photo.');
      setPanelData(current => current && ({ ...current, imageUrl: url }));
      setPhotoOpen(false);
      onSaved?.();
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Could not save this product photo.');
    } finally {
      setSavingPhoto(false);
    }
  }

  useEffect(() => {
    loadProduct();
  }, [productId]);

  async function loadProduct() {
    try {
      const { data: p, error } = await supabase
        .from('products')
        .select('*, manufacturers(name), labor_phases(name, default_price), catalog_category:product_categories!products_category_id_fkey(name), catalog_subcategory:product_subcategories!products_subcategory_id_fkey(name), default_vendor:vendors!products_default_vendor_id_fkey(vendor_name)')
        .eq('id', productId)
        .single();

      if (error) throw error;

      setSavedCablePrefix(p.cable_prefix || '');
      setCatalogNotes({ sales: p.sales_description || p.description, purchase: p.purchase_description, instructions: p.default_install_task, specifications: p.specifications });
      const { data: tasks } = await supabase.from('catalog_item_default_tasks').select('id,title,description').eq('product_id', productId).order('sort_order');
      setDefaultTasks(tasks || []);
      const userIds = [p.created_by, p.updated_by].filter(Boolean);
      let createdByName = 'Unknown';
      let updatedByName = 'Unknown';

      if (userIds.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id, full_name')
          .in('id', userIds);

        if (profiles) {
          createdByName = profiles.find((x: any) => x.id === p.created_by)?.full_name || 'Unknown';
          updatedByName = profiles.find((x: any) => x.id === p.updated_by)?.full_name || 'Unknown';
        }
      }

      setAuditInfo({
        createdAt: p.created_at,
        createdBy: createdByName,
        updatedAt: p.updated_at,
        updatedBy: updatedByName,
      });

      const taxonomy = catalogTaxonomy(p);
      setProductStatus({ is_active: p.is_active, is_discontinued: p.is_discontinued });
      setManufacturerId(p.manufacturer_id || null);
      setModel(p.manufacturer_model_number || '');
      setSavedAdditionalLabor(p.additional_labor_phases || []);
      setPanelData({
        productId: p.id,
        productName: p.name || p.manufacturer_model_number || '',
        modelNumber: p.manufacturer_model_number || null,
        sku: p.sku || null,
        upc: p.upc || null,
        category: taxonomy.categoryName || null,
        subcategory: taxonomy.subcategoryName || null,
        inventoryType: p.inventory_type || null,
        itemColor: p.item_color || null,
        itemSize: p.item_size || null,
        manufacturerName: p.manufacturers?.name || null,
        vendorName: taxonomy.vendorName || null,
        imageUrl: p.image_url || p.thumbnail_url || null,
        manufacturerUrl: p.product_link || p.manufacturer_url || null,
        supplierUrl: p.supplier_url || null,
        productSheetUrl: p.product_sheet_url || null,
        installVideoUrl: p.install_video_url || null,
        description: p.sales_description || p.description || null,
        specifications: p.specifications || null,
        unitPrice: Number(p.our_price ?? p.unit_price ?? 0),
        cost: Number(p.cost || 0),
        msrp: p.msrp ? Number(p.msrp) : null,
        quantity: Number(p.default_qty || 1),
        unit: p.unit || 'ea',
        laborHours: Number(p.default_labor_hours || 0),
        laborRate: Number(p.labor_phases?.default_price || 0),
        laborPhaseId: p.labor_phase_id || null,
        laborPhaseName: p.labor_phases?.name || null,
        classId: p.class_id || null,
        taskNotes: null,
        showTaskNotes: false,
        isTaxable: p.taxable ?? false,
        isHidden: false,
        isCustomerSupplied: false,
      });
    } catch (error) {
      console.error('Error loading product:', error);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!productId) return;
    supabase.from('product_accessories').select('id', { count: 'exact', head: true }).eq('parent_product_id', productId).then(({ count }) => setAccessoryCount(count ?? 0));
  }, [productId, accessoryRevision]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
        <div className="bg-white rounded-xl shadow-xl p-8 flex items-center gap-3">
          <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600" />
          <span className="text-gray-600 text-sm">Loading product...</span>
        </div>
      </div>
    );
  }

  if (!panelData) return null;
  const displayProduct = (isEditing && draft) || panelData;
  const displayAdditionalLabor = isEditing ? draftAdditionalLabor : savedAdditionalLabor;
  const pricing = {
    parentQuantity: displayProduct.quantity,
    baseMaterial: displayProduct.unitPrice * displayProduct.quantity,
    baseLabor: (displayProduct.laborHours * displayProduct.laborRate + additionalLaborPerUnit(displayAdditionalLabor, laborPhases)) * displayProduct.quantity,
  };


  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-start sm:items-center justify-center z-50 p-0 sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="catalog-product-title" className="catalog-product-detail bg-white text-gray-900 rounded-none sm:rounded-xl shadow-2xl w-full max-w-5xl flex flex-col h-[100dvh] sm:h-[calc(100dvh-2rem)] min-h-0 overflow-hidden">
        {/* Header */}
        <div className="px-3 sm:px-4 py-2 border-b border-gray-200 grid grid-cols-[minmax(0,1fr)_auto_auto] lg:grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-2 gap-y-1 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0"><h2 id="catalog-product-title" className="text-lg font-semibold text-gray-900 break-words min-w-0">{panelData.productName}</h2>{panelData.manufacturerUrl && /^https?:\/\//i.test(panelData.manufacturerUrl) && <a href={panelData.manufacturerUrl} target="_blank" rel="noopener noreferrer" title={panelData.manufacturerUrl} aria-label="Open product source" className="shrink-0 p-1 text-blue-600 hover:bg-blue-50 rounded"><ExternalLink className="w-4 h-4" /></a>}</div>
            <ProductStatusNotice product={productStatus} />
            {panelData.category && (
              <p className="text-xs text-gray-500 mt-0.5 truncate">
                {panelData.category}{panelData.subcategory ? ` / ${panelData.subcategory}` : ''}
              </p>
            )}
          </div>
          <div className="contents">
            <div className="col-span-full order-last w-full min-w-0 lg:col-span-1 lg:w-auto lg:order-none flex flex-wrap gap-1 bg-gray-100 p-1 rounded-xl">
              {(['overview','details','instructions','accessories','history'] as const).map(tab => <button key={tab} type="button" onClick={() => { setEditError(''); setActiveTab(tab); }} aria-pressed={activeTab === tab} className={`min-w-0 px-2 sm:px-3 py-2 text-xs font-medium rounded-lg ${activeTab === tab ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{({ overview: 'Overview', details: 'Details', instructions: 'Instructions & Tasks', accessories: accessoryCount > 0 ? `Accessories (${accessoryCount})` : 'Accessories', history: 'History' })[tab]}</button>)}
            </div>
            {canEdit && (
              <button type="button" onClick={isEditing ? cancelEditing : startEditing} disabled={savingEdits} aria-label={isEditing ? 'Cancel editing' : 'Edit product'} title="Edit product"
                className="p-2 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors">
                <Edit className="w-4 h-4" />
              </button>
            )}
            <button onClick={onClose} aria-label="Close product details" className="p-2 sm:p-3 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div key={activeTab} data-product-tab-content className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] p-2 sm:p-3 bg-gray-50/50">
          {activeTab === 'overview' ? (
            <>
              <CatalogProductOverview data={isEditing && draft ? draft : panelData} editing={isEditing} onFieldChange={changeField}
                primaryPhaseControl={isEditing && draft ? (
                  <label className="flex items-center justify-between gap-2 py-1 text-xs text-gray-500">
                    Phase
                    <select value={draft.laborPhaseId || ''} className="min-h-8 min-w-0 rounded border bg-gray-50 px-2"
                      onChange={event => {
                        const phase = laborPhases.find(option => option.id === event.target.value);
                        setDraft(prev => prev ? { ...prev, laborPhaseId: phase?.id || null, laborPhaseName: phase?.name || null, laborRate: phase?.default_price ?? 0 } : prev);
                      }}>
                      <option value="">Select phase</option>
                      {draft.laborPhaseId && !laborPhases.some(phase => phase.id === draft.laborPhaseId) && <option value={draft.laborPhaseId}>{draft.laborPhaseName || 'Unavailable phase'}</option>}
                      {laborPhases.map(phase => <option key={phase.id} value={phase.id}>{phase.name}</option>)}
                    </select>
                  </label>
                ) : undefined}
                additionalLabor={<AdditionalLaborPhases rows={displayAdditionalLabor}
                  phases={laborPhases} primaryPhase={(isEditing && draft ? draft : panelData).laborPhaseId} onChange={isEditing ? setDraftAdditionalLabor : undefined} />} />
              <section aria-label="Cable Tracker" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border bg-white px-3 py-2 text-xs">
                {isEditing ? <><label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={cableEnabled} onChange={e=>{setCableEnabled(e.target.checked);if(!e.target.checked)setDraftCablePrefix('');}}/>Cable Tracker</label>{cableEnabled&&<><select aria-label="Cable prefix" value={draftCablePrefix} onChange={e=>setDraftCablePrefix(e.target.value)} className="rounded border bg-white px-2 py-1"><option value="">Select prefix</option>{Array.from(new Set([...cablePrefixes.filter(p=>p.active).map(p=>p.prefix),...(savedCablePrefix?[savedCablePrefix]:[])])).map(prefix=><option key={prefix} value={prefix}>{prefix} {cablePrefixes.find(p=>p.prefix===prefix)?.description}</option>)}</select>{draftCablePrefix&&<span>{draftCablePrefix}-001</span>}</>}{prefixError&&<span role="alert">{prefixError}</span>}</>:<><span className="font-medium">Cable Tracker</span><span>{savedCablePrefix ? savedCablePrefix+' · '+savedCablePrefix+'-001' : 'Not tracked'}</span></>}
              </section>
              {photoOpen && canEdit && (
                <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-3" onPaste={e => {
                  const file = Array.from(e.clipboardData.files).find(item => item.type.startsWith('image/'));
                  if (!file) {
                    const item = Array.from(e.clipboardData.items).find(i => i.type.startsWith('image/'));
                    if (item) { e.preventDefault(); const f = item.getAsFile(); if (f) selectFile(f); return; }
                  }
                  if (file) { e.preventDefault(); selectFile(file); }
                }}>
                  <div className="flex items-center justify-between gap-3">
                    <div><h3 className="text-sm font-semibold text-gray-900">Product photo</h3>
                      <p className="text-xs text-gray-600">Choose a match, search for one, paste an image or URL, or upload a file.</p></div>
                    <button type="button" onClick={() => setPhotoOpen(false)} aria-label="Close photo editor" className="p-1 rounded hover:bg-blue-100"><X size={16} /></button>
                  </div>
                  {checking && <p className="text-xs text-gray-600">Checking your catalog for this exact model…</p>}
                  {!checking && suggestions.length > 0 && <div className="flex items-center gap-3 rounded-lg border border-blue-200 bg-white p-2">
                    <img src={suggestions[suggestionIndex]} alt="Suggested product" className="h-16 w-16 object-contain rounded bg-gray-50"
                      onError={() => { setSuggestions(current => current.filter(url => url !== suggestions[suggestionIndex])); setSuggestionIndex(0); }} />
                    <div className="flex-1 text-xs text-gray-700">Photo from the same make and model in your catalog.
                      {suggestions.length > 1 && <div className="flex items-center gap-1 mt-1">
                        <button type="button" aria-label="Previous photo" onClick={() => setSuggestionIndex(i => (i - 1 + suggestions.length) % suggestions.length)}><ChevronLeft size={17} /></button>
                        <span>{suggestionIndex + 1} of {suggestions.length}</span>
                        <button type="button" aria-label="Next photo" onClick={() => setSuggestionIndex(i => (i + 1) % suggestions.length)}><ChevronRight size={17} /></button>
                      </div>}
                    </div>
                    <button type="button" onClick={() => { setPhotoFile(null); setPhotoUrl(suggestions[suggestionIndex]); }} className="text-xs font-medium text-blue-700 hover:underline">Use this</button>
                  </div>}
                  {!checking && !suggestions.length && manufacturerId && model && <p className="text-xs text-gray-600">No matching photo in your catalog yet. Search the web or add your own.</p>}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!panelData.manufacturerName || !model} onClick={() => window.open(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${panelData.manufacturerName} ${model}`)}`, '_blank', 'noopener,noreferrer')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"><Search size={14} /> Search images</button>
                    <button type="button" onClick={() => photoInputRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"><Upload size={14} /> Upload</button>
                    <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={e => { const file = e.target.files?.[0]; if (file) selectFile(file); e.target.value = ''; }} />
                  </div>
                  <input type="url" aria-label="Image URL" value={photoUrl} onChange={e => { setPhotoUrl(e.target.value); setPhotoFile(null); }} placeholder="Paste image address here" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500" />
                  <div tabIndex={0} role="textbox" aria-label="Paste image here" className="w-full rounded-lg border-2 border-dashed border-blue-300 bg-white px-3 py-4 text-center text-xs text-gray-500 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 cursor-text outline-none">
                    Click here, then paste (Ctrl+V) an image
                  </div>
                  <p className="text-xs text-gray-500">Image search opens a new tab. Copy the image address and paste it above, or paste an image directly into the box.</p>
                  {(previewUrl || photoUrl) && <img src={previewUrl || photoUrl} alt="Selected photo preview" className="h-28 max-w-full rounded-lg border border-gray-200 bg-white object-contain" onError={() => setPhotoError('This image could not be previewed. Check the address or choose another image.')} />}
                  {photoError && <p role="alert" className="text-xs text-red-700">{photoError}</p>}
                  <div className="flex justify-end gap-2"><button type="button" onClick={() => setPhotoOpen(false)} className="px-3 py-2 text-xs text-gray-600">Cancel</button>
                    <button type="button" disabled={(!photoFile && !photoUrl.trim()) || savingPhoto} onClick={savePhoto} className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 hover:bg-blue-700">{savingPhoto ? 'Saving…' : 'Save photo'}</button></div>
                </div>
              )}
            </>
          ) : activeTab === 'details' ? (
            <div className="grid md:grid-cols-2 gap-4"><ProductTechsafeExclusion key={productId} productId={productId} canEdit={canEdit} />{([['Sales description','sales'],['Purchase description','purchase'],['Specifications','specifications']] as const).map(([label,key]) => <section key={key} className="rounded-lg border bg-white p-4"><h3 className="text-sm font-semibold mb-2">{label}</h3>{isEditing ? <textarea aria-label={label} value={key === 'sales' ? draft?.description || '' : draftNotes[key]} onChange={e => { if (key === 'sales') changeField('description', e.target.value); else setDraftNotes(prev => ({...prev,[key]:e.target.value})); }} rows={5} className="w-full rounded border border-gray-300 bg-white text-gray-900 p-2 text-sm" /> : <p className="text-sm whitespace-pre-wrap break-words">{catalogNotes[key] || 'Not provided.'}</p>}</section>)}
              {auditInfo && (
                <div className="md:col-span-2 pt-2 border-t border-gray-100 flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-500">
                  <span>Created {new Date(auditInfo.createdAt).toLocaleDateString()} by {auditInfo.createdBy}</span>
                  <span>Updated {new Date(auditInfo.updatedAt).toLocaleDateString()} by {auditInfo.updatedBy}</span>
                </div>
              )}
            </div>
          ) : activeTab === 'instructions' ? (
            <div className="grid md:grid-cols-2 gap-4"><section className="rounded-lg border bg-white p-4"><h3 className="font-semibold text-sm">Install Instructions</h3><p className="text-xs text-gray-500 mt-1">A general note for installing this product.</p>{isEditing ? <textarea aria-label="Install Instructions" value={draftNotes.instructions} onChange={e => setDraftNotes(prev => ({...prev,instructions:e.target.value}))} rows={5} className="w-full rounded border border-gray-300 bg-white text-gray-900 p-2 text-sm" /> : <p className="text-sm whitespace-pre-wrap mt-3">{catalogNotes.instructions || 'No install instructions.'}</p>}</section><section className="rounded-lg border bg-white p-4"><h3 className="font-semibold text-sm">Default Tasks</h3><p className="text-xs text-gray-500 mt-1">Individual work items created for this product on the project.</p>{defaultTasks.length ? defaultTasks.map(task => <div key={task.id} className="mt-3"><h4 className="text-sm font-medium">{task.title}</h4><p className="text-xs whitespace-pre-wrap">{task.description}</p></div>) : <p className="text-sm mt-3">No default tasks.</p>}</section></div>
          ) : activeTab === 'accessories' ? (
            <ProductAccessories productId={productId} readOnly={!isEditing} showPricing={false} onSaved={() => setAccessoryRevision(revision => revision + 1)} {...pricing} />
          ) : (
            <ProductUsageHistory productId={productId} />
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 space-y-1 border-t border-gray-200 bg-gray-50 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-3">
          <ProductAccessories key={productId + ':' + accessoryRevision} productId={productId} readOnly summaryOnly {...pricing} />
          <div className="flex flex-wrap items-center justify-end gap-2">
          {editError && <p role="alert" className="text-xs text-red-600">{editError}</p>}
          {isEditing && <button onClick={() => void saveEdits()} disabled={savingEdits} className="px-4 py-2.5 rounded-lg bg-blue-600 text-white disabled:opacity-50">{savingEdits ? 'Saving...' : 'Save Product'}</button>}
          <button
            onClick={isEditing ? cancelEditing : onClose}
            disabled={savingEdits}
            className="px-3 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-lg text-sm font-medium transition-colors"
          >
            {isEditing ? 'Cancel' : 'Close'}
          </button>
          </div>
        </div>
      </div>
    </div>
  );
}
