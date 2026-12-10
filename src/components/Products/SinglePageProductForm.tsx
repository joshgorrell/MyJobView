import AdditionalLaborPhases, { validAdditionalLaborPhases, type AdditionalLaborPhase } from './AdditionalLaborPhases';
import { ProductOverviewCard, ProductOverviewIdentity, ProductOverviewMetrics, ProductOverviewPhoto, ProductOverviewValue } from './ProductOverviewLayout';
import { notify } from '../../lib/feedback';
import ProductAccessories from './ProductAccessories';
import { normalizeBrandName } from './catalogGrouping';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useAutoSave } from '../../hooks/useAutoSave';
import { X, Save, Plus, Search, Upload, AlertCircle, Link2, FileText, Video, Sparkles, Loader2, ListChecks, Trash2, GripVertical, ChevronLeft, ChevronRight, ChevronUp, ChevronDown } from 'lucide-react';
import ConfirmModal from '../ui/ConfirmModal';
import { resolveVendorSellingPrice, type VendorPricingMode } from '../../lib/vendorPricing';

interface Category {
  id: string;
  name: string;
}

interface Subcategory {
  id: string;
  category_id: string;
  name: string;
}

interface Manufacturer {
  id: string;
  name: string;
}

interface Vendor {
  id: string;
  vendor_name: string;
}

interface LaborPhase {
  id: string;
  name: string;
  default_price: number;
}

interface Color {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
}

interface ProductFormProps {
  productId?: string;
  duplicateFromId?: string;
  readOnly?: boolean;
  initialTab?: 'overview' | 'pricing' | 'details' | 'instructions' | 'accessories';
  onClose: () => void;
  onSave: (productData?: any) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;

}

interface SuggestedPhoto { url: string; description: string }

export default function SinglePageProductForm({ productId, duplicateFromId, readOnly = false, initialTab = 'overview', onClose, onSave, onDuplicate, onDelete }: ProductFormProps) {
  const { profile } = useAuth();
  const [cablePrefixes,setCablePrefixes]=useState<{prefix:string;description:string;active:boolean}[]>([]);
  const [prefixError,setPrefixError]=useState('');
  const loadCablePrefixes=async()=>{const {data,error}=await supabase.rpc('list_cable_prefixes');if(error){setPrefixError(error.message);return;}setCablePrefixes(data||[]);setPrefixError('');};
  useEffect(()=>{setCablePrefixes([]);if(profile?.organization_id)void loadCablePrefixes();},[profile?.organization_id]);
  const isNewProduct = !productId;
  const [editorTab, setEditorTab] = useState<'overview' | 'pricing' | 'details' | 'instructions' | 'accessories'>(isNewProduct && initialTab === 'pricing' ? 'overview' : initialTab);
  const selectEditorTab = (tab: typeof editorTab) => {
    setEditorTab(isNewProduct && tab === 'pricing' ? 'overview' : tab);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  };
  const [duplicateReady,setDuplicateReady]=useState(false);
  const [duplicateError,setDuplicateError]=useState('');
  const [duplicateSource,setDuplicateSource]=useState('');
  const [copyOptions,setCopyOptions]=useState({image:true,descriptions:true,labor:true,instructions:true,accessories:true});
  const [duplicateAccessories,setDuplicateAccessories]=useState<any[]>([]);
  const duplicateModelRef=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(duplicateReady)duplicateModelRef.current?.select();},[duplicateReady]);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});


  // Dropdown options
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [manufacturers, setManufacturers] = useState<Manufacturer[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [laborPhases, setLaborPhases] = useState<LaborPhase[]>([]);
  const [colors, setColors] = useState<Color[]>([]);

  // Add new item states
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [showNewSubcategory, setShowNewSubcategory] = useState(false);
  const [showNewManufacturer, setShowNewManufacturer] = useState(false);
  const [showNewVendor, setShowNewVendor] = useState(false);
  const [showNewColor, setShowNewColor] = useState(false);
  const [newItemName, setNewItemName] = useState('');

  // Company settings
  const [globalMinMargin, setGlobalMinMargin] = useState(0);
  const [enforceMinPricing, setEnforceMinPricing] = useState(false);
  const [laborRate, setLaborRate] = useState(100);

  // Image handling
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [photoEditorOpen, setPhotoEditorOpen] = useState(false);
  const imageSectionRef = useRef<HTMLDivElement>(null);
  const [showMissingImagePrompt, setShowMissingImagePrompt] = useState(false);
  const [suggestedPhotos, setSuggestedPhotos] = useState<SuggestedPhoto[]>([]);
  const [suggestedPhotoIndex, setSuggestedPhotoIndex] = useState(0);
  const [searchingPhotos, setSearchingPhotos] = useState(false);
  const [photoSearchMessage, setPhotoSearchMessage] = useState('');

  // Auto-save key (needed early for scroll position tracking)
  const autoSaveKey = productId ? `product_edit_${productId}` : duplicateFromId ? `product_duplicate_${duplicateFromId}` : 'product_new';

  // Scroll position tracking
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollPositionKey = `product_form_scroll_${autoSaveKey}`;

  // Track when user is manually editing price
  const [isEditingPrice, setIsEditingPrice] = useState(false);

  // Track if user has manually set a custom price (prevents auto-calculation from overwriting it)
  const [userHasSetCustomPrice, setUserHasSetCustomPrice] = useState(false);

  // Track if user has manually edited SKU (to avoid overwriting their custom value)
  const [skuManuallyEdited, setSkuManuallyEdited] = useState(false);

  // Add from Web state
  const [productUrl, setProductUrl] = useState('');
  const [aiImportOpen, setAiImportOpen] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [extractSuccess, setExtractSuccess] = useState(false);

  // Track if there's saved draft data
  const [hasSavedDraft, setHasSavedDraft] = useState(false);

  // Default Tasks for this product (catalog_item_default_tasks)
  const [defaultTasks, setDefaultTasks] = useState<Array<{
    id: string | null;
    title: string;
    description: string;
    labor_phase_id: string | null;
    sort_order: number;
  }>>([]);
  const [showAddDefaultTask, setShowAddDefaultTask] = useState(false);
  const [newDefaultTaskTitle, setNewDefaultTaskTitle] = useState('');
  const [newDefaultTaskDesc, setNewDefaultTaskDesc] = useState('');
  const [newDefaultTaskPhase, setNewDefaultTaskPhase] = useState('');

  const [formData, setFormData] = useState({
    is_discontinued: false,
    is_active: true,
    cable_prefix: '',
    // Basic Info
    manufacturer_id: '',
    manufacturer_model_number: '',
    item_color: '',
    sku: '',
    category_id: '',
    subcategory_id: '',
    default_qty: 1,
    unit: 'ea',
    image_url: '',
    product_link: '',

    // Pricing
    pricing_mode: 'fixed' as VendorPricingMode,
    vendor_retail_price: null as number | null,
    cost: 0,
    margin_percent: 50,
    our_price: 0,
    minimum_price: 0,
    minimum_margin: 0,
    enforce_minimum: false,

    // Inventory & Labor
    inventory_type: 'non-inventory' as 'inventory' | 'non-inventory' | 'labor',
    item_type: 'material' as 'material' | 'labor',
    is_taxable: true,
    default_vendor_id: '',
    labor_phase_id: '',
    additional_labor_phases: [] as AdditionalLaborPhase[],
    default_labor_hours: 0,
    labor_cost: 0,

    // Descriptions
    sales_description: '',
    purchase_description: '',
    default_install_task: '',

    // Resources
    manufacturer_url: '',
    supplier_url: '',
    datasheet_url: '',
    installation_video_url: ''
  });

  const selectedManufacturerName = manufacturers.find(m => m.id === formData.manufacturer_id)?.name;
  useEffect(() => {
    if (productId || duplicateFromId || formData.item_type !== 'material' || formData.image_url ||
      !selectedManufacturerName || formData.manufacturer_model_number.trim().length < 3) {
      setSuggestedPhotos([]);
      setSuggestedPhotoIndex(0);
      setSearchingPhotos(false);
      setPhotoSearchMessage('');
      return;
    }
    let cancelled = false;
    setSuggestedPhotos([]);
    setSuggestedPhotoIndex(0);
    setPhotoSearchMessage('');
    const timer = window.setTimeout(async () => {
      setSearchingPhotos(true);
      const { data, error } = await supabase.functions.invoke('suggest-product-images', {
        body: { manufacturer: selectedManufacturerName, model: formData.manufacturer_model_number.trim() },
      });
      if (cancelled) return;
      setSearchingPhotos(false);
      if (error || data?.error) setPhotoSearchMessage('Photo suggestions are unavailable. Search, paste, or upload a photo.');
      else if (data?.unavailable) setPhotoSearchMessage('Photo suggestions are not configured. Search, paste, or upload a photo.');
      else {
        const photos = Array.isArray(data?.images) ? data.images as SuggestedPhoto[] : [];
        setSuggestedPhotos(photos);
        if (!photos.length) setPhotoSearchMessage('No matching photos found. Search, paste, or upload a photo.');
      }
    }, 700);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [productId, duplicateFromId, formData.item_type, formData.image_url, formData.manufacturer_model_number, selectedManufacturerName]);

  // Auto-save hook
  const { restoreSavedData, clearSavedData } = useAutoSave({
    key: autoSaveKey,
    data: formData,
    enabled: !duplicateFromId // Never restore stale duplicate identities
  });

  useEffect(() => {
    // Clean up old localStorage keys that might have invalid data
    const keysToCheck = ['product_new', 'product_edit_'];
    Object.keys(localStorage).forEach(key => {
      if (keysToCheck.some(prefix => key.includes(prefix))) {
        try {
          const data = JSON.parse(localStorage.getItem(key) || '{}');
          // If it has item_name, it's old data - remove it
          if (data.item_name !== undefined) {
            localStorage.removeItem(key);
            console.log('Cleaned up old product data:', key);
          }
        } catch (e) {
          // Invalid JSON, remove it
          localStorage.removeItem(key);
        }
      }
    });

    loadOptions();
    loadCompanySettings();

    const initializeForm = async () => {
      if (productId) {
        await loadProduct();
        setSkuManuallyEdited(true); // Editing existing product - don't auto-populate SKU
        // After loading, check if there's newer auto-saved data
        const savedData = restoreSavedData();
        if (savedData) {
          const { item_name, ...validData } = savedData as any;
          setFormData(prev => ({ ...prev, ...validData }));
          setHasSavedDraft(true);
          // If restored data has a price, mark it as custom to prevent auto-calculation
          if (validData.our_price && validData.our_price > 0) {
            setUserHasSetCustomPrice(true);
          }
        }
      } else if (duplicateFromId) {
        if (!profile?.organization_id) return;
        await loadProductForDuplication();
        // For duplication, we cleared the SKU, so don't mark as manually edited
      } else {
        // Auto-restore saved data on mount (new product)
        const savedData = restoreSavedData();
        if (savedData) {
          const { item_name, ...validData } = savedData as any;
          setFormData(prev => ({ ...prev, ...validData }));
          setHasSavedDraft(true);
          // If restored data has a SKU, mark as manually edited to preserve it
          if (validData.sku) {
            setSkuManuallyEdited(true);
          }
          // If restored data has a price, mark it as custom to prevent auto-calculation
          if (validData.our_price && validData.our_price > 0) {
            setUserHasSetCustomPrice(true);
          }
        }
      }
    };

    initializeForm();
  }, [productId, duplicateFromId, profile?.organization_id]);

  // Prevent body scrolling when modal is open (mobile fix)
  useEffect(() => {
    // Store original body overflow style
    const originalStyle = document.body.style.overflow;
    const originalTouchAction = document.body.style.touchAction;

    // Prevent body scrolling
    document.body.style.overflow = 'hidden';
    document.body.style.touchAction = 'none';

    // Restore on cleanup
    return () => {
      document.body.style.overflow = originalStyle;
      document.body.style.touchAction = originalTouchAction;
    };
  }, []);

  // Restore scroll position on mount
  useEffect(() => {
    const savedScrollPosition = localStorage.getItem(scrollPositionKey);
    if (savedScrollPosition && scrollContainerRef.current) {
      // Use requestAnimationFrame to ensure the DOM is ready
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = parseInt(savedScrollPosition, 10);
        }
      });
    }
  }, [scrollPositionKey]);

  // Save scroll position whenever it changes
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleScroll = () => {
      localStorage.setItem(scrollPositionKey, container.scrollTop.toString());
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
    };
  }, [scrollPositionKey]);

  // Auto-populate ordering SKU from internal Model / Alias (unless user has manually edited it)
  useEffect(() => {
    // Only auto-populate if:
    // 1. User hasn't manually edited the SKU
    // 2. There's a model number to copy
    // 3. We're not in edit mode (productId exists means we're editing)
    if (!skuManuallyEdited && formData.manufacturer_model_number && !productId) {
      setFormData(prev => ({ ...prev, sku: formData.manufacturer_model_number }));
    }
  }, [formData.manufacturer_model_number, skuManuallyEdited, productId]);

  // Track the last user-edited field to prevent circular updates
  const [lastEditedField, setLastEditedField] = React.useState<'price' | 'margin' | 'cost' | null>(null);

  // Explicit pricing mode controls whether cost or MSRP can affect selling price.
  useEffect(() => {
    if (isEditingPrice || userHasSetCustomPrice || lastEditedField === null) return;
    const result = resolveVendorSellingPrice({ mode: formData.pricing_mode,
      currentSellingPrice: formData.our_price, dealerCost: formData.cost,
      retailPrice: formData.vendor_retail_price, targetMarginPercent: formData.margin_percent });
    if (result.changed) setFormData(prev => ({ ...prev, our_price: result.sellingPrice }));
  }, [formData.pricing_mode, formData.cost, formData.vendor_retail_price, formData.margin_percent, isEditingPrice, lastEditedField, userHasSetCustomPrice]);

  // Recalculate margin when price is manually changed
  const handlePriceChange = (newPrice: number) => {
    // Mark that user has manually set a custom price - this prevents auto-calculation from overwriting it
    setUserHasSetCustomPrice(true);
    setIsEditingPrice(true);
    setLastEditedField('price');

    // Round to exactly 2 decimal places to match database precision
    const roundedPrice = Math.round(newPrice * 100) / 100;
    const updates: any = { our_price: roundedPrice, pricing_mode: 'fixed' };

    // Recalculate margin based on the new price
    if (formData.cost > 0 && roundedPrice > 0) {
      const newMargin = ((roundedPrice - formData.cost) / roundedPrice) * 100;
      updates.margin_percent = Math.round(newMargin * 100) / 100;
    }

    setFormData(prev => ({ ...prev, ...updates }));
  };

  // Format currency for display


  // Parse currency input


  // Calculate labor cost when hours change
  useEffect(() => {
    if (formData.default_labor_hours > 0) {
      const selectedPhase = laborPhases.find(p => p.id === formData.labor_phase_id);
      const rate = selectedPhase?.default_price || laborRate;
      setFormData(prev => ({
        ...prev,
        labor_cost: Number((formData.default_labor_hours * rate).toFixed(2))
      }));
    } else {
      setFormData(prev => ({ ...prev, labor_cost: 0 }));
    }
  }, [formData.default_labor_hours, formData.labor_phase_id, laborPhases, laborRate]);

  // Auto-copy sales description to purchase description
  // Track the last purchase description to know if user manually edited it
  const [lastSalesDescription, setLastSalesDescription] = useState('');
  const [userEditedPurchaseDesc, setUserEditedPurchaseDesc] = useState(false);

  useEffect(() => {
    if (formData.sales_description !== lastSalesDescription) {
      // Sales description changed
      if (!userEditedPurchaseDesc) {
        // Auto-copy to purchase description
        setFormData(prev => ({ ...prev, purchase_description: formData.sales_description }));
      }
      setLastSalesDescription(formData.sales_description);
    }
  }, [formData.sales_description, lastSalesDescription, userEditedPurchaseDesc]);


  // Auto-fill install instructions with "Install {modelname}"
  // Track if user has manually edited the install task
  const [userEditedInstallTask, setUserEditedInstallTask] = useState(false);
  const [lastModelForInstall, setLastModelForInstall] = useState('');

  useEffect(() => {
    if (formData.manufacturer_model_number && formData.manufacturer_model_number !== lastModelForInstall) {
      // Model changed
      if (!userEditedInstallTask) {
        // Auto-update install task
        setFormData(prev => ({
          ...prev,
          default_install_task: `Install ${formData.manufacturer_model_number}`
        }));
      }
      setLastModelForInstall(formData.manufacturer_model_number);
    }
  }, [formData.manufacturer_model_number, userEditedInstallTask, lastModelForInstall]);

  // Filter subcategories by selected category
  const filteredSubcategories = subcategories.filter(
    sub => sub.category_id === formData.category_id
  );

  // Calculate minimum price based on global or product minimum margin
  const effectiveMinMargin = formData.enforce_minimum
    ? formData.minimum_margin
    : (enforceMinPricing ? globalMinMargin : 0);

  const calculatedMinPrice = effectiveMinMargin > 0 && formData.cost > 0
    ? formData.cost / (1 - (effectiveMinMargin / 100))
    : 0;

  async function loadOptions() {
    try {
      const [categoriesRes, subcategoriesRes, manufacturersRes, vendorsRes, laborPhasesRes, colorsRes] = await Promise.all([
        supabase.from('product_categories').select('*').eq('is_active', true).order('sort_order'),
        supabase.from('product_subcategories').select('*').eq('is_active', true).order('sort_order'),
        supabase.from('manufacturers').select('id, name').order('name'),
        supabase.from('vendors').select('id, vendor_name').order('vendor_name'),
        supabase.from('labor_phases').select('id, name, default_price').eq('is_active', true).order('sort_order'),
        supabase.from('product_colors').select('*').eq('is_active', true).order('sort_order')
      ]);

      if (categoriesRes.data) setCategories(categoriesRes.data);
      if (subcategoriesRes.data) setSubcategories(subcategoriesRes.data);
      if (manufacturersRes.data) setManufacturers(manufacturersRes.data);
      if (vendorsRes.data) setVendors(vendorsRes.data);
      if (laborPhasesRes.data) setLaborPhases(laborPhasesRes.data);
      if (colorsRes.data) setColors(colorsRes.data);
    } catch (error) {
      console.error('Error loading options:', error);
    }
  }

  async function loadCompanySettings() {
    try {
      const { data } = await supabase
        .from('company_settings')
        .select('global_minimum_margin, enforce_minimum_pricing, labor_rate_per_hour')
        .single();

      if (data) {
        setGlobalMinMargin(data.global_minimum_margin || 0);
        setEnforceMinPricing(data.enforce_minimum_pricing || false);
        setLaborRate(data.labor_rate_per_hour || 100);
      }
    } catch (error) {
      console.error('Error loading company settings:', error);
    }
  }

  async function loadProduct() {
    if (!productId) return;

    try {
      // Load default tasks for this product
      const { data: tasksData } = await supabase
        .from('catalog_item_default_tasks')
        .select('*')
        .eq('product_id', productId)
        .order('sort_order');
      if (tasksData) {
        setDefaultTasks(tasksData.map(t => ({
          id: t.id,
          title: t.title,
          description: t.description || '',
          labor_phase_id: t.labor_phase_id || null,
          sort_order: t.sort_order ?? 0,
        })));
      }

      const { data, error } = await supabase.from('products').select(`
        id,
        is_discontinued,
        is_active,
        manufacturer_id,
        manufacturer_model_number,
        sku,
        item_color,
        category_id,
        subcategory_id,
        default_qty,
        unit,
        image_url,
        product_link,
        cost,
        margin_percent,
        our_price,
        minimum_price,
        minimum_margin,
        inventory_type,
        item_type,
        is_taxable,
        default_vendor_id,
        labor_phase_id,
        additional_labor_phases,
        default_labor_hours,
        sales_description,
        purchase_description,
        default_install_task,
        manufacturer_url,
        supplier_url,
        datasheet_url,
        installation_video_url,
        cable_prefix
      `).eq('id', productId).single();

      if (error) throw error;
      if (data) {
        setFormData({
          is_discontinued: data.is_discontinued ?? false,
          is_active: data.is_active !== false,
          manufacturer_id: data.manufacturer_id || '',
          manufacturer_model_number: data.manufacturer_model_number || '',
          sku: data.sku || '',
          item_color: data.item_color || '',
          category_id: data.category_id || '',
          subcategory_id: data.subcategory_id || '',
          default_qty: data.default_qty || 1,
          unit: data.unit || 'ea',
          image_url: data.image_url || '',
          product_link: data.product_link || '',
          cost: data.cost || 0,
          pricing_mode: 'fixed' as VendorPricingMode,
          vendor_retail_price: null,
          margin_percent: data.margin_percent ?? 50,
          our_price: data.our_price || 0,
          minimum_price: data.minimum_price || 0,
          minimum_margin: data.minimum_margin || 0,
          enforce_minimum: (data.minimum_margin || 0) > 0,
          inventory_type: data.inventory_type || 'inventory',
          item_type: data.item_type || 'material',
          is_taxable: data.is_taxable !== false,
          cable_prefix: data.cable_prefix || '',
          default_vendor_id: data.default_vendor_id || '',
          labor_phase_id: data.labor_phase_id || '',
          additional_labor_phases: data.additional_labor_phases || [],
          default_labor_hours: data.default_labor_hours || 0,
          labor_cost: 0,
          sales_description: data.sales_description || '',
          purchase_description: data.purchase_description || '',
          default_install_task: data.default_install_task || '',
          manufacturer_url: data.manufacturer_url || '',
          supplier_url: data.supplier_url || '',
          datasheet_url: data.datasheet_url || '',
          installation_video_url: data.installation_video_url || ''
        });
        // If the product already has a price set, mark it as custom to prevent auto-calculation
        if (data.our_price && data.our_price > 0) {
          setUserHasSetCustomPrice(true);
        }
      }
    } catch (error) {
      console.error('Error loading product:', error);
    }
  }

  async function loadProductForDuplication() {
    if (!duplicateFromId) return;

    try {
      const { data, error } = await supabase.from('products').select(`
        id,
        is_discontinued,
        is_active,
        manufacturer_id,
        manufacturer_model_number,
        sku,
        item_color,
        category_id,
        subcategory_id,
        default_qty,
        unit,
        image_url,
        product_link,
        cost,
        margin_percent,
        our_price,
        minimum_price,
        minimum_margin,
        inventory_type,
        item_type,
        is_taxable,
        default_vendor_id,
        labor_phase_id,
        additional_labor_phases,
        default_labor_hours,
        sales_description,
        purchase_description,
        default_install_task,
        manufacturer_url,
        supplier_url,
        datasheet_url,
        installation_video_url,
        cable_prefix
      `).eq('id', duplicateFromId).single();

      if (error) throw error;
      if (data) {
        if (!profile?.organization_id) throw new Error('Dealer context unavailable');
        const [existing,tasks,accessories]=await Promise.all([
          supabase.from('products').select('manufacturer_model_number,sku').eq('organization_id',profile.organization_id).ilike('manufacturer_model_number', (data.manufacturer_model_number || data.sku || 'Product').replace(/[%_]/g, (char: string) => String.fromCharCode(92) + char)+'-COPY%'),
          supabase.from('catalog_item_default_tasks').select('title,description,labor_phase_id,sort_order').eq('product_id',duplicateFromId),
          supabase.from('product_accessories').select('accessory_product_id,quantity,is_default_selected,sort_order,unit_price_override,labor_hours_override,labor_rate_override').eq('parent_product_id',duplicateFromId).eq('organization_id',profile.organization_id)
        ]);
        if(existing.error || tasks.error || accessories.error)throw existing.error || tasks.error || accessories.error;
        const used=new Set((existing.data||[]).flatMap(p=>[p.manufacturer_model_number,p.sku]).filter(Boolean).map(v=>v.toLowerCase()));
        const stem=(data.manufacturer_model_number || data.sku || 'Product')+'-COPY';
        let model=stem;for(let n=2;used.has(model.toLowerCase());n++)model=stem+'-'+n;
        setDuplicateSource(data.manufacturer_model_number || data.sku || 'Product');
        setDefaultTasks((tasks.data||[]).map(t=>({...t,id:null,description:t.description||'',sort_order:t.sort_order??0})));
        setDuplicateAccessories(accessories.data||[]);
        setUserEditedPurchaseDesc(true);
        setUserEditedInstallTask(true);
        const baseData = {
          is_discontinued: false,
          is_active: true,
          manufacturer_id: data.manufacturer_id || '',
          manufacturer_model_number: model,
          sku: model,
          item_color: data.item_color || '',
          category_id: data.category_id || '',
          subcategory_id: data.subcategory_id || '',
          default_qty: data.default_qty || 1,
          unit: data.unit || 'ea',
          image_url: data.image_url || '',
          product_link: data.product_link || '',
          cost: data.cost || 0,
          pricing_mode: 'fixed' as VendorPricingMode,
          vendor_retail_price: null,
          margin_percent: data.margin_percent ?? 50,
          our_price: data.our_price || 0,
          minimum_price: data.minimum_price || 0,
          minimum_margin: data.minimum_margin || 0,
          enforce_minimum: (data.minimum_margin || 0) > 0,
          inventory_type: data.inventory_type || 'non-inventory',
          item_type: data.item_type || 'material',
          is_taxable: data.is_taxable !== false,
          cable_prefix: data.cable_prefix || '',
          default_vendor_id: data.default_vendor_id || '',
          labor_phase_id: data.labor_phase_id || '',
          additional_labor_phases: data.additional_labor_phases || [],
          default_labor_hours: data.default_labor_hours || 0,
          labor_cost: 0,
          sales_description: data.sales_description || '',
          purchase_description: data.purchase_description || '',
          default_install_task: data.default_install_task || '',
          manufacturer_url: data.manufacturer_url || '',
          supplier_url: data.supplier_url || '',
          datasheet_url: data.datasheet_url || '',
          installation_video_url: data.installation_video_url || ''
        };

        setFormData(baseData);
        setDuplicateReady(true);

        // If the duplicated product has a price set, mark it as custom to prevent auto-calculation
        if (data.our_price && data.our_price > 0) {
          setUserHasSetCustomPrice(true);
        }


      }
    } catch (error) {
      console.error('Error loading product for duplication:', error);
      setDuplicateError('Unable to load the original product: '+ ((error as {message?:string})?.message || 'Unknown error'));
    }
  }

  async function handleAddCategory() {
    if (!newItemName.trim()) return;

    try {
      const { data, error } = await supabase
        .from('product_categories')
        .insert({ name: newItemName, sort_order: categories.length })
        .select()
        .single();

      if (error) throw error;
      if (data) {
        setCategories(prev => [...prev, data]);
        setFormData(prev => ({ ...prev, category_id: data.id }));
        setShowNewCategory(false);
        setNewItemName('');
      }
    } catch (error) {
      console.error('Error adding category:', error);
    }
  }

  async function handleAddSubcategory() {
    if (!newItemName.trim() || !formData.category_id) return;

    try {
      const { data, error } = await supabase
        .from('product_subcategories')
        .insert({
          category_id: formData.category_id,
          name: newItemName,
          sort_order: filteredSubcategories.length
        })
        .select()
        .single();

      if (error) throw error;
      if (data) {
        setSubcategories(prev => [...prev, data]);
        setFormData(prev => ({ ...prev, subcategory_id: data.id }));
        setShowNewSubcategory(false);
        setNewItemName('');
      }
    } catch (error) {
      console.error('Error adding subcategory:', error);
    }
  }

  async function handleAddManufacturer() {
    if (!newItemName.trim()) return;
    const existing = manufacturers.find(m => normalizeBrandName(m.name) === normalizeBrandName(newItemName));
    if (existing) {
      setFormData(prev => ({ ...prev, manufacturer_id: existing.id }));
      setShowNewManufacturer(false);
      setNewItemName('');
      return;
    }

    try {
      const { data, error } = await supabase
        .from('manufacturers')
        .insert({
          name: newItemName.trim().replace(/\s+/g, ' ')
        })
        .select()
        .single();

      if (error) {
        console.error('Error adding manufacturer:', error);
        throw error;
      }

      if (data) {
        setManufacturers(prev => [...prev, data]);
        setFormData(prev => ({ ...prev, manufacturer_id: data.id }));
        setShowNewManufacturer(false);
        setNewItemName('');
      }
    } catch (error: any) {
      console.error('Error adding manufacturer:', error);
      notify(`Failed to add manufacturer: ${error?.message || 'Unknown error'}`, { theme: 'amber', tone: 'error' });
    }
  }

  async function handleAddVendor() {
    if (!newItemName.trim()) return;

    try {
      const { data, error } = await supabase
        .from('vendors')
        .insert({
          vendor_name: newItemName
        })
        .select()
        .single();

      if (error) {
        console.error('Error adding vendor:', error);
        throw error;
      }

      if (data) {
        setVendors(prev => [...prev, data]);
        setFormData(prev => ({ ...prev, default_vendor_id: data.id }));
        setShowNewVendor(false);
        setNewItemName('');
      }
    } catch (error: any) {
      console.error('Error adding vendor:', error);
      notify(`Failed to add vendor: ${error?.message || 'Unknown error'}`, { theme: 'amber', tone: 'error' });
    }
  }

  async function handleAddColor() {
    if (!newItemName.trim()) return;

    try {
      const { data, error } = await supabase
        .from('product_colors')
        .insert({
          name: newItemName,
          sort_order: colors.length,
          is_active: true
        })
        .select()
        .single();

      if (error) throw error;

      if (data) {
        setColors(prev => [...prev, data]);
        setFormData(prev => ({ ...prev, item_color: data.name }));
        setShowNewColor(false);
        setNewItemName('');
      }
    } catch (error: any) {
      console.error('Error adding color:', error);
      notify(`Failed to add color: ${error?.message || 'Unknown error'}`, { theme: 'amber', tone: 'error' });
    }
  }

  function handleImageSearch() {
    if (!formData.manufacturer_id || !formData.manufacturer_model_number) {
      notify('Please select a manufacturer and enter a model number first', { theme: 'amber', tone: 'warning' });
      return;
    }

    const manufacturer = manufacturers.find(m => m.id === formData.manufacturer_id);
    if (!manufacturer) return;

    const searchQuery = `${manufacturer.name} ${formData.manufacturer_model_number}`;
    const googleImageSearchUrl = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(searchQuery)}`;

    // Open Google Image Search in new tab
    window.open(googleImageSearchUrl, '_blank');
  }

  async function uploadImageFile(file: File) {
    setUploadingImage(true);
    try {
      const fileExt = file.name.split('.').pop() || 'png';
      const fileName = `products/${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('product-images')
        .upload(fileName, file);

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from('product-images')
        .getPublicUrl(fileName);

      setFormData(prev => ({ ...prev, image_url: publicUrl }));
    } catch (error) {
      console.error('Error uploading image:', error);
      notify('Failed to upload image', { theme: 'amber', tone: 'error' });
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleImageUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    await uploadImageFile(file);
  }

  // Handle paste events for image upload
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          e.preventDefault();
          const blob = items[i].getAsFile();
          if (blob) {
            await uploadImageFile(blob);
          }
          break;
        }
      }
    };

    document.addEventListener('paste', handlePaste);
    return () => {
      document.removeEventListener('paste', handlePaste);
    };
  }, []);

  function validateForm(): boolean {
    const newErrors: Record<string, string> = {};

    if (!formData.manufacturer_id) newErrors.manufacturer = 'Manufacturer is required';
    if (!formData.manufacturer_model_number) newErrors.model = 'Model number is required';
    if (!formData.sku) newErrors.sku = 'SKU is required';
    if (!formData.category_id) newErrors.category = 'Category is required';
    if ((!duplicateFromId || copyOptions.labor) && !validAdditionalLaborPhases(formData.additional_labor_phases || [], formData.labor_phase_id)) {
      newErrors.labor = 'Select distinct phases and enter positive hours for each additional phase.';
    }
    if (formData.cost < 0) newErrors.cost = 'Cost must be positive';
    if (formData.our_price < 0) newErrors.price = 'Price must be positive';

    if (effectiveMinMargin > 0 && formData.our_price < calculatedMinPrice) {
      newErrors.price = `Price must be at least $${calculatedMinPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${effectiveMinMargin}% margin)`;
    }

    setErrors(newErrors);

    if (Object.keys(newErrors).length > 0) {
      // Fields are split across tabs: reveal the invalid section before
      // attempting to focus or scroll to its first error.
      const firstError = Object.keys(newErrors)[0];
      const errorTab = firstError === 'cost' || firstError === 'price' || firstError === 'labor' ? 'pricing' : 'overview';
      selectEditorTab(errorTab);
      setTimeout(() => {
        const firstErrorEl = scrollContainerRef.current?.querySelector('[data-error-field]');
        firstErrorEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 50);
      return false;
    }
    return true;
  }

  function requestSave() {
    if (extracting || saving) return;
    if (!validateForm()) return;
    if (formData.item_type === 'material' && !formData.image_url.trim()) {
      setShowMissingImagePrompt(true);
      return;
    }
    void handleSave();
  }

  async function handleSave() {
    if (extracting || saving) return;
    if (!validateForm()) return;
    if (duplicateFromId && !duplicateReady) return;
    setSaving(true);
    try {
      // Get category name from category_id
      const selectedCategory = categories.find(c => c.id === formData.category_id);


      if(duplicateFromId){
        const {data:matches,error}=await supabase.from('products').select('id,manufacturer_model_number,sku,manufacturer_id').eq('organization_id',profile!.organization_id).or('manufacturer_model_number.ilike.'+JSON.stringify(formData.manufacturer_model_number.trim())+',sku.ilike.'+JSON.stringify(formData.sku.trim()));
        if(error)throw error;
        if((matches||[]).some(p=>p.sku?.toLowerCase()===formData.sku.trim().toLowerCase() || (p.manufacturer_id===formData.manufacturer_id && p.manufacturer_model_number?.toLowerCase()===formData.manufacturer_model_number.trim().toLowerCase())))throw new Error('Model or ordering SKU already exists. Choose a unique value.');
      }
      const productData = {
        is_discontinued: formData.is_discontinued,
        is_active: formData.is_active,
        manufacturer_id: formData.manufacturer_id || null,
        manufacturer_model_number: formData.manufacturer_model_number,
        item_color: formData.item_color || null,
        sku: formData.sku,
        category_id: formData.category_id || null,
        category: selectedCategory?.name || null,
        subcategory_id: formData.subcategory_id || null,
        default_qty: formData.default_qty,
        unit: formData.unit,
        image_url: formData.image_url || null,
        product_link: formData.product_link || null,
        cost: formData.cost,
        margin_percent: formData.margin_percent,
        our_price: formData.our_price,
        minimum_price: formData.enforce_minimum ? calculatedMinPrice : null,
        minimum_margin: formData.enforce_minimum ? formData.minimum_margin : null,
        inventory_type: formData.inventory_type,
        item_type: formData.item_type,
        is_taxable: formData.is_taxable,
        cable_prefix: formData.cable_prefix || null,
        default_vendor_id: formData.default_vendor_id || null,
        labor_phase_id: formData.labor_phase_id || null,
        additional_labor_phases: formData.additional_labor_phases || [],
        default_labor_hours: formData.default_labor_hours,
        sales_description: formData.sales_description || null,
        purchase_description: formData.purchase_description || null,
        default_install_task: formData.default_install_task || null,
        manufacturer_url: formData.manufacturer_url || null,
        supplier_url: formData.supplier_url || null,
        datasheet_url: formData.datasheet_url || null,
        installation_video_url: formData.installation_video_url || null,
        // Legacy compatibility
        name: formData.manufacturer_model_number,
        description: formData.sales_description || null,
        unit_price: formData.our_price,
        updated_at: new Date().toISOString()
      };


      if(duplicateFromId){
        if(!copyOptions.image)productData.image_url=null;
        if(!copyOptions.descriptions){productData.sales_description=null;productData.purchase_description=null;productData.description=null;}
        if(!copyOptions.labor){productData.default_labor_hours=0;productData.labor_phase_id=null;productData.additional_labor_phases=[];}
        if(!copyOptions.instructions){productData.default_install_task=null;productData.installation_video_url=null;}
      }
      console.log('=== SAVING PRODUCT ===');
      console.log('Product ID:', productId);
      console.log('Product Data:', JSON.stringify(productData, null, 2));
      console.log('Product Data Keys:', Object.keys(productData));

      let savedProductId = productId;
      let savedData: any = null;

      if (productId) {
        const { data, error } = await supabase
          .from('products')
          .update(productData)
          .eq('id', productId)
          .select();

        console.log('Update result:', { data, error });
        if (error) {
          console.error('UPDATE ERROR:', {
            message: error.message,
            details: error.details,
            hint: error.hint,
            code: error.code
          });
          throw error;
        }
        savedData = data;
      } else {
        const dataToInsert = { ...productData, created_at: new Date().toISOString() };
        console.log('Inserting data:', JSON.stringify(dataToInsert, null, 2));
        console.log('Insert data keys:', Object.keys(dataToInsert));

        const { data, error } = await supabase
          .from('products')
          .insert(dataToInsert)
          .select();

        console.log('Insert result:', { data, error });
        if (error) {
          console.error('INSERT ERROR DETAILS:', {
            message: error.message,
            details: error.details,
            hint: error.hint,
            code: error.code
          });
          throw error;
        }
        savedData = data;
        if (data && data.length > 0) {
          savedProductId = data[0].id;
        }
      }

      clearSavedData(); // Clear auto-saved data on successful save
      setHasSavedDraft(false); // Clear draft indicator
      localStorage.removeItem(scrollPositionKey); // Clear scroll position on successful save

      // Save default tasks for this product
      if (savedProductId) {
        if(!duplicateFromId || copyOptions.instructions)await saveDefaultTasks(savedProductId);
        if(duplicateFromId && copyOptions.accessories && duplicateAccessories.length){
          const {error}=await supabase.from('product_accessories').insert(duplicateAccessories.map(a=>({...a,parent_product_id:savedProductId,organization_id:profile!.organization_id})));
          if(error)notify('Product created, but accessories could not be copied: '+error.message,{theme:'amber',tone:'error'});
        }
      }

      async function saveDefaultTasks(prodId: string) {
        try {
          // Delete tasks that were removed
          const existingIds = defaultTasks.filter(t => t.id).map(t => t.id);
          if (existingIds.length > 0) {
            await supabase
              .from('catalog_item_default_tasks')
              .delete()
              .eq('product_id', prodId)
              .not('id', 'in', `(${existingIds.map(id => `'${id}'`).join(',')})`);
          } else {
            // All were deleted
            await supabase
              .from('catalog_item_default_tasks')
              .delete()
              .eq('product_id', prodId);
          }

          // Upsert remaining tasks
          for (const task of defaultTasks) {
            if (task.id) {
              await supabase
                .from('catalog_item_default_tasks')
                .update({
                  title: task.title,
                  description: task.description || null,
                  labor_phase_id: task.labor_phase_id || null,
                  sort_order: task.sort_order,
                })
                .eq('id', task.id);
            } else {
              await supabase
                .from('catalog_item_default_tasks')
                .insert({
                  product_id: prodId,
                  title: task.title,
                  description: task.description || null,
                  labor_phase_id: task.labor_phase_id || null,
                  sort_order: task.sort_order,
                });
            }
          }
        } catch (error) {
          console.error('Error saving default tasks:', error);
        }
      }

      // Show success message
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);

      // Return the saved product data
      if (savedData && savedData.length > 0) {
        onSave(savedData[0]);
      } else {
        onSave();
      }
      // Don't close - let parent decide what to do
      // onClose();
    } catch (error: any) {
      console.error('Error saving product:', error);
      const errorMessage = error?.message || error?.error_description || 'Unknown error';
      if(duplicateFromId)setDuplicateError(errorMessage);
      notify(`Failed to save product: ${errorMessage}`, { theme: 'amber', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function handleExtractFromWeb() {
    if (extracting || saving) return;
    if (!productUrl.trim()) {
      setExtractError('Please enter a product URL');
      return;
    }

    setExtracting(true);
    setExtractError('');
    // Preserve the previous review state if a subsequent import fails.

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session?.access_token) {
        setExtractError('Your session has expired. Sign in again to import a product.');
        return;
      }

      const { data, error } = await supabase.functions.invoke('extract-product-from-url', {
        headers: { Authorization: 'Bearer ' + session.access_token },
        body: { url: productUrl.trim() },
      });

      if (error) {
        const response = error.context;
        const failure = response instanceof Response ? await response.clone().json().catch(() => null) : null;
        if (response?.status === 401 || failure?.code === 'session_required' || failure?.error === 'Unauthorized') {
          setExtractError('MyJobView could not verify your session. Sign in again and retry the import.');
        } else if (response?.status === 403) {
          setExtractError('Your account does not have access to product import.');
        } else if (failure?.code === 'invalid_url') {
          setExtractError('Enter a valid public product webpage URL.');
        } else if (failure?.code === 'page_unavailable') {
          setExtractError('MyJobView could not read this vendor page. Try a public product page or enter the details manually.');
        } else if (response?.status === 429) {
          setExtractError('Product import is temporarily rate limited. Wait a moment and try again.');
        } else if (failure?.code === 'import_unavailable') {
          setExtractError('Product import is unavailable for this account. Ask your administrator to check the AI integration.');
        } else {
          setExtractError('Product import is temporarily unavailable. Try again or enter the details manually.');
        }
        return;
      }

      if (data?.error) {
        throw new Error(data.error);
      }

      const extractedData = data?.data;
      if (!extractedData || ![extractedData.manufacturer_model_number, extractedData.sales_description, extractedData.purchase_description, extractedData.specifications].some(value => typeof value === 'string' && value.trim())) {
        throw new Error('No identifiable product information found');
      }

      // Populate form with extracted data
      const updates: any = {};

      if (extractedData.manufacturer_model_number) {
        updates.manufacturer_model_number = extractedData.manufacturer_model_number;
      }

      if (extractedData.sales_description) {
        updates.sales_description = extractedData.sales_description;
      }

      if (extractedData.purchase_description) {
        updates.purchase_description = extractedData.purchase_description;
      }

      if (extractedData.specifications) {
        // Append specifications to purchase description if not already there
        if (updates.purchase_description) {
          updates.purchase_description += '\n\n' + extractedData.specifications;
        } else if (formData.purchase_description) {
          updates.purchase_description = formData.purchase_description + '\n\n' + extractedData.specifications;
        } else {
          updates.purchase_description = extractedData.specifications;
        }
      }

      // The extraction endpoint only returns prices supported by source evidence.
      if (typeof extractedData.cost === 'number' && Number.isFinite(extractedData.cost) && extractedData.cost > 0) {
        updates.cost = extractedData.cost;
      }
      const retail = extractedData.list_price ?? extractedData.our_price;
      if (typeof retail === 'number' && Number.isFinite(retail) && retail > 0) {
        updates.vendor_retail_price = retail;
        updates.our_price = retail;
        updates.pricing_mode = 'fixed';
        setUserHasSetCustomPrice(true);
        setLastEditedField('price');
      }

      if (extractedData.image_url) {
        updates.image_url = extractedData.image_url;
      }

      // Preserve the actual source supplied by the user, not an AI-generated URL.
      updates.product_link = productUrl.trim();

      // Match existing catalog records only when the normalized name is unique.
      const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      const uniqueMatch = <T,>(items: T[], name: unknown, getName: (item: T) => string): T | undefined => {
        if (typeof name !== 'string' || !normalize(name)) return;
        const matches = items.filter(item => normalize(getName(item)) === normalize(name));
        return matches.length === 1 ? matches[0] : undefined;
      };
      const manufacturer = uniqueMatch(manufacturers, extractedData.manufacturer_name, m => m.name);
      if (manufacturer) updates.manufacturer_id = manufacturer.id;
      const vendor = uniqueMatch(vendors, extractedData.vendor_name, v => v.vendor_name);
      if (vendor) updates.default_vendor_id = vendor.id;
      if (extractedData.vendor_sku && vendor) {
        updates.sku = extractedData.vendor_sku;
        setSkuManuallyEdited(true);
      } else if (!formData.sku && extractedData.manufacturer_model_number) {
        updates.sku = extractedData.manufacturer_model_number;
      }
      if (extractedData.item_color) updates.item_color = extractedData.item_color;
      const category = uniqueMatch(categories, extractedData.category, c => c.name);
      if (category) {
        updates.category_id = category.id;
        if (category.id !== formData.category_id) updates.subcategory_id = '';
        const subcategory = uniqueMatch(subcategories.filter(s => s.category_id === category.id), extractedData.subcategory, s => s.name);
        if (subcategory) updates.subcategory_id = subcategory.id;
      }

      setFormData(prev => {
        const next = { ...prev, ...updates };
        if (updates.cost !== undefined || updates.our_price !== undefined) {
          next.margin_percent = next.our_price > 0
            ? Math.round(((next.our_price - next.cost) / next.our_price) * 10000) / 100
            : 0;
        }
        return next;
      });
      setExtractSuccess(true);
      setAiImportOpen(false);
      setExtractError('');

      // Keep the review visible until the user finishes editing.

    } catch (error: any) {
      console.error('Error extracting product:', error);
      setExtractError('Unable to read this webpage. Try another product URL or enter the product information manually.');
    } finally {
      setExtracting(false);
    }
  }

  const importReviewFields = [["manufacturer_id","overview"],["manufacturer_model_number","overview"],["sku","overview"],["category_id","overview"],["image_url","overview"],["cost","pricing"],["our_price","pricing"],["default_vendor_id","overview"],["sales_description","details"],["purchase_description","details"]] as const;
  const needsImportReview = (field: typeof importReviewFields[number][0]) => {
    if (!extractSuccess || (field === 'image_url' && formData.item_type !== 'material')) return false;
    const value = formData[field];
    return typeof value === 'string' ? !value.trim() : !value;
  };
  const importReviewCount = (tab: string) => importReviewFields.filter(([field, section]) => section === tab && needsImportReview(field)).length;
  function handleClose() {
    // Keep auto-saved data so user can resume later
    // Data will only be cleared on successful save
    onClose();
  }


  if(duplicateFromId) return (
    <div className="product-form-controls fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="duplicate-title" className="w-full max-w-2xl max-h-[calc(100dvh-1rem)] rounded-xl bg-white text-gray-900 shadow-xl flex flex-col overflow-hidden">
        <header className="flex items-center justify-between border-b px-4 py-3 shrink-0"><h2 id="duplicate-title" className="font-semibold text-lg">Duplicate Product</h2><button aria-label="Close duplicate product" disabled={saving} onClick={onClose}><X size={20}/></button></header>
        <div className="overflow-y-auto min-h-0 px-4 py-3 space-y-3">
          <p className="text-sm text-gray-500">Duplicating from <strong className="text-gray-900">{selectedManufacturerName} {duplicateSource}</strong></p>
          {!duplicateReady ? <p role="status">{duplicateError || 'Loading original product…'}</p> : <>
          <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2 sm:gap-3 text-sm">
            <label>Brand / Manufacturer<select className="block w-full border rounded p-2" value={formData.manufacturer_id} onChange={e=>setFormData(p=>({...p,manufacturer_id:e.target.value}))}>{manufacturers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <label>New Model / Alias *<input ref={duplicateModelRef} className="block w-full border rounded p-2" value={formData.manufacturer_model_number} onChange={e=>setFormData(p=>({...p,manufacturer_model_number:e.target.value,...(!skuManuallyEdited?{sku:e.target.value}:{})}))}/></label>
            <label>Ordering SKU *<input className="block w-full border rounded p-2" value={formData.sku} onChange={e=>{setSkuManuallyEdited(true);setFormData(p=>({...p,sku:e.target.value}));}}/></label>
            <label>Color / Finish<input className="block w-full border rounded p-2" value={formData.item_color} onChange={e=>setFormData(p=>({...p,item_color:e.target.value}))}/></label>
            <label>Dealer Cost<input type="number" min="0" step=".01" className="block w-full border rounded p-2" value={formData.cost} onChange={e=>setFormData(p=>({...p,cost:Number(e.target.value)}))}/></label>
            <label>Selling Price<input type="number" min="0" step=".01" className="block w-full border rounded p-2" value={formData.our_price} onChange={e=>{setUserHasSetCustomPrice(true);setFormData(p=>({...p,our_price:Number(e.target.value),pricing_mode:'fixed'}));}}/></label>
          </div>
          <fieldset className="border-t pt-2"><legend className="text-sm font-semibold">Copy from original product</legend><div className="grid grid-cols-2 gap-2 text-sm">{([['image','Product image'],['descriptions','Descriptions'],['labor','Labor settings'],['instructions','Instructions & tasks'],['accessories','Accessories']] as const).map(([key,label])=><label key={key} className="flex items-center gap-2"><input type="checkbox" checked={copyOptions[key]} onChange={e=>setCopyOptions(p=>({...p,[key]:e.target.checked}))}/>{label}</label>)}<span className="text-gray-500">Category & vendor inherited</span></div></fieldset>
          <p className="text-xs text-gray-500">Inventory quantities, transaction history and vendor API connections are not copied. Original product remains unchanged.</p>
          {duplicateError && <p role="alert" className="text-sm text-red-600">{duplicateError}</p>}
          {Object.values(errors).map(message=><p key={message} role="alert" className="text-xs text-red-600">{message}</p>)}
          </>}
        </div>
        <footer className="border-t px-4 py-3 flex justify-end gap-2 shrink-0"><button disabled={saving} onClick={onClose} className="border rounded px-4 py-2">Cancel</button><button disabled={saving||!duplicateReady} onClick={()=>{setDuplicateError('');void handleSave();}} className="bg-blue-600 text-white rounded px-4 py-2 disabled:opacity-50">{saving?'Creating…':'Create Product'}</button></footer>
      </div>
    </div>
  );

  return (
    <div className="product-form-controls fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-0 sm:p-4 overflow-hidden">
      <div
        role="dialog" aria-modal="true" aria-labelledby="product-form-title"
        className="bg-white text-gray-900 rounded-none sm:rounded-xl shadow-2xl max-w-5xl w-full h-[100dvh] sm:h-[calc(100dvh-2rem)] flex flex-col min-h-0 overflow-hidden"
      >
        <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-gray-200 grid grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h2 id="product-form-title" className="text-lg font-semibold text-gray-900">
                {readOnly ? 'Product Details' : productId ? 'Product Details · Editing' : 'New Product'}
              </h2>
              {hasSavedDraft && !readOnly && (
                <span className="px-2 py-1 text-xs font-medium bg-green-100 text-green-700 rounded-full">
                  Draft Restored
                </span>
              )}
            </div>
          </div>
          <nav aria-label="Product editor sections" className="col-span-full order-last w-full min-w-0 lg:col-span-1 lg:w-auto lg:order-none flex flex-wrap gap-1 bg-gray-100 p-1 rounded-xl">
            {(['overview', 'pricing', 'details', 'instructions', 'accessories'] as const).filter(tab => !isNewProduct || tab !== 'pricing').map(tab => {
              const reviewCount = importReviewCount(tab) + (isNewProduct && tab === 'overview' ? importReviewCount('pricing') : 0);
              return (
                <button key={tab} type="button" onClick={() => selectEditorTab(tab)}
                  aria-current={editorTab === tab ? 'page' : undefined}
                  className={`min-w-0 rounded-lg px-2 sm:px-3 py-2 text-xs font-medium ${editorTab === tab ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>
                  {{ overview: 'Overview', pricing: 'Pricing & Labor', details: 'Details', instructions: 'Instructions & Tasks', accessories: 'Accessories' }[tab]}
                  {reviewCount > 0 && <span className="ml-1 rounded bg-amber-100 px-1.5 text-amber-900" aria-label={`${reviewCount} fields need review`}>{reviewCount}</span>}
                </button>
              );
            })}
          </nav>
          <div className="flex items-center gap-1">
            {!readOnly && productId && <div className="flex gap-2 text-xs">{onDuplicate && <button type="button" onClick={onDuplicate} className="rounded border px-3 py-2">Duplicate</button>}{onDelete && <button type="button" onClick={onDelete} className="rounded border px-3 py-2 text-red-700">Delete</button>}</div>}
            {!readOnly && !productId && <button type="button" aria-label="AI product assistant" aria-expanded={aiImportOpen} title="Import with AI" onClick={() => setAiImportOpen(open => !open)} className="rounded-lg p-2 text-blue-600 hover:bg-blue-50"><Sparkles className="w-5 h-5" /></button>}
            <button onClick={handleClose} aria-label="Close product form" className="p-2 sm:p-3 shrink-0 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg">
              <X className="w-4 h-4" />
            </button>
          </div>
          {extractSuccess && <span role="status" className="sr-only">Product imported. Review highlighted fields.</span>}
          {/* ADD FROM WEB */}
          {!readOnly && !productId && aiImportOpen && (
            <div className="z-10 col-span-full order-last w-full sm:max-w-md justify-self-end rounded-lg border border-gray-200 bg-white p-2">
              <div className="flex items-center gap-2">
                <input type="url" aria-label="Product webpage URL" value={productUrl}
                  onChange={e => { setProductUrl(e.target.value); setExtractError(''); }}
                  placeholder="Paste product URL..."
                  className="flex-1 min-w-0 h-10 px-3 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
                  disabled={extracting} />
                <button type="button" onClick={handleExtractFromWeb}
                  aria-label={extracting ? "Importing product" : "Import with AI"} title="Import with AI"
                  aria-busy={extracting} disabled={extracting || saving || !productUrl.trim()}
                  className="h-10 w-10 shrink-0 flex items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed">
                  {extracting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5" />}
                </button>
              </div>
              {extractError && <p role="alert" className="mt-1 text-xs text-red-700">{extractError}</p>}
            </div>
          )}

        </div>



        <div ref={scrollContainerRef} role="tabpanel" aria-label={`${editorTab} product fields`} className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] touch-pan-y p-2 sm:p-3 bg-gray-50/50 grid grid-cols-1 lg:grid-cols-2 gap-2 items-start content-start">
          {editorTab === 'overview' && (<React.Fragment>
          <div className="lg:col-span-2">
            <ProductOverviewIdentity
              photo={
                <div ref={imageSectionRef}>
                  <button type="button" aria-expanded={photoEditorOpen} onClick={() => setPhotoEditorOpen(open => !open)}
                    className={`block w-full rounded-lg text-xs font-medium text-blue-600 hover:underline focus-visible:ring-2 focus-visible:ring-blue-500 ${needsImportReview("image_url") ? "ring-2 ring-amber-400" : ""}`}>
                    <ProductOverviewPhoto src={formData.image_url} alt="" />
                    <span className="flex min-h-9 items-center justify-center">{formData.image_url ? 'Edit photo' : 'Add photo'}</span>
                  </button>
                </div>
              }
              photoEditor={photoEditorOpen ? (
              <div className="space-y-2">
                {searchingPhotos && <p className="text-xs text-gray-600 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />Finding photos for this make and model…</p>}
                {!searchingPhotos && photoSearchMessage && <p className="text-xs text-gray-600">{photoSearchMessage}</p>}
                {suggestedPhotos.length > 0 && !formData.image_url && (() => {
                  const photo = suggestedPhotos[suggestedPhotoIndex];
                  return <div className="flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 p-3">
                    <img src={photo.url} alt="Suggested product photo" className="w-20 h-20 rounded bg-white object-contain"
                      onError={() => { setSuggestedPhotos(current => current.filter(item => item.url !== photo.url)); setSuggestedPhotoIndex(0); }} />
                    <div className="flex-1 min-w-[140px]">
                      <p className="text-xs font-medium text-blue-900">Suggested photo {suggestedPhotoIndex + 1} of {suggestedPhotos.length}</p>
                      <p className="text-xs text-gray-700 line-clamp-2">{photo.description || 'Verify the model before using this image.'}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" aria-label="Previous suggested photo" disabled={suggestedPhotos.length < 2}
                        onClick={() => setSuggestedPhotoIndex(index => (index - 1 + suggestedPhotos.length) % suggestedPhotos.length)}
                        className="rounded p-1 hover:bg-blue-100 disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                      <button type="button" aria-label="Next suggested photo" disabled={suggestedPhotos.length < 2}
                        onClick={() => setSuggestedPhotoIndex(index => (index + 1) % suggestedPhotos.length)}
                        className="rounded p-1 hover:bg-blue-100 disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
                    </div>
                    <button type="button" onClick={() => setFormData(prev => ({ ...prev, image_url: photo.url }))}
                      className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700">Use photo</button>
                  </div>;
                })()}
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleImageSearch}
                    disabled={!formData.manufacturer_id || !formData.manufacturer_model_number}
                    className="flex-1 min-w-0 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 flex items-center justify-center gap-2"
                  >
                    <Search className="w-4 h-4" />
                    Search
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingImage}
                    className="flex-1 min-w-0 px-2.5 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 flex items-center justify-center gap-2"
                  >
                    <Upload className="w-4 h-4" />
                    {uploadingImage ? 'Uploading...' : 'Upload'}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </div>
                <input
                  type="url"
                  value={formData.image_url}
                  onChange={(e) => setFormData(prev => ({ ...prev, image_url: e.target.value }))}
                  aria-label="Product image URL"
                  placeholder="Or paste image URL here"
                  className={`w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 text-sm ${needsImportReview("image_url") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                />
                {formData.image_url && <button type="button" className="text-sm text-red-600" onClick={() => setFormData(prev => ({ ...prev, image_url: '' }))}>Remove photo</button>}
              </div>
              ) : undefined}
            >
            {/* Manufacturer */}
            <div>
              <label htmlFor="product-overview-manufacturer_id" className="block text-xs font-medium text-gray-600 mb-1">
                Manufacturer <span className="text-red-500">*</span>
              </label>
              {showNewManufacturer ? (
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    className="flex-1 min-w-0 basis-20 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="Enter manufacturer name"
                    autoFocus
                  />
                  <button
                    onClick={handleAddManufacturer}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Add
                  </button>
                  <button
                    onClick={() => {
                      setShowNewManufacturer(false);
                      setNewItemName('');
                    }}
                    className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <select
                    id="product-overview-manufacturer_id"
                    value={formData.manufacturer_id}
                    onChange={(e) => setFormData(prev => ({ ...prev, manufacturer_id: e.target.value }))}
                    className={`flex-1 min-w-0 px-2.5 py-1.5 text-base sm:text-sm border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                      errors.manufacturer ? 'border-red-500' : 'border-gray-300'
                    } ${needsImportReview("manufacturer_id") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                  >
                    <option value="">Select Manufacturer</option>
                    {manufacturers.map(m => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => setShowNewManufacturer(true)}
                    className="px-2.5 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    New
                  </button>
                </div>
              )}
              {errors.manufacturer && (
                <p className="text-sm text-red-600 mt-1" data-error-field="manufacturer">{errors.manufacturer}</p>
              )}
            </div>

            {/* Model Number */}
            <div>
              <label htmlFor="product-overview-manufacturer_model_number" className="block text-xs font-medium text-gray-600 mb-1">
                Model <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                id="product-overview-manufacturer_model_number"
                value={formData.manufacturer_model_number}
                onChange={(e) => setFormData(prev => ({ ...prev, manufacturer_model_number: e.target.value }))}
                className={`w-full px-2.5 py-1.5 text-base sm:text-sm border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                  errors.model ? 'border-red-500' : 'border-gray-300'
                } ${needsImportReview("manufacturer_model_number") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                placeholder="Enter model number"
              />
              {errors.model && (
                <p className="text-sm text-red-600 mt-1">{errors.model}</p>
              )}
            </div>

            {/* SKU */}
            <div>
              <label htmlFor="product-overview-sku" className="block text-xs font-medium text-gray-600 mb-1">
                SKU <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                id="product-overview-sku"
                value={formData.sku}
                onChange={(e) => {
                  setFormData(prev => ({ ...prev, sku: e.target.value }));
                  setSkuManuallyEdited(true); // Mark that user has manually edited SKU
                }}
                className={`w-full px-2.5 py-1.5 text-base sm:text-sm border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                  errors.sku ? 'border-red-500' : 'border-gray-300'
                } ${needsImportReview("sku") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                placeholder="Defaults to model"
              />
              {errors.sku && (
                <p className="text-sm text-red-600 mt-1">{errors.sku}</p>
              )}
            </div>

            {/* Vendor */}
            <div>
              <label htmlFor="product-overview-default_vendor_id" className="block text-xs font-medium text-gray-600 mb-1">
                Vendor
              </label>
              {showNewVendor ? (
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    className="flex-1 min-w-0 basis-20 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="Enter vendor name"
                    autoFocus
                  />
                  <button
                    onClick={handleAddVendor}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Add
                  </button>
                  <button
                    onClick={() => {
                      setShowNewVendor(false);
                      setNewItemName('');
                    }}
                    className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <select
                    id="product-overview-default_vendor_id"
                    value={formData.default_vendor_id}
                    onChange={(e) => setFormData(prev => ({ ...prev, default_vendor_id: e.target.value }))}
                    className={`flex-1 min-w-0 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 ${needsImportReview("default_vendor_id") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                  >
                    <option value="">Select vendor</option>
                    {vendors.map(v => (
                      <option key={v.id} value={v.id}>{v.vendor_name}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => setShowNewVendor(true)}
                    className="px-2.5 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    New
                  </button>
                </div>
              )}
            </div>

            {/* Color */}
            <div>
              <label htmlFor="product-overview-item_color" className="block text-xs font-medium text-gray-600 mb-1">
                Color
              </label>
              {showNewColor ? (
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    className="flex-1 min-w-0 basis-20 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="Enter color/finish name"
                    autoFocus
                  />
                  <button
                    onClick={handleAddColor}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Add
                  </button>
                  <button
                    onClick={() => {
                      setShowNewColor(false);
                      setNewItemName('');
                    }}
                    className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <select
                    id="product-overview-item_color"
                    value={formData.item_color}
                    onChange={(e) => setFormData(prev => ({ ...prev, item_color: e.target.value }))}
                    className="flex-1 min-w-0 basis-20 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Select Color</option>
                    {colors.map(c => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => setShowNewColor(true)}
                    className="px-2.5 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    New
                  </button>
                </div>
              )}
            </div>

            {/* Category */}
            <div>
              <label htmlFor="product-overview-category_id" className="block text-xs font-medium text-gray-600 mb-1">
                Category <span className="text-red-500">*</span>
              </label>
              {showNewCategory ? (
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    className="flex-1 min-w-0 basis-20 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="Enter category name"
                    autoFocus
                  />
                  <button
                    onClick={handleAddCategory}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Add
                  </button>
                  <button
                    onClick={() => {
                      setShowNewCategory(false);
                      setNewItemName('');
                    }}
                    className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <select
                    id="product-overview-category_id"
                    value={formData.category_id}
                    onChange={(e) => setFormData(prev => ({ ...prev, category_id: e.target.value, subcategory_id: '' }))}
                    className={`flex-1 min-w-0 px-2.5 py-1.5 text-base sm:text-sm border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                      errors.category ? 'border-red-500' : 'border-gray-300'
                    } ${needsImportReview("category_id") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                  >
                    <option value="">Select Category</option>
                    {categories.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => setShowNewCategory(true)}
                    className="px-2.5 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    New
                  </button>
                </div>
              )}
              {errors.category && (
                <p className="text-sm text-red-600 mt-1">{errors.category}</p>
              )}
            </div>

            {/* Subcategory */}
            {formData.category_id && (
              <div>
                <label htmlFor="product-overview-subcategory_id" className="block text-xs font-medium text-gray-600 mb-1">
                  Subcategory
                </label>
                {showNewSubcategory ? (
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={newItemName}
                      onChange={(e) => setNewItemName(e.target.value)}
                      className="flex-1 min-w-0 basis-20 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      placeholder="Enter subcategory name"
                      autoFocus
                    />
                    <button
                      onClick={handleAddSubcategory}
                      className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                    >
                      Add
                    </button>
                    <button
                      onClick={() => {
                        setShowNewSubcategory(false);
                        setNewItemName('');
                      }}
                      className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <select
                      id="product-overview-subcategory_id"
                      value={formData.subcategory_id}
                      onChange={(e) => setFormData(prev => ({ ...prev, subcategory_id: e.target.value }))}
                      className="flex-1 min-w-0 basis-20 px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Select Subcategory</option>
                      {filteredSubcategories.map(s => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => setShowNewSubcategory(true)}
                      className="px-2.5 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 flex items-center gap-2"
                    >
                      <Plus className="w-4 h-4" />
                      New
                    </button>
                  </div>
                )}
              </div>
            )}

            </ProductOverviewIdentity>
          </div>

          </React.Fragment>)}
          {(editorTab === 'pricing' || (isNewProduct && editorTab === 'overview')) && (
          <div className="lg:col-span-2">
          <ProductOverviewMetrics>
          {/* PRICING */}
          <ProductOverviewCard title="Pricing">

            <div className="grid gap-2 lg:grid-cols-2">
              {/* Unit price */}
              <div>
                <label htmlFor="product-overview-our_price" className="block text-xs font-medium text-gray-600 mb-1">
                  Unit price
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    id="product-overview-our_price"
                    value={formData.our_price || ''}
                    onChange={(e) => {
                      const value = e.target.value === '' ? 0 : parseFloat(e.target.value);
                      if (!isNaN(value)) {
                        handlePriceChange(value);
                      }
                    }}
                    onFocus={() => {
                      setIsEditingPrice(true);
                    }}
                    onBlur={() => {
                      // Ensure the final value is properly rounded to 2 decimal places
                      const roundedPrice = Math.round(formData.our_price * 100) / 100;
                      if (roundedPrice !== formData.our_price) {
                        setFormData(prev => ({ ...prev, our_price: roundedPrice }));
                      }
                      // Re-enable auto-calculation after user is done editing
                      setTimeout(() => {
                        setIsEditingPrice(false);
                        setLastEditedField(null);
                      }, 100);
                    }}
                    placeholder="0.00"
                    className={`w-full pl-7 pr-2 py-1.5 text-base sm:text-sm border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                      errors.price ? 'border-red-500' : 'border-gray-300'
                    } ${needsImportReview("our_price") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                  />
                </div>
                {errors.price && (
                  <p className="text-sm text-red-600 mt-1">{errors.price}</p>
                )}
              </div>

              <div>
                <label htmlFor="product-overview-cost" className="block text-xs font-medium text-gray-600 mb-1">
                  Cost
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    id="product-overview-cost"
                    value={formData.cost || ''}
                    onChange={(e) => {
                      setLastEditedField('cost');
                      setFormData(prev => ({ ...prev, cost: parseFloat(e.target.value) || 0 }));
                    }}
                    placeholder="0.00"
                    className={`w-full pl-7 pr-2 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 ${needsImportReview("cost") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                  />
                </div>
              </div>

            </div>
            <ProductOverviewValue label="Material margin">{formData.our_price > 0 ? `${((formData.our_price - formData.cost) / formData.our_price * 100).toFixed(1)}%` : null}</ProductOverviewValue>
            <ProductOverviewValue label="MSRP">{formData.vendor_retail_price?.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</ProductOverviewValue>
            <details className="text-sm">
              <summary className="cursor-pointer text-gray-600 py-1">Pricing options</summary>
              <div className="mt-1 space-y-2">
                <div className="space-y-2">
                  <label htmlFor="product-pricing-mode" className="block text-sm font-medium text-gray-700">Selling price method</label>
                  <select id="product-pricing-mode" value={formData.pricing_mode} disabled={readOnly}
                    onChange={e => { setUserHasSetCustomPrice(false); setLastEditedField('margin');
                      setFormData(prev => ({ ...prev, pricing_mode: e.target.value as VendorPricingMode })); }}
                    className="w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg">
                    <option value="fixed">Fixed — dealer sets selling price</option>
                    <option value="retail">Retail / MSRP — vendor published price</option>
                    <option value="margin">Target margin — based on dealer cost</option>
                  </select>
                  <p className="text-xs text-gray-500">{formData.pricing_mode === 'fixed' ? 'Dealer cost updates do not change selling price.' : formData.pricing_mode === 'retail' ? 'Uses verified vendor MSRP when available; otherwise keeps existing price.' : 'Selling price follows dealer cost at the chosen target margin.'}</p>
                  {formData.pricing_mode === 'retail' && <p className="text-xs text-gray-500">Vendor MSRP: {formData.vendor_retail_price == null ? 'Not available yet' : formData.vendor_retail_price.toFixed(2) + ' USD'}</p>}
                </div>
              {/* Margin % */}
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Margin %
                  <span className="text-xs text-gray-500 ml-2">(auto-adjusts with price)</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.1"
                    value={formData.margin_percent ? formData.margin_percent.toFixed(2) : ''}
                    onChange={(e) => {
                      setLastEditedField('margin');
                      setUserHasSetCustomPrice(false);
                      setFormData(prev => ({ ...prev, pricing_mode: 'margin', margin_percent: parseFloat(e.target.value) || 0 }));
                    }}
                    className="w-full px-3 py-2 pr-8 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500">%</span>
                </div>
              </div>

              {/* Installed Price */}
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Installed Price
                  <span className="text-xs text-gray-500 ml-2">(Material + Labor)</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                  <input
                    type="text"
                    value={(formData.our_price + formData.labor_cost).toFixed(2)}
                    disabled
                    className="w-full pl-7 pr-2 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg bg-gray-50 text-gray-600"
                  />
                </div>
              </div>

              {/* Minimum Margin (Admin only) */}
              {profile?.role === 'admin' && (
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    <input
                      type="checkbox"
                      checked={formData.enforce_minimum}
                      onChange={(e) => setFormData(prev => ({ ...prev, enforce_minimum: e.target.checked }))}
                      className="mr-2"
                    />
                    Enforce Minimum Margin %
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={formData.minimum_margin}
                    onChange={(e) => setFormData(prev => ({ ...prev, minimum_margin: parseFloat(e.target.value) || 0 }))}
                    disabled={!formData.enforce_minimum}
                    className="w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                  />
                </div>
              )}
              </div>
            </details>

            {/* Minimum Price Display */}
            {(effectiveMinMargin > 0 || enforceMinPricing) && (
              <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3 flex items-start gap-2">
                <AlertCircle className="w-5 h-5 text-yellow-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-medium text-yellow-900">Minimum Pricing Enforced</p>
                  <p className="text-yellow-700">
                    Minimum Price: ${calculatedMinPrice.toFixed(2)} ({effectiveMinMargin}% margin)
                  </p>
                </div>
              </div>
            )}
          </ProductOverviewCard>

          {/* INVENTORY & LABOR */}
          <ProductOverviewCard title="Inventory">

            {/* Type and Item Type */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
              <div>
                <label htmlFor="product-overview-inventory_type" className="block text-xs font-medium text-gray-600 mb-1">
                  Type
                </label>
                <select
                  id="product-overview-inventory_type"
                  value={formData.inventory_type}
                  onChange={(e) => setFormData(prev => ({ ...prev, inventory_type: e.target.value as any }))}
                  className="w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                >
                  <option value="inventory">Inventory</option>
                  <option value="non-inventory">Non-Inventory</option>
                  <option value="labor">Labor</option>
                </select>
              </div>

              <div>
                <label htmlFor="product-overview-item_type" className="block text-xs font-medium text-gray-600 mb-1">
                  Item Type <span className="text-red-500">*</span>
                </label>
                <select
                  id="product-overview-item_type"
                  value={formData.item_type}
                  onChange={(e) => setFormData(prev => ({ ...prev, item_type: e.target.value as any }))}
                  className="w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  required
                >
                  <option value="material">Material</option>
                  <option value="labor">Labor</option>
                </select>
              </div>
            </div>

            <ProductOverviewValue label="Default quantity">{formData.default_qty}</ProductOverviewValue>
            <ProductOverviewValue label="Unit">{formData.unit}</ProductOverviewValue>
          </ProductOverviewCard>
          <ProductOverviewCard title="Labor">
            {/* Phase */}
            <div>
              <label htmlFor="product-overview-labor_phase_id" className="block text-xs font-medium text-gray-600 mb-1">
                Phase
              </label>
              <select
                id="product-overview-labor_phase_id"
                value={formData.labor_phase_id}
                onChange={(e) => setFormData(prev => ({ ...prev, labor_phase_id: e.target.value }))}
                className="w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Select Phase</option>
                {laborPhases.map(p => (
                  <option key={p.id} value={p.id}>{p.name} (${p.default_price}/hr)</option>
                ))}
              </select>
            </div>

            <div className="mt-2">
                <label htmlFor="product-overview-default_labor_hours" className="block text-xs font-medium text-gray-600 mb-1">
                  Hours / unit
                </label>
                <input
                  type="number"
                  step="0.25"
                  id="product-overview-default_labor_hours"
                  value={formData.default_labor_hours || ''}
                  onChange={(e) => setFormData(prev => ({ ...prev, default_labor_hours: e.target.value === '' ? 0 : parseFloat(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
            </div>

            <ProductOverviewValue label="Rate / hour">{laborPhases.find(phase => phase.id === formData.labor_phase_id)?.default_price?.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</ProductOverviewValue>
            <ProductOverviewValue label="Labor total">{formData.labor_cost.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</ProductOverviewValue>
            <AdditionalLaborPhases rows={formData.additional_labor_phases || []} phases={laborPhases} primaryPhase={formData.labor_phase_id}
              onChange={readOnly ? undefined : rows => setFormData(prev => ({ ...prev, additional_labor_phases: rows }))} />
            {errors.labor && <p data-error-field="labor" role="alert" className="text-xs text-red-600">{errors.labor}</p>}
          </ProductOverviewCard>
          </ProductOverviewMetrics>
          </div>)}
          {(editorTab === 'details' || (isNewProduct && editorTab === 'overview')) && (
            <div className="lg:col-span-2"><ProductOverviewCard title="Sales description">
            {/* Sales Description */}
            <div>
              <textarea
                value={formData.sales_description}
                onChange={(e) => setFormData(prev => ({ ...prev, sales_description: e.target.value }))}
                rows={editorTab === 'overview' ? 3 : 5}
                className={`w-full px-2.5 py-1.5 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 ${needsImportReview("sales_description") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                aria-label="Sales description"
                placeholder="Description that customers will see on proposals"
              />
            </div>

            </ProductOverviewCard></div>
          )}

          {editorTab === 'details' && (<React.Fragment>
          {/* DESCRIPTIONS */}
          <div className="lg:col-span-2 space-y-4 bg-white border border-gray-200 rounded-xl p-4 sm:p-5">
            <h3 className="text-base font-semibold text-gray-900 border-b border-gray-100 pb-3">Descriptions & Instructions</h3>

            {/* Purchase Description */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Purchase Description (Shown on POs)
              </label>
              <textarea
                value={formData.purchase_description}
                onChange={(e) => {
                  setFormData(prev => ({ ...prev, purchase_description: e.target.value }));
                  setUserEditedPurchaseDesc(true);
                }}
                rows={5}
                className={`w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 ${needsImportReview("purchase_description") ? "ring-2 ring-amber-400 bg-amber-50" : ""}`}
                placeholder="Auto-copied from sales description, edit if needed"
              />
            </div>

            {/* Default Install Instructions */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Install Instructions
              </label>
              <input
                type="text"
                value={formData.default_install_task}
                onChange={(e) => {
                  setFormData(prev => ({ ...prev, default_install_task: e.target.value }));
                  setUserEditedInstallTask(true);
                }}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                placeholder="Auto-filled with 'Install {model}'"
              />
            </div>

            <p className="text-xs text-gray-500">Install instructions are a general note. Default Tasks are separate work items created for this product on the project.</p>
            {/* Default Tasks */}
            <DefaultTasksSection
              productId={productId}
              readOnly={readOnly}
              defaultTasks={defaultTasks}
              setDefaultTasks={setDefaultTasks}
              laborPhases={laborPhases}
              showAddDefaultTask={showAddDefaultTask}
              setShowAddDefaultTask={setShowAddDefaultTask}
              newDefaultTaskTitle={newDefaultTaskTitle}
              setNewDefaultTaskTitle={setNewDefaultTaskTitle}
              newDefaultTaskDesc={newDefaultTaskDesc}
              setNewDefaultTaskDesc={setNewDefaultTaskDesc}
              newDefaultTaskPhase={newDefaultTaskPhase}
              setNewDefaultTaskPhase={setNewDefaultTaskPhase}
            />
          </div>

          </React.Fragment>)}
          {editorTab === 'instructions' && (<React.Fragment>
          {/* RESOURCES */}
          <div className="lg:col-span-2 space-y-4 bg-white border border-gray-200 rounded-xl p-4 sm:p-5">
            <h3 className="text-base font-semibold text-gray-900 border-b border-gray-100 pb-3 flex items-center gap-2">
              <Link2 className="w-5 h-5" />
              Resources & Links
            </h3>

            <div className="grid grid-cols-1 gap-4">
              {/* Manufacturer URL */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-gray-500" />
                  Manufacturer Product Page
                </label>
                <input
                  type="url"
                  value={formData.manufacturer_url}
                  onChange={(e) => setFormData(prev => ({ ...prev, manufacturer_url: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="https://manufacturer.com/product-page"
                />
                <p className="text-xs text-gray-500 mt-1">Official manufacturer product information page</p>
              </div>

              {/* Supplier URL */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-gray-500" />
                  Supplier/Vendor Page
                </label>
                <input
                  type="url"
                  value={formData.supplier_url}
                  onChange={(e) => setFormData(prev => ({ ...prev, supplier_url: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="https://supplier.com/product-page"
                />
                <p className="text-xs text-gray-500 mt-1">Where to purchase this product</p>
              </div>

              {/* Datasheet URL */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-gray-500" />
                  Product Datasheet / Spec Sheet
                </label>
                <input
                  type="url"
                  value={formData.datasheet_url}
                  onChange={(e) => setFormData(prev => ({ ...prev, datasheet_url: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="https://example.com/datasheet.pdf"
                />
                <p className="text-xs text-gray-500 mt-1">Technical specifications and documentation</p>
              </div>

              {/* Installation Video URL */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Video className="w-4 h-4 text-gray-500" />
                  Installation Video / Tutorial
                </label>
                <input
                  type="url"
                  value={formData.installation_video_url}
                  onChange={(e) => setFormData(prev => ({ ...prev, installation_video_url: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="https://youtube.com/watch?v=..."
                />
                <p className="text-xs text-gray-500 mt-1">Installation guide or tutorial video</p>
              </div>

              {/* Product Link (General) */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-gray-500" />
                  Additional Product Link
                </label>
                <input
                  type="url"
                  value={formData.product_link}
                  onChange={(e) => setFormData(prev => ({ ...prev, product_link: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="https://example.com/additional-info"
                />
                <p className="text-xs text-gray-500 mt-1">Any other relevant product information link</p>
              </div>
            </div>
          </div>

          </React.Fragment>)}
          {editorTab === 'accessories' && (<React.Fragment>
          {/* Accessories Section */}
          {productId && (
            <ProductAccessories productId={productId} readOnly={readOnly} parentQuantity={Number(formData.default_qty || 1)} baseMaterial={Number(formData.our_price || 0) * Number(formData.default_qty || 1)} baseLabor={Number(formData.default_labor_hours || 0) * Number(formData.default_qty || 1) * Number(laborPhases.find(phase => phase.id === formData.labor_phase_id)?.default_price || laborRate)} />
          )}
          </React.Fragment>)}
          {editorTab === 'details' && <section aria-label="Cable Tracker" className="lg:col-span-2 rounded-xl border border-gray-200 bg-white p-4 space-y-3">
            <label className="flex items-center gap-3 text-sm font-semibold text-gray-900">
              <input type="checkbox" checked={!!formData.cable_prefix} disabled={readOnly || (!formData.cable_prefix && !cablePrefixes.some(p=>p.active))} onChange={event => setFormData(prev => ({ ...prev, cable_prefix: event.target.checked ? (cablePrefixes.find(p=>p.active)?.prefix || '') : '' }))} />
              Cable Tracker
            </label>
            <p className="text-xs text-gray-500">Include this item on project wire sheets.</p>
            {prefixError && <p role="alert">{prefixError}</p>}

            {formData.cable_prefix && <label className="block text-sm text-gray-700">Cable Prefix
              <select disabled={readOnly} value={formData.cable_prefix} onChange={event => setFormData(prev => ({ ...prev, cable_prefix: event.target.value }))} className="block w-full mt-1 rounded border border-gray-300 p-2">
                {Array.from(new Set([...cablePrefixes.filter(p=>p.active).map(p=>p.prefix),formData.cable_prefix])).map(prefix => <option key={prefix} value={prefix}>{prefix} {cablePrefixes.find(p=>p.prefix===prefix)?.description}</option>)}
              </select>
              <span className="block mt-1 text-xs text-gray-500">{formData.cable_prefix}-001, {formData.cable_prefix}-002, {formData.cable_prefix}-003</span>
            </label>}
          </section>}
          {editorTab === 'details' && !readOnly && <section aria-label="Product status" className="lg:col-span-2 rounded-xl border border-gray-200 bg-white p-4 sm:p-5 space-y-4">
            <h3 className="text-base font-semibold text-gray-900">Product status</h3>
            <label className="flex items-start gap-3 text-sm text-gray-700">
              <input type="checkbox" aria-label="Discontinue item" checked={formData.is_discontinued} onChange={event => setFormData(prev => ({ ...prev, is_discontinued: event.target.checked }))} className="mt-1" />
              <span><span className="font-semibold text-red-600">Discontinue item</span><span className="block text-xs text-gray-500 mt-1">Remaining stock can still be sold. Purchasing may override after confirming vendor availability.</span></span>
            </label>
            <label className="flex items-start gap-3 text-sm text-gray-700">
              <input type="checkbox" aria-label="Archive item" checked={!formData.is_active} onChange={event => setFormData(prev => ({ ...prev, is_active: !event.target.checked }))} className="mt-1" />
              <span><span className="font-semibold">Archive item</span><span className="block text-xs text-gray-500 mt-1">Hide from the current catalog and discontinued review list. Existing records are preserved; this item cannot be added to new proposals or invoices.</span></span>
            </label>
          </section>}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 bg-white border-t border-gray-200 px-4 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-end gap-2 sm:gap-3 flex-wrap">
            {saveSuccess && (
              <div className="w-full text-green-600 text-sm font-medium flex items-center gap-2">
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
                Saved successfully!
              </div>
            )}
            {Object.keys(errors).length > 0 && (
              <div className="w-full text-red-600 text-sm font-medium flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                {Object.keys(errors).length} field{Object.keys(errors).length !== 1 ? 's' : ''} require attention
              </div>
            )}
            <button
              onClick={onClose}
              className="px-4 sm:px-6 py-2.5 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-100"
            >
              Cancel
            </button>
            <button
              onClick={requestSave}
              disabled={saving || extracting}
              className="px-4 sm:px-6 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Product'}
            </button>
          </div>
        </div>
      </div>
      <ConfirmModal isOpen={showMissingImagePrompt} title="Save without a product photo?"
        message="This item will show a placeholder in the catalog and documents. Add a photo now, or save without one if no useful photo exists."
        variant="warning" confirmLabel="Save without photo" cancelLabel="Add photo"
        onConfirm={() => { setShowMissingImagePrompt(false); void handleSave(); }}
        onCancel={() => { setShowMissingImagePrompt(false); selectEditorTab('overview'); setPhotoEditorOpen(true); setTimeout(() => imageSectionRef.current?.querySelector('button')?.focus(), 50); }} />
    </div>
  );
}

interface DefaultTasksSectionProps {
  productId?: string;
  readOnly: boolean;
  defaultTasks: Array<{
    id: string | null;
    title: string;
    description: string;
    labor_phase_id: string | null;
    sort_order: number;
  }>;
  setDefaultTasks: React.Dispatch<React.SetStateAction<DefaultTasksSectionProps['defaultTasks']>>;
  laborPhases: LaborPhase[];
  showAddDefaultTask: boolean;
  setShowAddDefaultTask: (v: boolean) => void;
  newDefaultTaskTitle: string;
  setNewDefaultTaskTitle: (v: string) => void;
  newDefaultTaskDesc: string;
  setNewDefaultTaskDesc: (v: string) => void;
  newDefaultTaskPhase: string;
  setNewDefaultTaskPhase: (v: string) => void;
}

function DefaultTasksSection({
  productId: _productId, readOnly, defaultTasks, setDefaultTasks, laborPhases,
  showAddDefaultTask, setShowAddDefaultTask,
  newDefaultTaskTitle, setNewDefaultTaskTitle,
  newDefaultTaskDesc, setNewDefaultTaskDesc,
  newDefaultTaskPhase, setNewDefaultTaskPhase,
}: DefaultTasksSectionProps) {
  if (readOnly && defaultTasks.length === 0) return null;

  const handleAddTask = () => {
    if (!newDefaultTaskTitle.trim()) return;
    setDefaultTasks(prev => [...prev, {
      id: null,
      title: newDefaultTaskTitle.trim(),
      description: newDefaultTaskDesc.trim(),
      labor_phase_id: newDefaultTaskPhase || null,
      sort_order: prev.length,
    }]);
    setNewDefaultTaskTitle('');
    setNewDefaultTaskDesc('');
    setNewDefaultTaskPhase('');
    setShowAddDefaultTask(false);
  };

  const handleDeleteTask = (index: number) => {
    setDefaultTasks(prev => prev.filter((_, i) => i !== index).map((t, i) => ({ ...t, sort_order: i })));
  };

  const handleEditTitle = (index: number, title: string) => {
    setDefaultTasks(prev => prev.map((t, i) => i === index ? { ...t, title } : t));
  };

  const handleEditDescription = (index: number, description: string) => {
    setDefaultTasks(prev => prev.map((t, i) => i === index ? { ...t, description } : t));
  };

  const handleEditPhase = (index: number, phaseId: string) => {
    setDefaultTasks(prev => prev.map((t, i) => i === index ? { ...t, labor_phase_id: phaseId || null } : t));
  };

  const handleMoveUp = (index: number) => {
    if (index === 0) return;
    setDefaultTasks(prev => {
      const next = [...prev];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next.map((t, i) => ({ ...t, sort_order: i }));
    });
  };

  const handleMoveDown = (index: number) => {
    if (index === defaultTasks.length - 1) return;
    setDefaultTasks(prev => {
      const next = [...prev];
      [next[index], next[index + 1]] = [next[index + 1], next[index]];
      return next.map((t, i) => ({ ...t, sort_order: i }));
    });
  };

  return (
    <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <ListChecks className="w-4 h-4 text-blue-600" />
          <label className="text-sm font-medium text-gray-700">Default Tasks</label>
          {defaultTasks.length > 0 && (
            <span className="text-xs text-gray-500">({defaultTasks.length})</span>
          )}
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => setShowAddDefaultTask(!showAddDefaultTask)}
            className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            Add Task
          </button>
        )}
      </div>

      <p className="text-xs text-gray-500 mb-3">
        These tasks are automatically copied to proposals when this product is added.
        If no default tasks are configured, a single task is generated from the item description when labor is present.
      </p>

      {showAddDefaultTask && (
        <div className="bg-white border border-gray-300 rounded-lg p-3 mb-3 space-y-2">
          <input
            type="text"
            value={newDefaultTaskTitle}
            onChange={e => setNewDefaultTaskTitle(e.target.value)}
            placeholder="Task title (e.g., 'Install TV', 'Program TV')"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
            autoFocus
          />
          <textarea
            value={newDefaultTaskDesc}
            onChange={e => setNewDefaultTaskDesc(e.target.value)}
            placeholder="Description (optional)"
            rows={2}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
          />
          <div className="flex flex-wrap gap-2">
            <select
              value={newDefaultTaskPhase}
              onChange={e => setNewDefaultTaskPhase(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
            >
              <option value="">No labor phase</option>
              {laborPhases.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleAddTask}
              disabled={!newDefaultTaskTitle.trim()}
              className="px-3 py-2 bg-blue-600 text-white rounded-lg text-sm hover:bg-blue-700 disabled:bg-gray-300"
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddDefaultTask(false);
                setNewDefaultTaskTitle('');
                setNewDefaultTaskDesc('');
                setNewDefaultTaskPhase('');
              }}
              className="px-3 py-2 bg-gray-200 text-gray-700 rounded-lg text-sm hover:bg-gray-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {defaultTasks.length === 0 && !showAddDefaultTask ? (
        <p className="text-xs text-gray-400 text-center py-2">
          No default tasks configured. A generic task will be generated from the item description when labor is present.
        </p>
      ) : (
        <div className="space-y-2">
          {defaultTasks.map((task, index) => (
            <div key={index} className="bg-white border border-gray-200 rounded-lg p-3 group">
              <div className="flex items-start gap-2">
                <GripVertical className="w-4 h-4 text-gray-400 mt-0.5 flex-shrink-0" />
                <div className="flex-1 min-w-0 space-y-1.5">
                  {readOnly ? (
                    <span className="text-sm text-gray-900 font-medium">{task.title}</span>
                  ) : (
                    <input
                      type="text"
                      value={task.title}
                      onChange={e => handleEditTitle(index, e.target.value)}
                      className="w-full px-2 py-1 border border-gray-300 rounded text-sm focus:ring-1 focus:ring-blue-500"
                    />
                  )}
                  {!readOnly && (
                    <>
                      <textarea
                        value={task.description}
                        onChange={e => handleEditDescription(index, e.target.value)}
                        placeholder="Description (optional)"
                        rows={1}
                        className="w-full px-2 py-1 border border-gray-300 rounded text-sm focus:ring-1 focus:ring-blue-500"
                      />
                      <div className="flex items-center gap-2">
                        <select
                          value={task.labor_phase_id || ''}
                          onChange={e => handleEditPhase(index, e.target.value)}
                          className="px-2 py-1 border border-gray-300 rounded text-xs focus:ring-1 focus:ring-blue-500"
                        >
                          <option value="">No labor phase</option>
                          {laborPhases.map(p => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                        {task.labor_phase_id && (
                          <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 text-xs rounded">
                            {laborPhases.find(p => p.id === task.labor_phase_id)?.name}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                  {readOnly && task.description && (
                    <p className="text-xs text-gray-500">{task.description}</p>
                  )}
                </div>
                {!readOnly && (
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => handleMoveUp(index)}
                      disabled={index === 0}
                      className="text-gray-400 hover:text-gray-600 p-1 disabled:opacity-30"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveDown(index)}
                      disabled={index === defaultTasks.length - 1}
                      className="text-gray-400 hover:text-gray-600 p-1 disabled:opacity-30"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(index)}
                      className="text-gray-400 hover:text-red-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
