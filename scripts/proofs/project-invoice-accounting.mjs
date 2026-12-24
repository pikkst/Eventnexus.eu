// PAY-001 synthetic accounting contract. Not imported by the application.
// This projects already verified records; it grants no authority to issue or settle invoices.
const id = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value);
const MAX_MINOR = 999_999_999_999;
const money = (value) =>
  Number.isSafeInteger(value) && value > 0 && value <= MAX_MINOR;
const date = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  value >= '2000-01-01' &&
  value <= '2100-12-31' &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const exact = (obj, keys) =>
  obj !== null &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length &&
  keys.every((key) => Object.hasOwn(obj, key));
const fail = (reason) => ({ kind: 'invalid', reason });

// Parse canonical EUR decimal input without floating-point multiplication.
export function parseEuroMinor(value) {
  if (
    typeof value !== 'string' ||
    !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value)
  )
    return null;
  const [whole, fraction = ''] = value.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return money(minor) ? minor : null;
}

// Strict, single accepted quote version, multiple externally issued invoices,
// and already-verified receipt allocations. Unknown/refund/dispute records fail closed.
// Real identity, authenticity, evidence ownership, persistence and concurrency
// are separate future database and admin operation gates.
export function projectInvoiceAccounting(quote, invoices, receipts) {
  if (
    !exact(quote, [
      'id',
      'projectId',
      'customerId',
      'version',
      'currency',
      'totalMinor',
      'status',
    ]) ||
    !id(quote.id) ||
    !id(quote.projectId) ||
    !id(quote.customerId) ||
    !Number.isSafeInteger(quote.version) ||
    quote.version < 1 ||
    quote.currency !== 'EUR' ||
    !money(quote.totalMinor) ||
    quote.status !== 'accepted'
  )
    return fail('quote');
  if (
    !Array.isArray(invoices) ||
    invoices.length > 100 ||
    !Array.isArray(receipts) ||
    receipts.length > 1000
  )
    return fail('bounds');
  const byInvoice = new Map();
  const invoiceReferences = new Set();
  let invoicedMinor = 0;
  for (const invoice of invoices) {
    if (
      !exact(invoice, [
        'id',
        'projectId',
        'customerId',
        'quoteId',
        'quoteVersion',
        'currency',
        'amountMinor',
        'reference',
        'dueDate',
      ]) ||
      !id(invoice.id) ||
      !id(invoice.reference) ||
      invoice.projectId !== quote.projectId ||
      invoice.customerId !== quote.customerId ||
      invoice.quoteId !== quote.id ||
      invoice.quoteVersion !== quote.version ||
      invoice.currency !== quote.currency ||
      !money(invoice.amountMinor) ||
      !date(invoice.dueDate) ||
      byInvoice.has(invoice.id) ||
      invoiceReferences.has(invoice.reference)
    )
      return fail('invoice');
    // Check bounded addition before computing; never allocate beyond accepted quote.
    if (invoice.amountMinor > quote.totalMinor - invoicedMinor)
      return fail('overquoted');
    invoicedMinor += invoice.amountMinor;
    invoiceReferences.add(invoice.reference);
    byInvoice.set(invoice.id, {
      amountMinor: invoice.amountMinor,
      paidMinor: 0,
    });
  }
  const receiptIds = new Set();
  const evidenceIds = new Set();
  let paidMinor = 0;
  for (const receipt of receipts) {
    if (
      !exact(receipt, [
        'id',
        'projectId',
        'customerId',
        'invoiceId',
        'currency',
        'amountMinor',
        'evidenceId',
        'verifiedOn',
      ]) ||
      !id(receipt.id) ||
      !id(receipt.evidenceId) ||
      receipt.projectId !== quote.projectId ||
      receipt.customerId !== quote.customerId ||
      receipt.currency !== quote.currency ||
      !money(receipt.amountMinor) ||
      !date(receipt.verifiedOn) ||
      receiptIds.has(receipt.id) ||
      evidenceIds.has(receipt.evidenceId)
    )
      return fail('receipt');
    const invoice = byInvoice.get(receipt.invoiceId);
    if (!invoice) return fail('unknown_invoice');
    if (receipt.amountMinor > invoice.amountMinor - invoice.paidMinor)
      return fail('overpaid');
    invoice.paidMinor += receipt.amountMinor;
    paidMinor += receipt.amountMinor;
    receiptIds.add(receipt.id);
    evidenceIds.add(receipt.evidenceId);
  }
  return {
    kind: 'projected',
    currency: quote.currency,
    quoteMinor: quote.totalMinor,
    invoicedMinor,
    uninvoicedMinor: quote.totalMinor - invoicedMinor,
    paidMinor,
    outstandingInvoicedMinor: invoicedMinor - paidMinor,
    invoices: [...byInvoice].map(([invoiceId, item]) => ({
      invoiceId,
      ...item,
      outstandingMinor: item.amountMinor - item.paidMinor,
      state:
        item.paidMinor === 0
          ? 'unpaid'
          : item.paidMinor === item.amountMinor
            ? 'settled'
            : 'partial',
    })),
  };
}
