import React from 'react';
import ReactDOM from 'react-dom/client';
import { AuthProvider } from '../../src/contexts/AuthContext';
import { FeedbackHost } from '../../src/components/Shared/FeedbackHost';
import PackageForm from '../../src/components/Products/PackageForm';
import SinglePageProductForm from '../../src/components/Products/SinglePageProductForm';
import { ProductDetailModal } from '../../src/components/Products/ProductDetailModal';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
const dialog = params.has('edit-package')
  ? <PackageForm packageId="package-fixture" onClose={() => {}} onSave={() => { document.title = 'Package saved'; }} />
  : params.has('add-product')
    ? <SinglePageProductForm onClose={() => { document.title = 'Product form closed'; }} onSave={() => {}} />
    : <ProductDetailModal productId="product-fixture" onClose={() => { document.title = 'Product closed'; }} />;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <AuthProvider>{dialog}<FeedbackHost /></AuthProvider>,
);
