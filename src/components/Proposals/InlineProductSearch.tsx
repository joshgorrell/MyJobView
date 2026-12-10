import ProductStatusNotice from '../Products/ProductStatusNotice';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Package, Clock } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Product } from '../../lib/types';
import { useAuth } from '../../contexts/AuthContext';

export interface ProductPackageItem {
  id: string;
  product_id: string;
  quantity: number;
  include_labor: boolean;
  package_unit_price?: number | null;
  package_labor_phase_id?: string | null;
  package_labor_hours?: number | null;
  package_labor_rate?: number | null;
  package_labor_per_line?: boolean;
  product?: {
    id: string;
    sku: string;
    manufacturer_model_number?: string | null;
    name: string;
    our_price?: number;
    cost?: number;
    unit: string;
    is_taxable: boolean;
    is_active?: boolean;
    is_discontinued?: boolean;
    description?: string | null;
    item_type?: string | null;
    labor_phase_id?: string | null;
    default_labor_hours?: number | null;
    labor_phases?: { default_price?: number | null } | null;
  };
}

export interface ProductPackage {
  id: string;
  package_name: string;
  package_sku?: string;
  description?: string;
  package_price?: number;
  is_price_override: boolean;
  is_active: boolean;
  items?: ProductPackageItem[];
}

function matchesPackageSearch(pkg: ProductPackage, query: string): boolean {
  const term = query.trim().toLowerCase();
  return Boolean(term && [pkg.package_sku, pkg.package_name, pkg.description].some(value => value?.toLowerCase().includes(term)));
}

function isSelectablePackage(pkg: ProductPackage): boolean {
  return Boolean(pkg.is_active && pkg.items?.length && pkg.items.every(item =>
    item.product?.is_active === true && Number.isFinite(item.quantity) && item.quantity > 0
  ));
}

export { matchesPackageSearch };

export async function loadSearchPackages(companyId: string): Promise<ProductPackage[]> {
      const { data: pkgData, error: pkgError } = await supabase
        .from('product_packages')
        .select('id, package_name, package_sku, description, package_price, is_price_override, is_active')
        .eq('company_id', companyId)
        .eq('is_active', true)
        .order('package_name');

      if (pkgError) throw pkgError;

      const packagesWithItems = await Promise.all(
        (pkgData || []).map(async (pkg) => {
          const { data: items, error: itemsError } = await supabase
            .from('product_package_items')
            .select('id, product_id, quantity, include_labor, package_unit_price, package_labor_phase_id, package_labor_hours, package_labor_rate, package_labor_per_line, product:products(id, sku, manufacturer_model_number, name, description, our_price, cost, unit, is_taxable, is_active, is_discontinued, item_type, labor_phase_id, default_labor_hours, labor_phases(default_price))')
            .eq('package_id', pkg.id)
            .order('sort_order').overrideTypes<ProductPackageItem[], { merge: false }>();
          if (itemsError) {
            console.error('Error loading package items:', itemsError);
            return { ...pkg, items: [] };
          }
          return { ...pkg, items: items || [] };
        })
      );

      return packagesWithItems.filter(isSelectablePackage);
}

type DropdownItem =
  | { kind: 'product'; data: Product }
  | { kind: 'package'; data: ProductPackage }
  | { kind: 'recent'; data: Product };

interface InlineProductSearchProps {
  value: string;
  onChange: (value: string) => void;
  onProductSelect: (product: Product) => void;
  onPackageSelect?: (pkg: ProductPackage) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onTabAfterSelect?: () => void;
  className?: string;
  placeholder?: string;
  autoFocus?: boolean;
  dataRoomId?: string;
  searchCatalog?: boolean;
}

export default function InlineProductSearch({
  value,
  onChange,
  onProductSelect,
  onPackageSelect,
  onKeyDown,
  onTabAfterSelect,
  className,
  placeholder,
  autoFocus,
  dataRoomId,
  searchCatalog = false
}: InlineProductSearchProps) {
  const { profile: _profile, companySettings } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [packages, setPackages] = useState<ProductPackage[]>([]);
  const [recentProducts, setRecentProducts] = useState<Product[]>([]);
  const [dropdownItems, setDropdownItems] = useState<DropdownItem[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const justSelectedRef = useRef(false);
  const [catalogFocused, setCatalogFocused] = useState(false);
  const [catalogResults, setCatalogResults] = useState<{ query: string; products: Product[]; failed?: boolean } | null>(null);
  const catalogQuery = value.trim();
  const catalogStatus = catalogResults?.query === catalogQuery ? catalogResults : null;
  const showCatalogStatus = searchCatalog && catalogFocused && Boolean(catalogQuery) && !dropdownItems.length;
  const [dropdownPosition, setDropdownPosition] = useState<React.CSSProperties>();

  useEffect(() => {
    if (!searchCatalog) loadProducts();
    if (onPackageSelect) {
      loadPackages();
    }
  }, [companySettings?.id, searchCatalog]);

  useEffect(() => {
    const query = value.trim();
    if (!searchCatalog || !catalogFocused || !companySettings?.id || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const pattern = JSON.stringify('%' + query.replace(/[\\%_]/g, '\\$&') + '%');
      const { data, error } = await supabase.from('products')
        .select('*')
        .eq('company_id', companySettings.id)
        .eq('is_active', true)
        .or(`manufacturer_model_number.ilike.${pattern},sku.ilike.${pattern},name.ilike.${pattern},description.ilike.${pattern}`)
        .order('sku')
        .limit(8)
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error) console.error('Error searching product catalog:', error);
      setCatalogResults({ query, products: data || [], failed: Boolean(error) });
    }, 175);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchCatalog, catalogFocused, companySettings?.id, value]);

  useEffect(() => {
    if (!searchCatalog || (!showDropdown && !showCatalogStatus)) return;
    function positionDropdown() {
      const input = inputRef.current;
      if (!input) return;
      const rect = input.getBoundingClientRect();
      const width = Math.min(Math.max(rect.width, 280), window.innerWidth - 16);
      const below = window.innerHeight - rect.bottom;
      const above = rect.top;
      const openAbove = below < 220 && above > below;
      setDropdownPosition({
        position: 'fixed',
        left: Math.min(rect.left, window.innerWidth - width - 8),
        width,
        maxHeight: Math.min(300, Math.max(0, (openAbove ? above : below) - 8)),
        ...(openAbove ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      });
    }
    positionDropdown();
    window.addEventListener('resize', positionDropdown);
    window.addEventListener('scroll', positionDropdown, true);
    return () => {
      window.removeEventListener('resize', positionDropdown);
      window.removeEventListener('scroll', positionDropdown, true);
    };
  }, [searchCatalog, showDropdown, showCatalogStatus]);

  useEffect(() => {
    if (value.length >= 1) {
      const query = value.toLowerCase();

      const availableProducts = searchCatalog
        ? (catalogResults?.query === value.trim() ? catalogResults.products : [])
        : products;
      const filteredProducts: DropdownItem[] = availableProducts
        .filter(p =>
          p.manufacturer_model_number?.toLowerCase().includes(query.trim()) ||
          p.sku?.toLowerCase().includes(query.trim()) ||
          p.name?.toLowerCase().includes(query.trim()) ||
          p.description?.toLowerCase().includes(query.trim())
        )
        .slice(0, 8)
        .map(p => ({ kind: 'product', data: p }));

      const filteredPackages: DropdownItem[] = onPackageSelect
        ? packages
            .filter(pkg => matchesPackageSearch(pkg, query))
            .slice(0, 4)
            .map(pkg => ({ kind: 'package', data: pkg }))
        : [];

      const combined = [...filteredProducts, ...filteredPackages];
      setDropdownItems(combined);
      setShowDropdown(combined.length > 0 && (!searchCatalog || catalogFocused));
      setSelectedIndex(0);
    } else {
      setDropdownItems([]);
      setShowDropdown(false);
    }
  }, [value, products, packages, searchCatalog, catalogFocused, catalogResults]);

  async function loadProducts() {
    try {
      const { data, error } = await supabase
        .from('products')
        .select('*')
        .eq('company_id', companySettings?.id)
        .eq('is_active', true)
        .order('sku');

      if (error) throw error;
      setProducts(data || []);
    } catch (error) {
      console.error('Error loading products:', error);
    }
  }

  async function loadPackages() {
    try {
      if (!companySettings?.id) { setPackages([]); return; }
      setPackages(await loadSearchPackages(companySettings.id));

    } catch (error) {
      console.error('Error loading packages:', error);
    }
  }

  const loadRecentProducts = useCallback(async () => {
    if (recentProducts.length > 0) return;
    setLoadingRecent(true);
    try {
      const { data } = await supabase
        .rpc('get_recently_used_products', {
          p_company_id: companySettings?.id,
          p_limit: 6
        });
      if (data && data.length > 0) {
        const ids = data.map((r: any) => r.product_id || r.id).filter(Boolean);
        if (ids.length > 0) {
          const { data: prods } = await supabase
            .from('products')
            .select('*')
            .in('id', ids)
            .eq('is_active', true);
          setRecentProducts(prods || []);
        }
      }
    } catch {
      // recent products are optional
    } finally {
      setLoadingRecent(false);
    }
  }, [companySettings?.id, recentProducts.length]);

  function handleFocus() {
    if (searchCatalog) setCatalogFocused(true);
    if (value.length >= 1 && dropdownItems.length > 0) {
      setShowDropdown(true);
    } else if (value.length === 0) {
      loadRecentProducts();
      if (recentProducts.length > 0) {
        setDropdownItems(recentProducts.map(p => ({ kind: 'recent', data: p })));
        setShowDropdown(true);
        setSelectedIndex(0);
      }
    }
  }

  useEffect(() => {
    if (value.length === 0 && recentProducts.length > 0) {
      const items: DropdownItem[] = recentProducts.map(p => ({ kind: 'recent', data: p }));
      setDropdownItems(items);
    }
  }, [recentProducts]);

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (showDropdown && dropdownItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => Math.min(prev + 1, dropdownItems.length - 1));
        return;
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
        return;
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = dropdownItems[selectedIndex];
        if (item) {
          handleSelectItem(item);
          justSelectedRef.current = true;
        }
        return;
      } else if (e.key === 'Tab' && (!searchCatalog || !e.shiftKey)) {
        const item = dropdownItems[selectedIndex];
        if (item) {
          e.preventDefault();
          handleSelectItem(item);
          justSelectedRef.current = true;
          setTimeout(() => {
            if (onTabAfterSelect) {
              onTabAfterSelect();
            }
          }, 10);
        }
        return;
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setShowDropdown(false);
        return;
      }
    }

    if (onKeyDown) {
      onKeyDown(e);
    }
  }

  function handleSelectItem(item: DropdownItem) {
    if (item.kind === 'product' || item.kind === 'recent') {
      onProductSelect(item.data);
    } else if (item.kind === 'package' && onPackageSelect) {
      onPackageSelect(item.data);
    }
    setShowDropdown(false);
    setDropdownItems([]);
  }

  function handleBlur() {
    if (searchCatalog) setCatalogFocused(false);
    setTimeout(() => {
      if (!justSelectedRef.current) {
        setShowDropdown(false);
      }
      justSelectedRef.current = false;
    }, 150);
  }

  const renderDropdown = (dropdown: React.ReactElement) => searchCatalog ? createPortal(dropdown, document.body) : dropdown;

  return (
    <div className="relative flex-1">
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleInputKeyDown}
        onBlur={handleBlur}
        onFocus={handleFocus}
        className={className}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-room-id={dataRoomId}
      />

      {showCatalogStatus && dropdownPosition && renderDropdown(
        <div
          role="status"
          className="z-[100] rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-sm text-gray-300 shadow-2xl"
          style={dropdownPosition}
        >
          {catalogStatus
            ? (catalogStatus.failed ? 'Could not search the catalog. You can still enter a custom item.' : 'No matching catalog items')
            : (companySettings?.id ? 'Searching catalog…' : 'Product catalog unavailable')}
        </div>
      )}

      {showDropdown && dropdownItems.length > 0 && (!searchCatalog || dropdownPosition) && renderDropdown(
        <div
          ref={dropdownRef}
          className={`z-[100] rounded-lg border border-gray-600 bg-gray-800 shadow-2xl overflow-y-auto ${searchCatalog ? '' : 'absolute left-0 mt-1'}`}
          style={searchCatalog ? dropdownPosition : { minWidth: '280px', maxWidth: '420px', maxHeight: '300px' }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {dropdownItems[0]?.kind === 'recent' && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-gray-700">
              <Clock className="w-3 h-3 text-gray-500" />
              <span className="text-[10px] text-gray-500 uppercase tracking-wider font-medium">Recently Used</span>
            </div>
          )}
          {dropdownItems.map((item, index) => (
            item.kind === 'product' || item.kind === 'recent' ? (
              <button
                key={`product-${item.data.id}`}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelectItem(item);
                }}
                className={`w-full text-left px-3 py-2.5 min-h-[44px] flex items-center hover:bg-gray-700 border-b border-gray-700/60 last:border-b-0 transition-colors ${
                  index === selectedIndex ? 'bg-gray-700' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2 w-full">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-white text-sm leading-tight truncate">{item.data.name}</div><ProductStatusNotice product={item.data} />
                    {searchCatalog && item.data.manufacturer_model_number && (
                      <div className="text-gray-400 text-xs mt-0.5">{item.data.manufacturer_model_number}</div>
                    )}
                    {!searchCatalog && item.data.sku && (
                      <div className="text-gray-400 text-xs mt-0.5">
                        {item.data.sku}
                      </div>
                    )}
                  </div>
                  <div className="text-right flex-shrink-0 ml-2">
                    <div className="text-cyan-400 font-semibold text-sm">
                      ${(item.data.our_price ?? (item.data as any).price ?? 0).toFixed(2)}
                    </div>
                  </div>
                </div>
              </button>
            ) : (
              <button
                key={`package-${item.data.id}`}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelectItem(item);
                }}
                className={`w-full text-left px-3 py-2.5 min-h-[44px] flex items-center hover:bg-gray-700 border-b border-gray-700/60 last:border-b-0 transition-colors ${
                  index === selectedIndex ? 'bg-gray-700' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2 w-full">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-900/60 border border-amber-700 rounded text-[9px] font-semibold text-amber-300 uppercase tracking-wide flex-shrink-0">
                        <Package className="w-2.5 h-2.5" />
                        PKG
                      </span>
                      <div className="font-medium text-white text-sm leading-tight truncate">{item.data.package_name}</div>
                    </div>
                    {item.data.package_sku && (
                      <div className="text-gray-400 text-xs mt-0.5">{item.data.package_sku}</div>
                    )}
                  </div>
                  <div className="text-right flex-shrink-0 ml-2">
                    <div className="text-amber-400 font-semibold text-sm">
                      ${item.data.is_price_override && item.data.package_price
                        ? item.data.package_price.toFixed(2)
                        : (item.data.items || []).reduce((sum, i) => sum + (i.product?.our_price || 0) * i.quantity, 0).toFixed(2)
                      }
                    </div>
                    {item.data.items?.some(item => item.product?.is_discontinued) && <ProductStatusNotice product={{ is_discontinued: true }} />}
                    <div className="text-gray-500 text-[10px]">{(item.data.items || []).length} items</div>
                  </div>
                </div>
              </button>
            )
          ))}
          {loadingRecent && (
            <div className="px-3 py-2 text-xs text-gray-500 text-center">Loading...</div>
          )}
        </div>
      )}
    </div>
  );
}
