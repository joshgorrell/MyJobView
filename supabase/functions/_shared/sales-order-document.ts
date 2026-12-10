interface SalesOrderDocument {
  number: string;
  title: string;
  company: string;
  customer: string;
  date: string;
  total: number;
  areas: { name: string; items: { description: string; quantity: number }[] }[];
  changes: { number: string; title: string }[];
}

function escapeText(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

export function renderSalesOrderDocument(order: SalesOrderDocument) {
  const subject = `Sales Order ${order.number} — ${order.company}`.replace(/[\r\n]+/g, ' ');
  const filename = `Sales-Order-${order.number.replace(/[^a-z0-9_-]/gi, '-')}.html`;
  const total = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(order.total);
  const scope = order.areas.map(area => `
    <section><h3>${escapeText(area.name)}</h3>
      <table><thead><tr><th scope="col">Description</th><th scope="col">Qty</th></tr></thead>
      <tbody>${area.items.map(item => `<tr><td>${escapeText(item.description)}</td><td>${escapeText(item.quantity)}</td></tr>`).join('')}</tbody></table>
    </section>`).join('');
  const changes = order.changes.map(change => `<li>${escapeText(change.number)} — ${escapeText(change.title)}</li>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeText(subject)}</title>
    <style>
      @page { margin: .6in }
      body { font: 15px system-ui, sans-serif; color: #17253a; margin: 2rem auto; max-width: 760px; padding: 0 1rem; overflow-wrap: anywhere }
      header { border-bottom: 2px solid #245a91; padding-bottom: 1rem }
      p { margin: .45rem 0 }
      h1 { margin: .25rem 0 }
      h2, h3 { break-after: avoid }
      table { width: 100%; border-collapse: collapse }
      th, td { text-align: left; padding: .4rem; border-bottom: 1px solid #b9c6d2 }
      th:last-child, td:last-child { text-align: right; width: 5rem }
      tr, .total { break-inside: avoid }
      .total { margin: 1rem 0; font-size: 1.25rem; text-align: right }
      .print-action { margin-bottom: 1rem; font: inherit; cursor: pointer }
      @media print { body { margin: 0; padding: 0 } .print-action { display: none } }
    </style></head>
    <body><header><p>${escapeText(order.company)}</p><h1>Sales Order ${escapeText(order.number)}</h1>
      <p>${escapeText(order.title)}</p><p>${escapeText(order.customer)} · ${escapeText(order.date)}</p>
    </header><p class="total"><strong>Total ${total}</strong></p>
    ${scope ? `<h2>Order Items</h2>${scope}` : ''}
    ${changes ? `<h2>Approved Change Orders</h2><ul>${changes}</ul>` : ''}
    </body></html>`;
  return { subject, filename, html };
}
