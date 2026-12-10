import { notify } from '../../lib/feedback';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { formatCurrency } from '../../lib/utils';
import { X, Plus, Trash2, Save, Search, WifiOff, Upload, Image as ImageIcon } from 'lucide-react';

import { packageItemTotal } from './packagePricing';

interface PackageFormProps {
  packageId?: string;
  readOnly?: boolean;
  onClose: () => void;
  onSave: () => void;
}

interface Product {
  id: string;
  manufacturer_model_number: string;
  our_price: number;
  cost: number;
  sku: string;
  category_id?: string;
  category?: string | null;
  labor_phase_id?: string;
  default_labor_hours?: number;
  labor_cost?: number;
  labor_phases?: {
    name: string;
    default_price?: number;
  };
}

interface LaborPhase {
  id: string;
  name: string;
  default_price?: number;
  hourly_rate: number;
}

interface PackageItem {
  product_id: string;
  quantity: number;
  include_labor: boolean;
  use_custom_labor: boolean;
  labor_phase_id?: string;
  labor_hours?: number | string;
  package_labor_per_line: boolean;
  package_unit_price?: number;
  package_labor_rate?: number;
  product?: Product;
}

export default function PackageForm({ packageId, readOnly: _readOnly = false, onClose, onSave }: PackageFormProps) {
  const [loading, setLoading] = useState(false);
  const [loadedPackageId, setLoadedPackageId] = useState<string | null>(null);
  const [failedPackageId, setFailedPackageId] = useState<string | null>(null);
  const packageLoadRequest = useRef(0);
  const packageReady = !packageId || loadedPackageId === packageId;
  const packageLoadFailed = Boolean(packageId && failedPackageId === packageId);
  const [saving, setSaving] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [products, setProducts] = useState<Product[]>([]);
  const [laborPhases, setLaborPhases] = useState<LaborPhase[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [showProductSearch, setShowProductSearch] = useState(false);
  const { isOnline } = useOnlineStatus();
  const { companySettings } = useAuth();

  // Image upload state
  const [newImage, setNewImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [formData, setFormData] = useState({
    package_name: '',
    package_sku: '',
    description: '',
    package_price: '',
    thumbnail_url: '',
    is_active: true
  });

  const [packageItems, setPackageItems] = useState<PackageItem[]>([]);
  const [legacyPriceNeedsReview, setLegacyPriceNeedsReview] = useState(false);
  const [acceptLegacyPriceChange, setAcceptLegacyPriceChange] = useState(false);

  useEffect(() => {
    loadProducts();
    loadLaborPhases();
    if (packageId) {
      void loadPackage();
    }
    return () => { packageLoadRequest.current += 1; };
  }, [packageId]);

  async function loadProducts() {
    try {
      setLoadingProducts(true);
      const { data, error } = await supabase
        .from('products')
        .select(`
          id,
          manufacturer_model_number,
          our_price,
          cost,
          sku,
          category_id,
          labor_phase_id,
          default_labor_hours,
          labor_phases (
            name,
            default_price
          )
        `)
        .eq('is_active', true)
        .order('manufacturer_model_number').overrideTypes<Product[], { merge: false }>();

      if (error) throw error;

      const productsWithLaborCost = (data || []).map(product => ({
        ...product,
        labor_cost: product.labor_phase_id && product.default_labor_hours
          ? (product.default_labor_hours * (product.labor_phases?.default_price || 0))
          : 0
      }));

      setProducts(productsWithLaborCost);
    } catch (error) {
      console.error('Error loading products:', error);
      notify('Failed to load products. Please try again.', { theme: 'amber', tone: 'error' });
    } finally {
      setLoadingProducts(false);
    }
  }

  async function loadLaborPhases() {
    try {
      const { data, error } = await supabase
        .from('labor_phases')
        .select('id, name, default_price')
        .eq('is_active', true)
        .order('name');

      if (error) throw error;

      const phasesWithHourlyRate = (data || []).map(phase => ({
        ...phase,
        hourly_rate: phase.default_price
      }));

      setLaborPhases(phasesWithHourlyRate);
    } catch (error) {
      console.error('Error loading labor phases:', error);
    }
  }

  async function loadPackage() {
    if (!packageId) return;
    const request = ++packageLoadRequest.current;
    setLoading(true);
    setFailedPackageId(null);
    setLoadedPackageId(null);

    try {

      const { data: pkgData, error: pkgError } = await supabase
        .from('product_packages')
        .select('*')
        .eq('id', packageId)
        .single();

      if (pkgError) throw pkgError;

      const { data: itemsData, error: itemsError } = await supabase
        .from('product_package_items')
        .select(`
          product_id,
          quantity,
          include_labor,
          package_unit_price, package_labor_phase_id, package_labor_hours, package_labor_rate, package_labor_per_line,
          product:products (
            id,
            manufacturer_model_number,
            our_price,
            cost,
            sku,
            category_id,
            labor_phase_id,
            default_labor_hours,
            labor_phases (
              name,
              default_price
            )
          )
        `)
        .eq('package_id', packageId);

      if (itemsError) throw itemsError;

      const itemsWithLaborCost = itemsData?.map((item: any) => {
        const product = item.product;
        const labor_cost = product?.labor_phase_id && product?.default_labor_hours
          ? (product.default_labor_hours * (product.labor_phases?.default_price || 0))
          : 0;

        return {
          product_id: item.product_id,
          quantity: item.quantity,
          include_labor: item.include_labor || false,
          use_custom_labor: item.package_labor_hours != null,
          package_labor_per_line: item.package_labor_per_line ?? false,
          package_unit_price: Number(item.package_unit_price ?? product?.our_price ?? 0),
          package_labor_rate: Number(item.package_labor_rate ?? product?.labor_phases?.default_price ?? 0),
          labor_phase_id: item.package_labor_hours != null ? item.package_labor_phase_id ?? undefined : product?.labor_phase_id,
          labor_hours: Number(item.package_labor_hours ?? product?.default_labor_hours ?? 0),
          product: {
            ...product,
            labor_cost
          }
        };
      }) || [];

      if (request !== packageLoadRequest.current) return;
      setFormData({
        package_name: pkgData.package_name || '',
        package_sku: pkgData.package_sku || '',
        description: pkgData.description || '',
        package_price: pkgData.package_price?.toString() || '',
        thumbnail_url: pkgData.thumbnail_url || '',
        is_active: pkgData.is_active ?? true
      });
      setLegacyPriceNeedsReview(Boolean(itemsData?.some(item => item.package_unit_price == null)));
      setAcceptLegacyPriceChange(false);
      setPackageItems(itemsWithLaborCost);
      setLoadedPackageId(packageId);
    } catch (error) {
      if (request !== packageLoadRequest.current) return;
      console.error('Error loading package:', error);
      setFailedPackageId(packageId);
    } finally {
      if (request === packageLoadRequest.current) setLoading(false);
    }
  }

  function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        notify('Please select an image file', { theme: 'amber', tone: 'warning' });
        return;
      }
      setNewImage(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setPreviewUrl(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  }

  function handleRemoveImage() {
    setNewImage(null);
    setPreviewUrl(null);
    setFormData({ ...formData, thumbnail_url: '' });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  async function uploadPackageImage(pkgId: string): Promise<string | null> {
    if (!newImage) return null;

    try {
      setUploadingImage(true);

      // Generate unique filename
      const fileExt = newImage.name.split('.').pop();
      const fileName = `package_${pkgId}_${Date.now()}.${fileExt}`;
      const filePath = `${fileName}`;

      // Upload to storage
      const { error: uploadError, data: _data } = await supabase.storage
        .from('product-images')
        .upload(filePath, newImage, {
          cacheControl: '3600',
          upsert: true
        });

      if (uploadError) throw uploadError;

      // Get public URL
      const { data: { publicUrl } } = supabase.storage
        .from('product-images')
        .getPublicUrl(filePath);

      return publicUrl;
    } catch (error) {
      console.error('Error uploading image:', error);
      throw error;
    } finally {
      setUploadingImage(false);
    }
  }

  function addProduct(product: Product) {
    const existing = packageItems.find(item => item.product_id === product.id);
    if (existing) {
      notify('This product is already in the package', { theme: 'amber', tone: 'warning' });
      return;
    }

    setPackageItems([...packageItems, {
      product_id: product.id,
      quantity: 1,
      include_labor: false,
      use_custom_labor: false,
      package_labor_per_line: false,
      labor_phase_id: product.labor_phase_id,
      labor_hours: product.default_labor_hours || 0,
      package_unit_price: Number(product.our_price ?? 0),
      package_labor_rate: Number(product.labor_phases?.default_price ?? 0),
      product
    }]);
    setShowProductSearch(false);
    setSearchTerm('');
  }

  function removeProduct(productId: string) {
    setPackageItems(packageItems.filter(item => item.product_id !== productId));
  }

  function updateQuantity(productId: string, value: string) {
    // Allow empty string temporarily while typing
    if (value === '') {
      setPackageItems(packageItems.map(item =>
        item.product_id === productId ? { ...item, quantity: 0 } : item
      ));
      return;
    }
    const quantity = Math.max(1, parseInt(value));
    if (!isNaN(quantity)) {
      setPackageItems(packageItems.map(item =>
        item.product_id === productId ? { ...item, quantity } : item
      ));
    }
  }

  function updateLaborHours(productId: string, value: string) {
    if (!/^\d*(?:\.\d{0,2})?$/.test(value)) return;
    const hours = value.startsWith('.') ? '0' + value : value;
    setPackageItems(prev => prev.map(item =>
      item.product_id === productId ? { ...item, labor_hours: hours } : item
    ));
  }

  function updateLaborPhase(productId: string, laborPhaseId: string) {
    setPackageItems(packageItems.map(item =>
      item.product_id === productId ? { ...item, labor_phase_id: laborPhaseId, package_labor_rate: laborPhases.find(p => p.id === laborPhaseId)?.hourly_rate ?? 0 } : item
    ));
  }

  function toggleCustomLabor(productId: string) {
    setPackageItems(packageItems.map(item => {
      if (item.product_id === productId) {
        const newUseCustom = !item.use_custom_labor;
        return {
          ...item,
          use_custom_labor: newUseCustom,
          package_labor_per_line: newUseCustom && item.package_labor_per_line,
          labor_phase_id: newUseCustom ? (item.labor_phase_id || laborPhases[0]?.id || '') : (item.product?.labor_phase_id || ''),
          labor_hours: newUseCustom ? item.labor_hours : (item.product?.default_labor_hours || 0),
          package_labor_rate: newUseCustom ? (item.labor_phase_id ? item.package_labor_rate : laborPhases[0]?.hourly_rate ?? 0) : Number(item.product?.labor_phases?.default_price ?? 0)
        };
      }
      return item;
    }));
  }

  function toggleIncludeLabor(productId: string) {
    setPackageItems(packageItems.map(item => {
      if (item.product_id === productId) {
        const newIncludeLabor = !item.include_labor;
        return {
          ...item,
          include_labor: newIncludeLabor,
          labor_hours: newIncludeLabor && !item.use_custom_labor ? (item.product?.default_labor_hours || 0) : item.labor_hours
        };
      }
      return item;
    }));
  }

  function calculateTotalIndividualPrice(): number {
    return packageItems.reduce((sum, item) => sum + packageItemTotal(item), 0);
  }

  function calculateSavings(): number {
    const individualPrice = calculateTotalIndividualPrice();
    const packagePrice = Number(formData.package_price) || 0;
    return individualPrice - packagePrice;
  }

  async function handleSubmit(e?: React.FormEvent) {
    if (e) {
      e.preventDefault();
    }

    if (!packageReady || loading || saving) return;

    if (!formData.package_name.trim()) {
      notify('Package name is required', { theme: 'amber', tone: 'warning' });
      return;
    }

    if (legacyPriceNeedsReview && Math.abs(calculateTotalIndividualPrice() - Number(formData.package_price)) >= 0.005 && !acceptLegacyPriceChange) {
      notify('Review the previous package total and adjust line pricing or confirm the new total.', { theme: 'amber', tone: 'warning' });
      return;
    }
    if (calculateTotalIndividualPrice() <= 0) {
      notify('Package price is required and must be greater than 0', { theme: 'amber', tone: 'warning' });
      return;
    }

    if (packageItems.length === 0) {
      notify('Add at least one product to the package', { theme: 'amber', tone: 'info' });
      return;
    }

    const invalidItems = packageItems.filter(item => item.quantity < 1 || !Number.isFinite(packageItemTotal(item)) || Number(item.package_unit_price ?? 0) < 0 || Number(item.labor_hours ?? 0) < 0 || Number(item.package_labor_rate ?? 0) < 0);
    if (invalidItems.length > 0) {
      notify('Check package quantities, prices and labor values', { theme: 'amber', tone: 'warning' });
      return;
    }

    try {
      setSaving(true);

      const packageData = {
        package_name: formData.package_name,
        package_sku: formData.package_sku || null,
        description: formData.description || null,
        package_price: Number(calculateTotalIndividualPrice().toFixed(2)),
        thumbnail_url: formData.thumbnail_url || null,
        is_active: formData.is_active
      };

      if (!packageId && !companySettings?.id) throw new Error('Company not loaded');

      const items = packageItems.map(item => ({
        product_id: item.product_id,
        quantity: item.quantity,
        include_labor: item.include_labor,
        package_unit_price: item.package_unit_price ?? item.product?.our_price ?? 0,
        package_labor_phase_id: item.labor_phase_id || null,
        package_labor_hours: Number(item.labor_hours || 0),
        package_labor_per_line: item.package_labor_per_line,
        package_labor_rate: item.package_labor_rate ?? 0,
      }));

      const { data: pkgId, error } = await supabase.rpc('save_product_package', {
        p_package_id: packageId ?? null,
        p_company_id: companySettings?.id ?? null,
        p_package: packageData,
        p_items: items,
      });
      if (error) throw error;

      // Upload image if a new one was selected
      if (newImage && pkgId) {
        try {
          const imageUrl = await uploadPackageImage(pkgId);
          if (imageUrl) {
            // Update package with new image URL
            const { error: imageError } = await supabase
              .from('product_packages')
              .update({ thumbnail_url: imageUrl })
              .eq('id', pkgId);

            if (imageError) {
              console.error('Error updating image URL:', imageError);
            }
          }
        } catch (error) {
          console.error('Error uploading image:', error);
          notify('Package saved but image upload failed. You can try uploading the image again by editing the package.', { theme: 'amber', tone: 'error' });
        }
      }

      onSave();
    } catch (error) {
      console.error('Error saving package:', error);
      notify('Failed to save package', { theme: 'amber', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const filteredProducts = searchTerm
    ? products.filter(p => {
        const search = searchTerm.toLowerCase();
        return (
          p.manufacturer_model_number?.toLowerCase().includes(search) ||
          p.sku?.toLowerCase().includes(search) ||
          p.category?.toLowerCase().includes(search)
        );
      })
    : products;

  const totalIndividualPrice = calculateTotalIndividualPrice();
  const savings = calculateSavings();


  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
      <div className="bg-gray-900 rounded-lg w-full max-w-4xl max-h-[95vh] sm:max-h-[90vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between p-3 sm:p-6 border-b border-gray-700">
          <div className="flex-1 min-w-0">
            <h2 className="text-lg sm:text-xl font-bold text-white truncate">
              {packageId ? 'Edit Package' : 'Create Package'}
            </h2>
            {!isOnline && (
              <div className="flex items-center gap-1 text-xs text-yellow-400 mt-1">
                <WifiOff size={12} />
                <span>Offline - changes will sync when online</span>
              </div>
            )}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white ml-2 touch-manipulation">
            <X size={20} className="sm:w-6 sm:h-6" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-4 sm:space-y-6">
          {packageLoadFailed ? (
            <div className="space-y-3 py-8 text-center">
              <p role="alert" className="text-red-300">Could not load the package. Retry before editing.</p>
              <button type="button" onClick={() => void loadPackage()} className="rounded-lg bg-blue-600 px-4 py-2 text-white">
                Retry package load
              </button>
            </div>
          ) : loading || !packageReady ? (
            <div className="flex items-center justify-center py-12">
              <div className="text-gray-400">Loading...</div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    Package Name *
                  </label>
                  <input
                    type="text"
                    value={formData.package_name}
                    onChange={(e) => setFormData({ ...formData, package_name: e.target.value })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white"
                    required
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    Package SKU
                  </label>
                  <input
                    type="text"
                    value={formData.package_sku}
                    onChange={(e) => setFormData({ ...formData, package_sku: e.target.value })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  Description
                </label>
                <textarea
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  rows={3}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  Package Thumbnail Image
                </label>

                {/* Hidden file input */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleImageSelect}
                  className="hidden"
                />

                {/* Image preview and upload button */}
                <div className="space-y-3">
                  {(previewUrl || formData.thumbnail_url) && (
                    <div className="relative w-full max-w-xs">
                      <img
                        src={previewUrl || formData.thumbnail_url}
                        alt="Package thumbnail"
                        className="w-full h-48 object-cover rounded-lg border border-gray-700"
                        onError={(e) => {
                          const target = e.target as HTMLImageElement;
                          target.src = '';
                          target.alt = 'Failed to load image';
                        }}
                      />
                      <button
                        type="button"
                        onClick={handleRemoveImage}
                        className="absolute top-2 right-2 p-1.5 bg-red-600 hover:bg-red-700 text-white rounded-full transition-colors"
                        title="Remove image"
                      >
                        <X size={16} />
                      </button>
                      {newImage && (
                        <div className="absolute top-2 left-2 px-2 py-1 bg-blue-600 text-white text-xs rounded">
                          New image selected
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadingImage}
                      className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:bg-gray-600 disabled:cursor-not-allowed transition-colors"
                    >
                      {uploadingImage ? (
                        <>
                          <WifiOff size={16} className="animate-spin" />
                          <span>Uploading...</span>
                        </>
                      ) : (
                        <>
                          <Upload size={16} />
                          <span>{previewUrl || formData.thumbnail_url ? 'Change Image' : 'Upload Image'}</span>
                        </>
                      )}
                    </button>

                    {!previewUrl && !formData.thumbnail_url && (
                      <div className="flex-1 flex items-center text-sm text-gray-500">
                        <ImageIcon size={16} className="mr-2" />
                        No image selected
                      </div>
                    )}
                  </div>

                  {/* Optional: URL input as alternative */}
                  <details className="text-sm">
                    <summary className="cursor-pointer text-gray-400 hover:text-gray-300">
                      Or enter image URL manually
                    </summary>
                    <div className="mt-2">
                      <input
                        type="url"
                        value={formData.thumbnail_url}
                        onChange={(e) => {
                          setFormData({ ...formData, thumbnail_url: e.target.value });
                          // Clear uploaded image if user enters URL
                          setNewImage(null);
                          setPreviewUrl(null);
                        }}
                        placeholder="https://example.com/image.jpg"
                        className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white"
                      />
                    </div>
                  </details>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-gray-300">
                    Products in Package *
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowProductSearch(!showProductSearch)}
                    className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-sm flex items-center gap-1"
                  >
                    <Plus size={14} />
                    Add Product
                  </button>
                </div>

                {showProductSearch && (
                  <div className="mb-4 p-3 bg-gray-800 border border-gray-700 rounded-lg">
                    <div className="relative mb-2">
                      <Search className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Search by product name or SKU..."
                        className="w-full pl-9 pr-3 py-2 bg-gray-900 border border-gray-700 rounded text-white text-sm"
                        autoFocus
                      />
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-1">
                      {loadingProducts ? (
                        <div className="text-center py-4 text-gray-400 text-sm">
                          Loading products...
                        </div>
                      ) : filteredProducts.length === 0 ? (
                        <div className="text-center py-4 text-gray-400 text-sm">
                          {searchTerm ? 'No products found matching your search' : 'No products available'}
                        </div>
                      ) : (
                        filteredProducts.slice(0, 10).map(product => (
                          <button
                            key={product.id}
                            type="button"
                            onClick={() => addProduct(product)}
                            className="w-full text-left px-3 py-2 hover:bg-gray-700 rounded text-sm text-white transition-colors"
                          >
                            <div className="font-medium">{product.manufacturer_model_number}</div>
                            <div className="text-xs text-gray-400">
                              {formatCurrency(Number(product.our_price))} • {product.sku}
                            </div>
                          </button>
                        ))
                      )}
                      {!loadingProducts && filteredProducts.length > 10 && (
                        <div className="text-center py-2 text-gray-400 text-xs">
                          Showing first 10 results. Refine your search to see more.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {packageItems.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-4">
                    No products added yet
                  </p>
                ) : (
                  <div className="space-y-2">
                    {packageItems.map(item => {
                      const hasLabor = item.product?.labor_phase_id && (item.product?.default_labor_hours || 0) > 0;
                      return (
                        <div key={item.product_id} className="p-3 bg-gray-800 border border-gray-700 rounded-lg">
                          <div className="flex items-center gap-3">
                            <div className="flex-1">
                              <div className="font-medium text-white">
                                {item.product?.manufacturer_model_number}
                              </div>
                              <div className="text-xs text-gray-400">
                                <label className="flex items-center gap-2">Package unit price
                                  <input type="number" min="0" step="0.01" value={item.package_unit_price ?? 0} onChange={e => setPackageItems(prev => prev.map(row => row.product_id === item.product_id ? { ...row, package_unit_price: Number(e.target.value) } : row))} className="w-24 px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white" />
                                </label>
                              </div>
                              {hasLabor && (
                                <div className="text-xs text-blue-400 mt-1">
                                  Labor: {item.product?.labor_phases?.name} - {item.product?.default_labor_hours}h
                                  {item.product?.labor_cost ? ` (${formatCurrency(item.product.labor_cost)})` : ''}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min="1"
                                aria-label="Package quantity"
                                value={item.quantity || ''}
                                onChange={(e) => updateQuantity(item.product_id, e.target.value)}
                                onBlur={(e) => {
                                  if (e.target.value === '' || parseInt(e.target.value) < 1) {
                                    updateQuantity(item.product_id, '1');
                                  }
                                }}
                                className="w-16 px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white text-sm text-center"
                              />
                              <span className="text-sm text-gray-400 w-20 text-right">
                                {formatCurrency(packageItemTotal(item))}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeProduct(item.product_id)}
                                className="text-red-400 hover:text-red-300 p-1"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </div>
                          {(
                            <div className="mt-2 pt-2 border-t border-gray-700 space-y-2">
                              <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={item.include_labor}
                                  onChange={() => toggleIncludeLabor(item.product_id)}
                                  className="rounded border-gray-600 bg-gray-900 text-blue-600 focus:ring-blue-600 focus:ring-offset-gray-800"
                                />
                                <span>Include labor for this item</span>
                              </label>
                              {item.include_labor && (
                                <div className="pl-6 space-y-2">
                                  {!item.use_custom_labor ? (
                                    <div className="space-y-2">
                                      <div className="text-xs text-gray-400">
                                        Using product default: {item.product?.labor_phases?.name} - {item.product?.default_labor_hours}h × {Math.max(item.quantity, 1)} = ${(Number(item.product?.labor_cost || 0) * Math.max(item.quantity, 1)).toFixed(2)}
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => toggleCustomLabor(item.product_id)}
                                        className="text-xs text-blue-400 hover:text-blue-300 underline"
                                      >
                                        Use custom labor instead
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="space-y-2">
                                      <div className="flex items-center gap-2">
                                        <label className="text-xs text-gray-400 w-20">Labor Phase:</label>
                                        <select
                                          value={item.labor_phase_id || ''}
                                          onChange={(e) => updateLaborPhase(item.product_id, e.target.value)}
                                          className="flex-1 px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white text-xs"
                                        >
                                          {laborPhases.map(phase => (
                                            <option key={phase.id} value={phase.id}>
                                              {phase.name} (${phase.hourly_rate}/hr)
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                        <label className="flex items-center gap-2 text-xs text-gray-400">
                                          <span className="w-20">Labor Hours:</span>
                                          <input
                                            type="text"
                                            inputMode="decimal"
                                            value={item.labor_hours ?? ''}
                                            onChange={(e) => updateLaborHours(item.product_id, e.target.value)}
                                            className="w-20 px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white text-xs"
                                          />
                                        </label>
                                        <select
                                          aria-label="Apply labor"
                                          value={item.package_labor_per_line ? 'line' : 'unit'}
                                          onChange={e => {
                                            const perLine = e.target.value === 'line';
                                            setPackageItems(prev => prev.map(row => row.product_id === item.product_id
                                              ? { ...row, package_labor_per_line: perLine }
                                              : row));
                                          }}
                                          className="px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white text-xs"
                                        >
                                          <option value="unit">Per unit</option>
                                          <option value="line">For this line</option>
                                        </select>
                                      </div>
                                      <label className="flex items-center gap-2 text-xs text-gray-400">Labor rate / hr
                                        <input type="number" min="0" step="0.01" value={item.package_labor_rate ?? 0} onChange={e => setPackageItems(prev => prev.map(row => row.product_id === item.product_id ? { ...row, package_labor_rate: Number(e.target.value) } : row))} className="w-24 px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white" />
                                      </label>
                                      <button
                                        type="button"
                                        onClick={() => toggleCustomLabor(item.product_id)}
                                        className="text-xs text-blue-400 hover:text-blue-300 underline"
                                      >
                                        Use product default labor
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-gray-800 border border-gray-700 rounded-lg">
                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    Package Selling Price *
                  </label>
                  <div className="text-lg font-semibold text-white">{formatCurrency(totalIndividualPrice)}</div>
                  <p className="text-xs text-gray-500 mt-1">Adjust the package's individual product prices or labor to reach the desired total. Master catalog values stay unchanged.</p>
                </div>

                <div className="space-y-1">
                  <div className="text-sm text-gray-400">Calculated Total (Items + Labor):</div>
                  <div className="text-lg font-semibold text-white">
                    {formatCurrency(totalIndividualPrice)}
                  </div>
                  {legacyPriceNeedsReview && Math.abs(savings) >= 0.005 && (
                    <label className="flex items-start gap-2 text-sm text-yellow-400">
                      <input type="checkbox" checked={acceptLegacyPriceChange} onChange={e => setAcceptLegacyPriceChange(e.target.checked)} />
                      Previous package price: {formatCurrency(Number(formData.package_price))}. Adjust individual prices to match it, or confirm saving the new total.
                    </label>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="is_active"
                  checked={formData.is_active}
                  onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                  className="rounded border-gray-700 bg-gray-800 text-blue-600 focus:ring-blue-600"
                />
                <label htmlFor="is_active" className="text-sm text-gray-300">
                  Active (available for selection)
                </label>
              </div>
            </>
          )}
        </form>

        <div className="flex items-center justify-end gap-2 sm:gap-3 p-3 sm:p-6 border-t border-gray-700">
          <button
            type="button"
            onClick={onClose}
            className="px-3 sm:px-4 py-2 text-sm sm:text-base text-gray-300 hover:text-white touch-manipulation"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving || loading || !packageReady}
            className="px-4 sm:px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium flex items-center gap-2 disabled:bg-gray-600 disabled:cursor-not-allowed text-sm sm:text-base touch-manipulation"
          >
            <Save size={14} className="sm:w-4 sm:h-4" />
            {saving ? 'Saving...' : 'Save Package'}
          </button>
        </div>
      </div>
    </div>
  );
}
