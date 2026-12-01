import React, { useRef, useState } from 'react';
import {
  Package, DollarSign, Wrench, Upload, Pencil, ExternalLink,
  FileText, Video, Building2, Tag, Hash, Palette, Gift
} from 'lucide-react';

export interface ProductDetailPanelData {
  productId: string | null;
  productName: string;
  modelNumber?: string | null;
  sku: string | null;
  upc: string | null;
  category: string | null;
  subcategory: string | null;
  inventoryType: string | null;
  itemColor: string | null;
  itemSize: string | null;
  manufacturerName: string | null;
  vendorName?: string | null;
  imageUrl: string | null;
  manufacturerUrl: string | null;
  supplierUrl: string | null;
  productSheetUrl: string | null;
  installVideoUrl: string | null;
  description: string | null;
  specifications: string | null;
  unitPrice: number;
  cost: number;
  msrp: number | null;
  quantity: number;
  unit: string;
  laborHours: number;
  laborRate: number;
  laborPhaseId: string | null;
  laborPhaseName: string | null;
  classId: string | null;
  taskNotes: string | null;
  showTaskNotes: boolean;
  isTaxable: boolean;
  isHidden: boolean;
  isCustomerSupplied: boolean;
}

export interface LaborPhaseOption {
  id: string;
  name: string;
  default_price?: number | null;
}

export interface ClassOption {
  id: string;
  name: string;
  color?: string;
}

interface ProductDetailPanelProps {
  mode: 'view' | 'edit';
  data: ProductDetailPanelData;
  laborPhases?: LaborPhaseOption[];
  classes?: ClassOption[];
  onCreateClass?: (name: string) => Promise<ClassOption | null>;
  previewImageUrl?: string | null;
  imagePasted?: boolean;
  onImageSelect?: (file: File) => void;
  onRequestImage?: () => void;
  showIdentity?: boolean;
  compactDescription?: boolean;
  showClassField?: boolean;
  onChange?: (field: keyof ProductDetailPanelData, value: any) => void;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
}

function CurrencyField({ value, onChange, disabled, className }: { value: number; onChange: (value: number) => void; disabled?: boolean; className: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return <input
    type="text"
    inputMode="decimal"
    value={draft ?? new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value || 0)}
    disabled={disabled}
    onFocus={() => setDraft(String(value || 0))}
    onChange={event => {
      const next = event.target.value.replace(/,/g, '');
      if (!/^-?\d*\.?\d*$/.test(next)) return;
      setDraft(next);
      const parsed = Number(next);
      if (Number.isFinite(parsed)) onChange(parsed);
    }}
    onBlur={() => { if (draft === '') onChange(0); setDraft(null); }}
    className={className + ' text-right tabular-nums'}
  />;
}

export function ProposalClassPicker({ classes, value, onChange, disabled, onCreateClass }: { classes: ClassOption[]; value: string | null; onChange: (value: string | null) => void; disabled?: boolean; onCreateClass?: (name: string) => Promise<ClassOption | null> }) {
  const [classQuery, setClassQuery] = useState('');
  const [classPickerOpen, setClassPickerOpen] = useState(false);
  const [creatingClass, setCreatingClass] = useState(false);
  const name = classQuery.trim();
  const canCreate = !!onCreateClass && !!name && !classes.some(option => option.name.trim().toLowerCase() === name.toLowerCase());
  const classChoices = classes.filter(option => option.name.toLowerCase().includes(classQuery.trim().toLowerCase()));
  return (
    <fieldset disabled={disabled || creatingClass} className="min-w-0">
              <label className="block text-xs text-gray-500 mb-0.5">Class</label>
              <button type="button" aria-expanded={classPickerOpen} onClick={() => { setClassPickerOpen(open => !open); setClassQuery(''); }} className="w-full text-left px-3 py-2 border border-gray-300 rounded text-sm text-gray-900 bg-white break-words">
                {classes.find(option => option.id === value)?.name || (value ? 'Selected class' : 'Unassigned Class')}
              </button>
              {classPickerOpen && <div className="mt-1 border border-gray-200 rounded p-2 space-y-1">
                <input type="search" aria-label="Search classes" value={classQuery} onChange={event => setClassQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setClassPickerOpen(false); } }} className="w-full min-w-0 border border-gray-300 rounded px-2 py-2 text-sm" placeholder="Search classes..." />
                <button type="button" onClick={() => { onChange(null); setClassPickerOpen(false); }} className="w-full text-left px-2 py-2 text-sm text-gray-900">Unassigned Class</button>
                {classChoices.map(option => <button key={option.id} type="button" aria-pressed={value === option.id} onClick={() => { onChange(option.id); setClassPickerOpen(false); }} className="w-full text-left px-2 py-2 text-sm text-gray-900 break-words hover:bg-blue-50">{option.name}</button>)}
                {canCreate && <button type="button" className="w-full text-left px-2 py-2 text-sm font-medium text-blue-700 break-words" onClick={async () => {
                  setCreatingClass(true);
                  try { const created = await onCreateClass?.(name); if (created) { onChange(created.id); setClassPickerOpen(false); } }
                  finally { setCreatingClass(false); }
                }}>+ Create “{name}”</button>}
                {creatingClass && <p role="status" className="text-xs text-gray-500">Creating class...</p>}
                {classChoices.length === 0 && !canCreate && <p className="text-xs text-gray-500">No matching classes.</p>}
              </div>}
            </fieldset>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  if (!value && value !== 0) return null;
  return (
    <div className="flex items-baseline justify-between gap-2 py-1">
      <span className="text-xs text-gray-500 shrink-0">{label}</span>
      <span className="text-xs font-medium text-gray-900 text-right min-w-0 break-words">{value}</span>
    </div>
  );
}

export default function ProductDetailPanel({
  mode,
  data,
  laborPhases = [],
  classes = [],
  onCreateClass,
  previewImageUrl,
  imagePasted,
  onImageSelect,
  onRequestImage,
  showIdentity = true,
  compactDescription = false,
  showClassField = true,
  onChange,
}: ProductDetailPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const materialTotal = data.isCustomerSupplied ? 0 : data.unitPrice * data.quantity;
  const laborTotal = (data.laborHours || 0) * data.quantity * (data.laborRate || 0);
  const totalRevenue = materialTotal + laborTotal;
  const totalCost = data.isCustomerSupplied ? 0 : data.cost * data.quantity;
  const profit = totalRevenue - totalCost;
  const margin = totalRevenue > 0 ? (profit / totalRevenue) * 100 : 0;

  const displayImage = previewImageUrl || data.imageUrl;
  const isEdit = mode === 'edit';

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file && onImageSelect) onImageSelect(file);
  }

  const marginColor = margin >= 30 ? 'text-emerald-700' : margin >= 15 ? 'text-amber-600' : 'text-red-600';
  const marginBg = margin >= 30 ? 'bg-emerald-50 border-emerald-200' : margin >= 15 ? 'bg-amber-50 border-amber-200' : 'bg-red-50 border-red-200';

  return (
    <div className={`grid grid-cols-1 ${compactDescription ? "md:grid-cols-[9rem_minmax(0,1fr)] gap-2" : "lg:grid-cols-[12rem_minmax(0,1fr)] gap-4"}`}>
      {isEdit && (
        <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
      )}

      {/* TOP / LEFT: Image + Product Identity */}
      <div className={`w-full flex min-w-0 gap-2 ${compactDescription ? "md:row-span-2 md:flex-col flex-row" : "lg:row-span-2 flex-row lg:flex-col"}`}>
        {/* Image */}
        <div className={`relative group shrink-0 ${compactDescription ? "w-20 md:w-full" : "w-24 sm:w-36 lg:w-full"}`}>
          {displayImage ? (
            <div className="relative">
              <img
                src={displayImage}
                alt={data.productName}
                className={`w-full ${compactDescription ? "h-20 md:h-24" : "h-24 sm:h-36 lg:h-44"} object-contain bg-white rounded-lg border border-gray-200 shadow-sm ${isEdit && data.productId ? 'cursor-pointer' : ''}`}
                onClick={() => isEdit && data.productId && fileInputRef.current?.click()}
                onError={(e) => {
                  (e.target as HTMLImageElement).src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="200" height="200"%3E%3Crect fill="%23f3f4f6" width="200" height="200"/%3E%3C/svg%3E';
                }}
              />
              {previewImageUrl && (
                <span className="absolute top-1 right-1 text-xs px-1.5 py-1 bg-blue-500 text-white rounded font-medium shadow">
                  {imagePasted ? 'Pasted' : 'New'}
                </span>
              )}
              {isEdit && data.productId && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute bottom-1 right-1 w-7 h-7 bg-white hover:bg-gray-50 rounded-md flex items-center justify-center shadow border border-gray-200 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Pencil className="w-3 h-3 text-gray-600" />
                </button>
              )}
              {!isEdit && onRequestImage && <button type="button" onClick={onRequestImage} aria-label="Change photo"
                className="absolute bottom-1 right-1 w-7 h-7 bg-white hover:bg-gray-50 rounded-md flex items-center justify-center shadow border border-gray-200 opacity-0 group-hover:opacity-100 transition-opacity">
                <Pencil className="w-3 h-3 text-gray-600" />
              </button>}
            </div>
          ) : (
            <div
              role={onRequestImage || (isEdit && data.productId) ? 'button' : undefined}
              tabIndex={onRequestImage || (isEdit && data.productId) ? 0 : undefined}
              onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && (onRequestImage || isEdit)) { e.preventDefault(); if (onRequestImage) onRequestImage(); else fileInputRef.current?.click(); } }}
              onClick={() => onRequestImage ? onRequestImage() : isEdit && data.productId && fileInputRef.current?.click()}
              className={`w-full ${compactDescription ? "h-20 md:h-24" : "h-24 sm:h-36 lg:h-44"} bg-gray-100 rounded-lg border-2 border-dashed border-gray-300 flex flex-col items-center justify-center text-gray-400 ${onRequestImage || (isEdit && data.productId) ? 'cursor-pointer hover:border-blue-400 hover:bg-blue-50' : ''} transition-all`}
            >
              <Upload className="w-6 h-6 mb-1" />
              <span className="text-xs">{onRequestImage ? 'Add photo' : 'No image'}</span>
              {isEdit && <span className="text-xs text-gray-400">Click to upload</span>}
            </div>
          )}
        </div>

        {/* Product identity info + resources (stacked on mobile, beside image on small, below on lg) */}
        <div className="flex-1 lg:flex-none flex flex-col gap-2 min-w-0">
          <div className="bg-white rounded-xl border border-gray-200 p-3 sm:p-4 space-y-1">
            <div className="text-xs font-semibold text-gray-700 flex items-center gap-1 mb-1">
              <Package className="w-4 h-4" /> Product Info
              {data.inventoryType && <span tabIndex={0} aria-label={`Product type: ${data.inventoryType}`} title={`Product type: ${data.inventoryType}`} className="ml-auto inline-flex p-1 rounded text-gray-500 focus:ring-2 focus:ring-blue-500">
                {data.inventoryType.toLowerCase() === 'inventory' ? <Package className="w-3.5 h-3.5" /> : <Tag className="w-3.5 h-3.5" />}
              </span>}
            </div>
            {data.manufacturerName && <InfoRow label="Mfr" value={data.manufacturerName} />}
            {data.modelNumber && <InfoRow label="Model" value={data.modelNumber} />}
            {data.vendorName && <InfoRow label="Vendor" value={data.vendorName} />}
            {data.sku && data.sku !== data.modelNumber && <InfoRow label="Ordering SKU" value={data.sku} />}
            {data.upc && <InfoRow label="UPC" value={data.upc} />}
            {data.msrp && data.msrp > 0 && <InfoRow label="MSRP" value={formatCurrency(data.msrp)} />}
            {data.itemColor && (
              <div className="flex items-baseline gap-1 py-1">
                <Palette className="w-2.5 h-2.5 text-gray-400 shrink-0" />
                <span className="text-xs text-gray-700 truncate">{data.itemColor}</span>
              </div>
            )}

          </div>

          {(data.manufacturerUrl || data.supplierUrl || data.productSheetUrl || data.installVideoUrl) && (
            <div className="bg-gray-50 rounded-lg border border-gray-200 p-2">
              <div className="text-xs font-semibold text-gray-700 mb-1.5">Resources</div>
              <div className="flex flex-wrap gap-1.5">
                {data.manufacturerUrl && (
                  <a href={data.manufacturerUrl} target="_blank" rel="noopener noreferrer"
                    title="Manufacturer" className="flex items-center gap-1 px-1.5 py-1 bg-white border border-gray-200 rounded text-xs text-blue-600 hover:bg-blue-50 transition-colors">
                    <Building2 className="w-3 h-3" /> Mfr
                  </a>
                )}
                {data.supplierUrl && (
                  <a href={data.supplierUrl} target="_blank" rel="noopener noreferrer"
                    title="Supplier" className="flex items-center gap-1 px-1.5 py-1 bg-white border border-gray-200 rounded text-xs text-blue-600 hover:bg-blue-50 transition-colors">
                    <ExternalLink className="w-3 h-3" /> Supplier
                  </a>
                )}
                {data.productSheetUrl && (
                  <a href={data.productSheetUrl} target="_blank" rel="noopener noreferrer"
                    title="Product Sheet" className="flex items-center gap-1 px-1.5 py-1 bg-white border border-gray-200 rounded text-xs text-blue-600 hover:bg-blue-50 transition-colors">
                    <FileText className="w-3 h-3" /> Sheet
                  </a>
                )}
                {data.installVideoUrl && (
                  <a href={data.installVideoUrl} target="_blank" rel="noopener noreferrer"
                    title="Install Video" className="flex items-center gap-1 px-1.5 py-1 bg-white border border-gray-200 rounded text-xs text-blue-600 hover:bg-blue-50 transition-colors">
                    <Video className="w-3 h-3" /> Video
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* CENTER: Product name, description, pricing, labor */}
      <div className={`flex flex-col min-w-0 ${compactDescription ? "gap-2 md:col-start-2" : "gap-4 lg:col-start-2"}`}>
        {/* Name + category strip */}
        {showIdentity && <div>
          <div className="flex items-start gap-2">
            {data.category && (
              <div className="flex items-center gap-1 text-xs text-gray-500 shrink-0 mt-0.5">
                <Hash className="w-3 h-3" />
                <span>{data.category}{data.subcategory ? ` / ${data.subcategory}` : ''}</span>
              </div>
            )}
          </div>
          <h3 className="text-base font-semibold text-gray-900 leading-tight mt-0.5 break-words">{compactDescription ? data.modelNumber || data.sku || data.productName : data.productName}</h3>
          {compactDescription && (data.modelNumber || data.sku) && <p className="text-sm text-gray-600 break-words">{data.productName}</p>}

        </div>}

        {(isEdit || data.description) && <div className={`rounded-xl border border-gray-200 bg-white ${compactDescription ? "p-2" : "p-4"} min-w-0 ${compactDescription ? '' : 'min-h-[8rem]'}`}>
            {isEdit ? (
              <div className="pt-1">
                <label className="block text-xs text-gray-500 mb-0.5">Description</label>
                <textarea
                  value={data.description || ''}
                  onChange={(e) => onChange?.('description', e.target.value)}
                  rows={compactDescription ? 2 : 5}
                  className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 text-gray-900 bg-white resize-y"
                  style={{ minHeight: compactDescription ? undefined : '8rem' }}
                  placeholder="Product description..."
                />
              </div>
            ) : (
              data.description && (
                <div className="pt-1">
                  <span className="text-xs text-gray-500">Description</span>
                  <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap break-words">{data.description}</p>
                </div>
              )
            )}
        </div>}

        {/* Qty + Unit (edit only) */}
        {isEdit && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">Qty</label>
              <input
                type="number"
                value={data.quantity}
                step="0.01"
                onChange={(e) => onChange?.('quantity', parseFloat(e.target.value) || 0)}
                className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 text-gray-900 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">Unit</label>
              <input
                type="text"
                value={data.unit}
                placeholder="ea"
                onChange={(e) => onChange?.('unit', e.target.value)}
                className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 text-gray-900 bg-white"
              />
            </div>
          </div>
        )}

        {/* Material Pricing */}
        <div className={`border rounded-xl ${compactDescription ? "p-2" : "p-4"} ${data.isCustomerSupplied ? 'bg-gray-100 border-gray-300 opacity-60' : 'bg-white border-gray-200'}`}>
          <div className="flex items-center gap-1 text-xs font-semibold text-gray-800 mb-1.5">
            <DollarSign className="w-3 h-3" /> Material
            {data.isCustomerSupplied && <span className="text-amber-600 font-normal">(Customer Supplied)</span>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">Cost</label>
              {isEdit ? (
                <div className="relative">
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-xs">$</span>
                  <CurrencyField value={data.isCustomerSupplied ? 0 : data.cost || 0} disabled={data.isCustomerSupplied} onChange={value => onChange?.('cost', value)} className="w-full pl-5 pr-2 py-1 text-xs border border-blue-300 rounded focus:ring-1 focus:ring-blue-500 text-gray-900 bg-white disabled:bg-gray-100 disabled:text-gray-400" />
                </div>
              ) : (
                <span className="text-base font-semibold text-gray-900">{formatCurrency(data.isCustomerSupplied ? 0 : data.cost)}</span>
              )}
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">Sales Price</label>
              {isEdit ? (
                <div className="relative">
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-xs">$</span>
                  <CurrencyField value={data.isCustomerSupplied ? 0 : data.unitPrice || 0} disabled={data.isCustomerSupplied} onChange={value => onChange?.('unitPrice', value)} className="w-full pl-5 pr-2 py-1 text-xs border border-blue-300 rounded focus:ring-1 focus:ring-blue-500 text-gray-900 bg-white disabled:bg-gray-100 disabled:text-gray-400" />
                </div>
              ) : (
                <span className="text-base font-semibold text-gray-900">{formatCurrency(data.isCustomerSupplied ? 0 : data.unitPrice)}</span>
              )}
            </div>
          </div>
          {(isEdit || data.quantity > 1) && (
            <div className="text-right mt-1">
              <span className="text-xs text-gray-500">Total: </span>
              <span className="text-xs font-bold text-gray-900">{formatCurrency(materialTotal)}</span>
            </div>
          )}
        </div>

        {/* Labor */}
        <div className={`bg-white border border-gray-200 rounded-xl ${compactDescription ? "p-2" : "p-4"}`}>
          <div className="flex items-center gap-1 text-xs font-semibold text-gray-800 mb-1.5">
            <Wrench className="w-3 h-3" /> Labor
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">Hours</label>
              {isEdit ? (
                <input
                  type="number"
                  value={data.laborHours || ''}
                  step="0.25"
                  placeholder="0"
                  onChange={(e) => onChange?.('laborHours', parseFloat(e.target.value) || 0)}
                  className="w-full px-2 py-1 text-xs border border-orange-300 rounded focus:ring-1 focus:ring-orange-400 text-gray-900 bg-white"
                />
              ) : (
                <span className="text-base font-semibold text-gray-900">{data.laborHours || 0} hrs</span>
              )}
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">Rate/hr</label>
              {isEdit ? (
                <div className="relative">
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-xs">$</span>
                  <CurrencyField value={data.laborRate || 0} onChange={value => onChange?.('laborRate', value)} className="w-full pl-5 pr-2 py-1 text-xs border border-orange-300 rounded focus:ring-1 focus:ring-orange-400 text-gray-900 bg-white" />
                </div>
              ) : (
                <span className="text-base font-semibold text-gray-900">{formatCurrency(data.laborRate)}/hr</span>
              )}
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">Phase</label>
              {isEdit ? (
                <select
                  value={data.laborPhaseId || ''}
                  onChange={(e) => onChange?.('laborPhaseId', e.target.value || null)}
                  className="w-full px-1.5 py-1 text-xs border border-orange-300 rounded focus:ring-1 focus:ring-orange-400 text-gray-900 bg-white"
                >
                  <option value="">None</option>
                  {laborPhases.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-medium text-gray-900">{data.laborPhaseName || '—'}</span>
              )}
            </div>
          </div>
          {(isEdit || data.laborHours > 0) && (
            <div className="text-right mt-1">
              <span className="text-xs text-gray-500">Total: </span>
              <span className="text-xs font-bold text-gray-900">{formatCurrency(laborTotal)}</span>
            </div>
          )}
        </div>

        {/* Task Notes (full width) */}
        <details open={!compactDescription || !isEdit}>
          <summary className="cursor-pointer text-xs text-gray-500">Task notes{data.taskNotes ? " (present)" : ""}</summary>
          {isEdit ? (
            <>
              <label className="block text-xs text-gray-500 mb-0.5">Task Notes</label>
              <textarea
                value={data.taskNotes || ''}
                onChange={(e) => onChange?.('taskNotes', e.target.value)}
                rows={2}
                className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 text-gray-900 bg-white resize-none"
                placeholder="Install notes for technicians..."
              />
            </>
          ) : (
            data.taskNotes ? (
              <>
                <label className="block text-xs text-gray-500 mb-0.5">Task Notes</label>
                <p className="text-xs text-gray-700 leading-relaxed line-clamp-3">{data.taskNotes}</p>
              </>
            ) : (
              data.specifications ? (
                <>
                  <label className="block text-xs text-gray-500 mb-0.5">Specifications</label>
                  <p className="text-xs text-gray-700 line-clamp-3">{data.specifications}</p>
                </>
              ) : null
            )
          )}
        </details>
      </div>

      {/* RIGHT / BOTTOM: Financials + edit options */}
      <div className={`w-full grid grid-cols-1 sm:grid-cols-2 ${compactDescription ? "gap-2 md:col-start-2" : "gap-4 lg:col-start-2"}`}>
        {/* Financial summary */}
        <div className={`rounded-xl border ${compactDescription ? "p-2" : "p-4"} min-w-0 ${marginBg}`}>
          <div className="text-xs font-semibold text-gray-700 mb-1.5">Financials</div>
          <div className="space-y-1">
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-gray-500">Revenue</span>
              <span className="text-xs font-bold text-gray-900">{formatCurrency(totalRevenue)}</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-gray-500">Cost</span>
              <span className="text-xs font-medium text-gray-700">{formatCurrency(totalCost)}</span>
            </div>
            <div className="border-t border-gray-200 pt-1 mt-1">
              <div className="flex justify-between items-baseline">
                <span className="text-xs text-gray-500">Profit</span>
                <span className={`text-xs font-bold ${profit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                  {formatCurrency(profit)}
                </span>
              </div>
              <div className="flex justify-between items-baseline mt-0.5">
                <span className="text-xs text-gray-500">Margin</span>
                <span className={`text-base font-semibold ${marginColor}`}>{margin.toFixed(1)}%</span>
              </div>
            </div>
          </div>
        </div>

        {/* Total installed (view mode) */}
        {!isEdit && (data.laborHours > 0) && (
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 min-w-0">
            <div className="text-xs text-gray-500 mb-0.5">Total Installed</div>
            <div className="text-base font-semibold text-gray-900">{formatCurrency(totalRevenue)}</div>
            <div className="text-xs text-gray-400">material + labor</div>
          </div>
        )}

        {/* Edit-only options */}
        {isEdit && (
          <div className="flex flex-col gap-2 flex-1 lg:flex-none">
            {showClassField && <ProposalClassPicker classes={classes} onCreateClass={onCreateClass} value={data.classId} onChange={value => onChange?.('classId', value)} />}

            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={data.isHidden}
                  onChange={(e) => onChange?.('isHidden', e.target.checked)}
                  className="rounded border-gray-300 text-blue-600 w-3.5 h-3.5"
                />
                <span className="text-xs text-gray-600">Hidden from customer</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-not-allowed opacity-60 select-none" title="Managed by tax rules">
                <input
                  type="checkbox"
                  checked={data.isTaxable}
                  disabled
                  className="rounded border-gray-300 text-blue-600 w-3.5 h-3.5 cursor-not-allowed"
                />
                <span className="text-xs text-gray-600">Taxable</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={data.isCustomerSupplied}
                  onChange={(e) => onChange?.('isCustomerSupplied', e.target.checked)}
                  className="rounded border-gray-300 text-amber-600 w-3.5 h-3.5"
                />
                <span className="text-xs text-gray-600 flex items-center gap-1">
                  <Gift className="w-3 h-3 text-amber-500" />
                  Customer Supplied
                </span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={data.showTaskNotes}
                  onChange={(e) => onChange?.('showTaskNotes', e.target.checked)}
                  className="rounded border-gray-300 text-blue-600 w-3.5 h-3.5"
                />
                <span className="text-xs text-gray-600">Show task notes on proposal</span>
              </label>
            </div>
          </div>
        )}

        {/* View mode: additional identifiers */}
        {!isEdit && data.quantity !== 1 && (
          <div className="bg-gray-50 border border-gray-200 rounded-lg p-2 space-y-0.5 flex-1 lg:flex-none">
            {data.quantity !== 1 && <InfoRow label="Qty" value={`${data.quantity} ${data.unit}`} />}
                      </div>
        )}
      </div>
    </div>
  );
}
