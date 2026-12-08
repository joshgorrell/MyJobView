import type { ReactNode } from 'react';
import { ProductOverviewCard, ProductOverviewIdentity, ProductOverviewMetrics, ProductOverviewPhoto, ProductOverviewValue } from './ProductOverviewLayout';
import type { ProductDetailPanelData } from './ProductDetailPanel';
const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
type EditableOverviewField = 'modelNumber' | 'sku' | 'itemColor' | 'unitPrice' | 'cost' | 'quantity' | 'unit' | 'laborHours' | 'description';
type OverviewProps = {
  data: ProductDetailPanelData;
  editing?: boolean;
  additionalLabor?: ReactNode;
  primaryPhaseControl?: ReactNode;
  onFieldChange?: (field: EditableOverviewField, value: string) => void;
};
export default function CatalogProductOverview({ data, editing = false, additionalLabor, primaryPhaseControl, onFieldChange }: OverviewProps) {
  const field = (key: EditableOverviewField, label: string, value: string | number | null | undefined, numeric = false) =>
    editing ? <label className="flex items-center justify-between gap-2 text-xs py-0.5" key={key}>
      <span className="text-gray-500 shrink-0">{label}</span>
      <input aria-label={label} type={numeric ? 'number' : 'text'} min={numeric ? 0 : undefined} step={numeric ? 'any' : undefined}
        value={value ?? ''} onChange={e => onFieldChange?.(key, e.target.value)}
        className="w-full min-w-0 max-w-36 rounded border border-gray-300 bg-white text-gray-900 px-2 py-1 text-right text-xs" />
    </label> : row(label, value);
  const row = (label: string, value: string | number | null | undefined) =>
    <ProductOverviewValue label={label}>{value === '' ? undefined : value}</ProductOverviewValue>;

  return <div className="space-y-2">
    <ProductOverviewIdentity photo={<ProductOverviewPhoto src={data.imageUrl} alt={data.productName} />}>
      {row('Manufacturer', data.manufacturerName)}
      {field('modelNumber', 'Model', data.modelNumber)}
      {field('sku', 'SKU', data.sku)}
      {row('Vendor', data.vendorName)}
      {field('itemColor', 'Color', data.itemColor)}
      {row('Category', [data.category, data.subcategory].filter(Boolean).join(' / '))}
    </ProductOverviewIdentity>
    <ProductOverviewMetrics>
      <ProductOverviewCard title="Pricing">
        {field('unitPrice', 'Unit price', editing ? data.unitPrice : money(data.unitPrice), true)}
        {field('cost', 'Cost', editing ? data.cost : money(data.cost), true)}
        {row('Material margin', data.unitPrice > 0 ? `${((data.unitPrice - data.cost) / data.unitPrice * 100).toFixed(1)}%` : null)}
        {row('MSRP', data.msrp != null ? money(data.msrp) : null)}
      </ProductOverviewCard>
      <ProductOverviewCard title="Inventory">
        {row('Type', data.inventoryType)}
        {field('quantity', 'Default quantity', data.quantity, true)}
        {field('unit', 'Unit', data.unit)}
      </ProductOverviewCard>
      <ProductOverviewCard title="Labor">
        {primaryPhaseControl ?? row('Phase', data.laborPhaseName)}
        {field('laborHours', 'Hours / unit', data.laborHours, true)}
        {row('Rate / hour', money(data.laborRate))}
        {row('Labor total', money(data.laborHours * data.laborRate * data.quantity))}
        {additionalLabor}
      </ProductOverviewCard>
    </ProductOverviewMetrics>
    <ProductOverviewCard title="Sales description">
      {editing ? (
        <textarea aria-label="Sales description" value={data.description || ''} onChange={e => onFieldChange?.('description', e.target.value)}
          rows={3} className="w-full rounded-lg border border-gray-300 bg-white p-2 text-base text-gray-900 sm:text-sm" />
      ) : (
        <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{data.description || 'No description.'}</p>
      )}
    </ProductOverviewCard>
    <div className="flex flex-wrap gap-2 empty:hidden">
      {[
        ['Manufacturer', data.manufacturerUrl], ['Supplier', data.supplierUrl],
        ['Product sheet', data.productSheetUrl], ['Install video', data.installVideoUrl],
      ].map(([label, url]) => url && (
        <a key={label} href={url} target="_blank" rel="noopener noreferrer" className="rounded border bg-white px-2 py-1 text-xs text-blue-700">{label}</a>
      ))}
    </div>
  </div>;
}
