CREATE FUNCTION public.get_sales_order_purchasing_progress(p_sales_order_id uuid)
RETURNS TABLE (
  line_id uuid, requested numeric, ordered numeric, draft numeric,
  awaiting_staging numeric, needs_sourcing numeric, events jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH sold AS (
    SELECT li.id, li.quantity, so.organization_id
    FROM public.sales_orders so
    JOIN public.proposal_line_items li ON li.proposal_id = so.proposal_id
      AND li.organization_id = so.organization_id
    WHERE so.id = p_sales_order_id AND so.organization_id = public.get_user_org_id()
      AND li.product_id IS NOT NULL AND NOT coalesce(li.is_hidden, false)
      AND li.quantity > 0
  ), commitments AS (
    SELECT a.proposal_line_item_id AS line_id, a.quantity, p.status,
      i.id AS po_item_id, p.id AS po_id, p.po_number, v.vendor_name,
      p.submitted_at, p.submitted_by,
      CASE WHEN (SELECT count(*) FROM public.po_line_allocations other WHERE other.po_item_id = i.id) = 1
           THEN least(a.quantity, coalesce(i.quantity_received, 0)) ELSE 0 END AS received
    FROM sold
    JOIN public.po_line_allocations a ON a.proposal_line_item_id = sold.id
      AND a.organization_id = sold.organization_id AND a.sales_order_id = p_sales_order_id
    JOIN public.po_items i ON i.id = a.po_item_id AND i.organization_id = a.organization_id
    JOIN public.purchase_orders p ON p.id = i.po_id AND p.organization_id = a.organization_id
    LEFT JOIN public.vendors v ON v.id = p.vendor_id AND v.organization_id = a.organization_id
    WHERE p.document_type = 'po' AND p.status IN ('draft', 'submitted', 'sent', 'partial', 'received')
  ), requests AS (
    SELECT i.proposal_line_item_id AS line_id, i.quantity_requested,
      r.created_at, r.requested_by,
      r.status IN ('pending', 'approved') AND i.purchase_order_id IS NULL
        AND coalesce(i.ordered_status, '') NOT IN ('received', 'ordered', 'rejected') AS active
    FROM sold
    JOIN public.product_request_items i ON i.proposal_line_item_id = sold.id
      AND i.organization_id = sold.organization_id
    JOIN public.product_requests r ON r.id = i.request_id AND r.organization_id = i.organization_id
    WHERE r.sales_order_id = p_sales_order_id
  ), history AS (
    SELECT r.line_id, r.created_at AS at, jsonb_build_object(
      'kind', 'Requested', 'at', r.created_at, 'quantity', r.quantity_requested,
      'employee', nullif(concat_ws(' ', employee.first_name, employee.last_name), '')
    ) AS entry
    FROM requests r LEFT JOIN public.profiles employee ON employee.id = r.requested_by
      AND employee.organization_id = public.get_user_org_id()
    UNION ALL
    SELECT c.line_id, c.submitted_at, jsonb_build_object(
      'kind', CASE WHEN c.status = 'draft' THEN 'Draft PO' ELSE 'Ordered' END,
      'at', c.submitted_at, 'quantity', c.quantity,
      'employee', nullif(concat_ws(' ', employee.first_name, employee.last_name), ''),
      'po_id', CASE WHEN public.can_manage_purchasing() THEN c.po_id END,
      'po_number', c.po_number, 'vendor', c.vendor_name
    )
    FROM commitments c LEFT JOIN public.profiles employee ON employee.id = c.submitted_by
      AND employee.organization_id = public.get_user_org_id()
    UNION ALL
    SELECT c.line_id, b.created_at, jsonb_build_object(
      'kind', 'Received', 'at', b.created_at, 'quantity', l.quantity,
      'employee', nullif(concat_ws(' ', employee.first_name, employee.last_name), ''),
      'location', w.name
    )
    FROM commitments c
    JOIN public.purchase_receipt_lines l ON l.po_item_id = c.po_item_id
    JOIN public.purchase_receipt_batches b ON b.id = l.batch_id AND b.po_id = c.po_id
      AND b.organization_id = public.get_user_org_id()
    LEFT JOIN public.profiles employee ON employee.id = b.created_by AND employee.organization_id = b.organization_id
    LEFT JOIN public.warehouses w ON w.id = b.warehouse_id AND w.organization_id = b.organization_id
    WHERE c.received > 0
  ), counts AS (
    SELECT sold.id, sold.quantity,
      coalesce(p.ordered, 0) AS ordered, coalesce(p.draft, 0) AS draft,
      coalesce(p.received, 0) AS received,
      least(coalesce(r.requested, 0), greatest(sold.quantity - coalesce(p.ordered, 0) - coalesce(p.draft, 0), 0)) AS requested
    FROM sold
    LEFT JOIN LATERAL (
      SELECT sum(c.quantity) FILTER (WHERE c.status <> 'draft') AS ordered,
        sum(c.quantity) FILTER (WHERE c.status = 'draft') AS draft,
        sum(c.received) AS received
      FROM commitments c WHERE c.line_id = sold.id
    ) p ON true
    LEFT JOIN LATERAL (
      SELECT sum(requests.quantity_requested) AS requested FROM requests
      WHERE requests.line_id = sold.id AND requests.active
    ) r ON true
  )
  SELECT c.id, c.requested, c.ordered, c.draft, c.received,
    greatest(c.quantity - c.requested - c.ordered - c.draft, 0),
    coalesce((SELECT jsonb_agg(h.entry ORDER BY h.at NULLS LAST) FROM history h WHERE h.line_id = c.id), '[]'::jsonb)
  FROM counts c;
$$;

REVOKE ALL ON FUNCTION public.get_sales_order_purchasing_progress(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_order_purchasing_progress(uuid) TO authenticated;
