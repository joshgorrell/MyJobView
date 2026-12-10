import type { ReactNode } from 'react';
import { Image as ImageIcon } from 'lucide-react';

export function ProductOverviewCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-gray-200 bg-white p-3">
      <h3 className="mb-2 text-sm font-semibold text-gray-900">{title}</h3>
      {children}
    </section>
  );
}

export function ProductOverviewIdentity({ photo, children, photoEditor }: {
  photo: ReactNode;
  children: ReactNode;
  photoEditor?: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-xl border border-gray-200 bg-white p-3">
      <div className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-start gap-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4">
        {photo}
        <div className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold text-gray-900">Product information</h3>
          <div className="grid min-w-0 grid-cols-1 gap-x-5 gap-y-2 md:grid-cols-2">
            {children}
          </div>
        </div>
        {photoEditor && <div className="col-span-full min-w-0">{photoEditor}</div>}
      </div>
    </section>
  );
}

export function ProductOverviewPhoto({ src, alt }: { src?: string | null; alt: string }) {
  return src ? (
    <img src={src} alt={alt} className="aspect-square w-full rounded-lg border border-gray-200 bg-white object-contain" />
  ) : (
    <div className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-lg border border-gray-200 bg-gray-50 text-gray-500">
      <ImageIcon className="h-4 w-4" aria-hidden="true" />
      <span className="text-xs">No photo</span>
    </div>
  );
}

export function ProductOverviewMetrics({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-2 md:grid-cols-3">{children}</div>;
}

export function ProductOverviewValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2 py-1 text-xs">
      <span className="text-gray-500">{label}</span>
      <span className="min-w-0 break-words text-right font-medium">{children ?? '—'}</span>
    </div>
  );
}
