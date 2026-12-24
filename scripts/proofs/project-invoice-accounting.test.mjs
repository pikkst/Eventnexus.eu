import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEuroMinor,
  projectInvoiceAccounting as project,
} from './project-invoice-accounting.mjs';
const quote = () => ({
  id: 'quote-1',
  projectId: 'project-1',
  customerId: 'customer-1',
  version: 1,
  currency: 'EUR',
  totalMinor: 100000,
  status: 'accepted',
});
const invoice = (x = {}) => ({
  id: 'invoice-1',
  projectId: 'project-1',
  customerId: 'customer-1',
  quoteId: 'quote-1',
  quoteVersion: 1,
  currency: 'EUR',
  amountMinor: 40000,
  reference: 'EXT-001',
  dueDate: '2027-01-31',
  ...x,
});
const receipt = (x = {}) => ({
  id: 'receipt-1',
  projectId: 'project-1',
  customerId: 'customer-1',
  invoiceId: 'invoice-1',
  currency: 'EUR',
  amountMinor: 10000,
  evidenceId: 'evidence-1',
  verifiedOn: '2027-01-05',
  ...x,
});
const invalid = (q, i, r, reason) =>
  assert.deepEqual(project(q, i, r), { kind: 'invalid', reason });
test('canonical decimal only, exact cents and range', () => {
  for (const [s, n] of [
    ['0.01', 1],
    ['12.3', 1230],
    ['123', 12300],
    ['9999999999.99', 999999999999],
  ])
    assert.equal(parseEuroMinor(s), n);
  for (const s of [
    '0',
    '0.00',
    '-1',
    '1e2',
    '1.001',
    '01.00',
    '1,25',
    ' 1',
    '1.',
    '10000000000.00',
    Infinity,
    1,
    null,
  ])
    assert.equal(parseEuroMinor(s), null);
});
test('accepted quote with no invoice is not debt', () => {
  const result = project(quote(), [], []);
  assert.equal(result.outstandingInvoicedMinor, 0);
  assert.equal(result.uninvoicedMinor, 100000);
});
test('partial, settled and uninvoiced balances are distinct', () => {
  const i2 = invoice({
    id: 'invoice-2',
    reference: 'EXT-002',
    amountMinor: 20000,
  });
  const out = project(
    quote(),
    [invoice(), i2],
    [
      receipt(),
      receipt({
        id: 'receipt-2',
        evidenceId: 'evidence-2',
        invoiceId: 'invoice-2',
        amountMinor: 20000,
      }),
    ]
  );
  assert.deepEqual(out, {
    kind: 'projected',
    currency: 'EUR',
    quoteMinor: 100000,
    invoicedMinor: 60000,
    uninvoicedMinor: 40000,
    paidMinor: 30000,
    outstandingInvoicedMinor: 30000,
    invoices: [
      {
        invoiceId: 'invoice-1',
        amountMinor: 40000,
        paidMinor: 10000,
        outstandingMinor: 30000,
        state: 'partial',
      },
      {
        invoiceId: 'invoice-2',
        amountMinor: 20000,
        paidMinor: 20000,
        outstandingMinor: 0,
        state: 'settled',
      },
    ],
  });
});
test('unaccepted or malformed quote rejects all records', () => {
  for (const x of [
    { status: 'draft' },
    { status: 'rejected' },
    { totalMinor: 0 },
    { totalMinor: 1.2 },
    { currency: 'USD' },
    { version: 0 },
    { estimate: 1 },
  ])
    invalid({ ...quote(), ...x }, [], [], 'quote');
});
test('invoice must match exact project, customer, quote version, currency, date and amount', () => {
  for (const x of [
    { projectId: 'other' },
    { customerId: 'other' },
    { quoteId: 'other' },
    { quoteVersion: 2 },
    { currency: 'USD' },
    { dueDate: '2027-02-29' },
    { amountMinor: 0 },
    { status: 'paid' },
    { reference: '' },
  ])
    invalid(quote(), [invoice(x)], [], 'invoice');
});
test('duplicate invoice identities and reference reuse rejected', () => {
  invalid(quote(), [invoice(), invoice({ reference: 'new' })], [], 'invoice');
  invalid(quote(), [invoice(), invoice({ id: 'new' })], [], 'invoice');
});
test('combined milestone allocations cannot exceed accepted total', () =>
  invalid(
    quote(),
    [
      invoice(),
      invoice({ id: 'invoice-2', reference: 'EXT-002', amountMinor: 60001 }),
    ],
    [],
    'overquoted'
  ));
test('receipt identity and evidence allocation cannot be replayed', () => {
  invalid(
    quote(),
    [invoice()],
    [receipt(), receipt({ evidenceId: 'new' })],
    'receipt'
  );
  invalid(quote(), [invoice()], [receipt(), receipt({ id: 'new' })], 'receipt');
});
test('receipt must bind exact owner project, customer, currency and invoice', () => {
  for (const x of [
    { projectId: 'other' },
    { customerId: 'other' },
    { currency: 'USD' },
    { verifiedOn: 'not-date' },
    { amountMinor: -100 },
    { evidenceId: '' },
    { refund: true },
  ])
    invalid(quote(), [invoice()], [receipt(x)], 'receipt');
  invalid(
    quote(),
    [invoice()],
    [receipt({ invoiceId: 'wrong' })],
    'unknown_invoice'
  );
});
test('overpayment cannot create false settled balance', () =>
  invalid(quote(), [invoice()], [receipt({ amountMinor: 40001 })], 'overpaid'));
test('receipt order does not change totals and no source objects mutate', () => {
  const q = Object.freeze(quote());
  const i = Object.freeze(invoice());
  const a = Object.freeze(receipt());
  const b = Object.freeze(
    receipt({ id: 'receipt-2', evidenceId: 'evidence-2', amountMinor: 30000 })
  );
  assert.deepEqual(project(q, [i], [a, b]), project(q, [i], [b, a]));
  assert.equal(project(q, [i], [a, b]).invoices[0].state, 'settled');
});
test('bounds reject oversized input before iteration', () => {
  invalid(quote(), new Array(101), [], 'bounds');
  invalid(quote(), [], new Array(1001), 'bounds');
});
