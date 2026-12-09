/**
 * Regression tests: tax-field forwarding on create_purchase / create-bill,
 * GlobalTaxCalculation normalization, and applying a payment through
 * update_payment. Grounded in production use on a live global-tax-model (CA)
 * company: TaxInclusive purchases posted as NotApplicable (QBO computed tax on
 * top instead of extracting it), and the "TaxExclusive" misspelling failing
 * whole requests with QBO's opaque parse fault.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { createQuickbooksPurchase } = await import('../../../src/handlers/create-quickbooks-purchase.handler');
const { createQuickbooksBill } = await import('../../../src/handlers/create-quickbooks-bill.handler');
const { updateQuickbooksPayment } = await import('../../../src/handlers/update-quickbooks-payment.handler');
const { updateQuickbooksPurchase } = await import('../../../src/handlers/update-quickbooks-purchase.handler');
const { normalizeGlobalTaxCalculation, normalizePayloadGlobalTax, globalTaxCalculationInputSchema } = await import(
  '../../../src/helpers/global-tax'
);
const { CreateBillTool } = await import('../../../src/tools/create-bill.tool');
const { CreatePurchaseTool } = await import('../../../src/tools/create-purchase.tool');
const { UpdatePaymentTool } = await import('../../../src/tools/update-payment.tool');

const capture = (mock: any) => (mock.mock.calls[0] as any)[0];

const purchaseLine = {
  Amount: 100,
  DetailType: 'AccountBasedExpenseLineDetail',
  AccountBasedExpenseLineDetail: { AccountRef: { value: '1' }, TaxCodeRef: { value: '7' } },
};

describe('Tax forwarding', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe('GlobalTaxCalculation forwarding (create_purchase / create-bill)', () => {
    it('forwards GlobalTaxCalculation verbatim on create_purchase', async () => {
      mockQuickBooksInstance.createPurchase.mockImplementation((p: any, cb: any) => cb(null, { Id: '1' }));
      await createQuickbooksPurchase({ PaymentType: 'Cash', Line: [purchaseLine], GlobalTaxCalculation: 'TaxInclusive' });
      expect(capture(mockQuickBooksInstance.createPurchase).GlobalTaxCalculation).toBe('TaxInclusive');
    });

    it('forwards GlobalTaxCalculation on create-bill', async () => {
      mockQuickBooksInstance.createBill.mockImplementation((p: any, cb: any) => cb(null, { Id: '1' }));
      await createQuickbooksBill({ VendorRef: { value: '41' }, Line: [], GlobalTaxCalculation: 'TaxInclusive' });
      expect(capture(mockQuickBooksInstance.createBill).GlobalTaxCalculation).toBe('TaxInclusive');
    });

    it('(schema) create-bill declares GlobalTaxCalculation and TxnTaxDetail', () => {
      const parsed = (CreateBillTool.schema as any).parse({
        bill: { VendorRef: { value: '41' }, Line: [], GlobalTaxCalculation: 'TaxInclusive', TxnTaxDetail: { TotalTax: 7.42 } },
      });
      expect(parsed.bill.GlobalTaxCalculation).toBe('TaxInclusive');
      expect(parsed.bill.TxnTaxDetail).toEqual({ TotalTax: 7.42 });
    });

    it('(schema) create_purchase declares the tax-model fields instead of accepting anything', () => {
      const shape = (CreatePurchaseTool.schema as any).shape.purchase.shape;
      expect(Object.keys(shape)).toEqual(
        expect.arrayContaining(['Line', 'GlobalTaxCalculation', 'TxnTaxDetail', 'CurrencyRef', 'ExchangeRate'])
      );
      const parsed = (CreatePurchaseTool.schema as any).parse({
        purchase: {
          PaymentType: 'CreditCard',
          Line: [
            purchaseLine,
            {
              Amount: 20,
              DetailType: 'ItemBasedExpenseLineDetail',
              ItemBasedExpenseLineDetail: { ItemRef: { value: 'i1' }, TaxCodeRef: { value: '7' }, ClassRef: { value: 'c9' } },
            },
          ],
          GlobalTaxCalculation: 'TaxExcluded',
          Memo: 'long-tail field kept by passthrough',
        },
      });
      expect(parsed.purchase.GlobalTaxCalculation).toBe('TaxExcluded');
      expect(parsed.purchase.Line[1].ItemBasedExpenseLineDetail.ClassRef).toEqual({ value: 'c9' });
      expect(parsed.purchase.Memo).toBe('long-tail field kept by passthrough');
      expect(() =>
        (CreatePurchaseTool.schema as any).parse({ purchase: { Line: [], GlobalTaxCalculation: 'Bogus' } })
      ).toThrow();
    });
  });

  describe('"TaxExclusive" normalization (QBO parse-fault prevention)', () => {
    it('maps the TaxExclusive misspelling to TaxExcluded before the request leaves the server', async () => {
      mockQuickBooksInstance.createPurchase.mockImplementation((p: any, cb: any) => cb(null, { Id: '1' }));
      await createQuickbooksPurchase({ Line: [], GlobalTaxCalculation: 'TaxExclusive' });
      expect(capture(mockQuickBooksInstance.createPurchase).GlobalTaxCalculation).toBe('TaxExcluded');
    });

    it('normalizes on create-bill too', async () => {
      mockQuickBooksInstance.createBill.mockImplementation((p: any, cb: any) => cb(null, { Id: '1' }));
      await createQuickbooksBill({ VendorRef: { value: '41' }, Line: [], GlobalTaxCalculation: 'taxexclusive' });
      expect(capture(mockQuickBooksInstance.createBill).GlobalTaxCalculation).toBe('TaxExcluded');
    });

    it('rejects an unknown value with an actionable message instead of forwarding it to QBO', async () => {
      const result = await createQuickbooksPurchase({ Line: [], GlobalTaxCalculation: 'Bogus' });
      expect(result.isError).toBe(true);
      expect(result.error).toMatch(/Valid values: TaxExcluded, TaxInclusive, NotApplicable/);
      expect(mockQuickBooksInstance.createPurchase).not.toHaveBeenCalled();
    });

    it('accepts all three real enum values unchanged, and passes absent values through', () => {
      expect(normalizeGlobalTaxCalculation('TaxExcluded')).toBe('TaxExcluded');
      expect(normalizeGlobalTaxCalculation('TaxInclusive')).toBe('TaxInclusive');
      expect(normalizeGlobalTaxCalculation('NotApplicable')).toBe('NotApplicable');
      expect(normalizeGlobalTaxCalculation(undefined)).toBeUndefined();
      expect(normalizeGlobalTaxCalculation(null)).toBeUndefined();
      const untouched: { Line: never[]; GlobalTaxCalculation?: unknown } = { Line: [] };
      expect(normalizePayloadGlobalTax(untouched)).toEqual({ Line: [] });
      expect(normalizePayloadGlobalTax(undefined as any)).toBeUndefined();
    });

    it('(schema) advertises the three values plus the accepted misspelling', () => {
      expect(globalTaxCalculationInputSchema.options).toEqual(['TaxExcluded', 'TaxInclusive', 'NotApplicable', 'TaxExclusive']);
    });

    it('create_purchase handles a missing payload without throwing', async () => {
      mockQuickBooksInstance.createPurchase.mockImplementation((p: any, cb: any) => cb(null, { Id: '1' }));
      const result = await createQuickbooksPurchase(undefined as any);
      expect(result.isError).toBe(false);
    });
  });

  describe('update_purchase normalizes GlobalTaxCalculation in the patch', () => {
    it('sends TaxExcluded for TaxExclusive, without mutating the caller patch', async () => {
      mockQuickBooksInstance.getPurchase.mockImplementation((_id: any, cb: any) => cb(null, { Id: '77', SyncToken: '4' }));
      mockQuickBooksInstance.updatePurchase.mockImplementation((p: any, cb: any) => cb(null, {}));
      const patch = { GlobalTaxCalculation: 'TaxExclusive' };

      await updateQuickbooksPurchase({ purchase_id: '77', patch });

      const sent = capture(mockQuickBooksInstance.updatePurchase);
      expect(sent.GlobalTaxCalculation).toBe('TaxExcluded');
      expect(sent.sparse).toBe(true);
      expect(patch.GlobalTaxCalculation).toBe('TaxExclusive');
    });

    it('rejects an unknown value before reading or writing anything', async () => {
      const result = await updateQuickbooksPurchase({ purchase_id: '77', patch: { GlobalTaxCalculation: 'Bogus' } });
      expect(result.isError).toBe(true);
      expect(result.error).toMatch(/Invalid GlobalTaxCalculation "Bogus"/);
      expect(mockQuickBooksInstance.getPurchase).not.toHaveBeenCalled();
      expect(mockQuickBooksInstance.updatePurchase).not.toHaveBeenCalled();
    });
  });

  describe('item-based create-bill lines carry tax and class', () => {
    it('(schema) ItemBasedExpenseLineDetail keeps TaxCodeRef and ClassRef', () => {
      const parsed = (CreateBillTool.schema as any).parse({
        bill: {
          VendorRef: { value: '41' },
          Line: [{ Amount: 50, DetailType: 'ItemBasedExpenseLineDetail', ItemBasedExpenseLineDetail: { ItemRef: { value: 'i1' }, Qty: 2, TaxCodeRef: { value: '7' }, ClassRef: { value: 'c9' } } }],
        },
      });
      const detail = parsed.bill.Line[0].ItemBasedExpenseLineDetail;
      expect(detail.TaxCodeRef).toEqual({ value: '7' });
      expect(detail.ClassRef).toEqual({ value: 'c9' });
    });
  });

  describe('explicit TxnTaxDetail overrides on create-bill', () => {
    it('forwards a PercentBased:false TaxLine override for exact per-document tax', async () => {
      mockQuickBooksInstance.createBill.mockImplementation((p: any, cb: any) => cb(null, { Id: '1' }));
      const override = { TotalTax: 7.42, TaxLine: [{ Amount: 7.42, DetailType: 'TaxLineDetail', TaxLineDetail: { TaxRateRef: { value: '14' }, PercentBased: false } }] };
      await createQuickbooksBill({ VendorRef: { value: '41' }, Line: [], TxnTaxDetail: override });
      expect(capture(mockQuickBooksInstance.createBill).TxnTaxDetail).toEqual(override);
    });
  });
});

describe('update_payment', () => {
  beforeEach(() => {
    resetAllMocks();
    mockQuickBooksInstance.updatePayment.mockImplementation((p: any, cb: any) => cb(null, { Id: p.Id }));
  });

  it('maps line/linked_txn to Payment.Line[].LinkedTxn like create_payment does, as a full update', async () => {
    mockQuickBooksInstance.getPayment.mockImplementation((_id: any, cb: any) =>
      cb(null, {
        Id: '9',
        SyncToken: '5',
        CustomerRef: { value: '3' },
        TotalAmt: 500,
        UnappliedAmt: 500,
        MetaData: { CreateTime: 'x' },
        domain: 'QBO',
        sparse: false,
      })
    );

    const result = await updateQuickbooksPayment({
      id: '9',
      sync_token: '0',
      line: [{ amount: 500, linked_txn: [{ txn_id: '77', txn_type: 'Invoice' }] }],
    });

    expect(result.isError).toBe(false);
    const sent = capture(mockQuickBooksInstance.updatePayment);
    expect(sent.Line).toEqual([{ Amount: 500, LinkedTxn: [{ TxnId: '77', TxnType: 'Invoice' }] }]);
    expect(sent.sparse).toBe(false);
    expect(sent.CustomerRef).toEqual({ value: '3' }); // kept from the fetched payment
    expect(sent.SyncToken).toBe('0'); // the caller's token, so a stale write still conflicts
    expect(sent.MetaData).toBeUndefined(); // read-only
    expect(sent.domain).toBeUndefined();
  });

  it('REPLACES existing applications when line is supplied (documented QBO semantics)', async () => {
    mockQuickBooksInstance.getPayment.mockImplementation((_id: any, cb: any) =>
      cb(null, { Id: '9', SyncToken: '0', TotalAmt: 500, Line: [{ Amount: 200, LinkedTxn: [{ TxnId: '11', TxnType: 'Invoice' }] }] })
    );

    await updateQuickbooksPayment({
      id: '9',
      sync_token: '0',
      line: [{ amount: 500, linked_txn: [{ txn_id: '77', txn_type: 'Invoice' }] }],
    });

    const sent = capture(mockQuickBooksInstance.updatePayment);
    expect(sent.Line).toHaveLength(1);
    expect(sent.Line[0].LinkedTxn[0].TxnId).toBe('77'); // caller's set wins wholesale
  });

  it('keeps TotalAmt so applying part of a payment cannot rewrite its amount', async () => {
    mockQuickBooksInstance.getPayment.mockImplementation((_id: any, cb: any) =>
      cb(null, { Id: '9', SyncToken: '0', TotalAmt: 500, UnappliedAmt: 500 })
    );

    await updateQuickbooksPayment({
      id: '9',
      sync_token: '0',
      line: [{ amount: 300, linked_txn: [{ txn_id: '77', txn_type: 'Invoice' }] }],
    });

    expect(capture(mockQuickBooksInstance.updatePayment).TotalAmt).toBe(500);
  });

  it('lets an explicit total_amt override the stored value when applying', async () => {
    mockQuickBooksInstance.getPayment.mockImplementation((_id: any, cb: any) => cb(null, { Id: '9', SyncToken: '0', TotalAmt: 500 }));

    await updateQuickbooksPayment({
      id: '9',
      sync_token: '0',
      total_amt: 750,
      line: [{ amount: 750, linked_txn: [{ txn_id: '77', txn_type: 'Invoice' }] }],
    });

    expect(capture(mockQuickBooksInstance.updatePayment).TotalAmt).toBe(750);
  });

  it('stays a sparse update, without reading the payment, when line is omitted', async () => {
    await updateQuickbooksPayment({ id: '5', sync_token: '2', private_note: 'note only', deposit_to_account_ref: '89' });

    expect(mockQuickBooksInstance.getPayment).not.toHaveBeenCalled();
    expect(capture(mockQuickBooksInstance.updatePayment)).toEqual({
      Id: '5',
      SyncToken: '2',
      sparse: true,
      PrivateNote: 'note only',
      DepositToAccountRef: { value: '89' },
    });
  });

  it('reports a failed read of the payment without writing', async () => {
    mockQuickBooksInstance.getPayment.mockImplementation((_id: any, cb: any) => cb(new Error('Object Not Found')));

    const result = await updateQuickbooksPayment({
      id: '9',
      sync_token: '0',
      line: [{ amount: 1, linked_txn: [{ txn_id: '77', txn_type: 'Invoice' }] }],
    });

    expect(result.isError).toBe(true);
    expect(result.error).toMatch(/Object Not Found/);
    expect(mockQuickBooksInstance.updatePayment).not.toHaveBeenCalled();
  });

  it('(schema) update_payment declares line and deposit_to_account_ref', () => {
    const parsed = (UpdatePaymentTool.schema as any).parse({
      id: '9',
      sync_token: '0',
      deposit_to_account_ref: '89',
      line: [{ amount: 500, linked_txn: [{ txn_id: '77', txn_type: 'Invoice' }] }],
    });
    expect(parsed.line[0].linked_txn[0].txn_id).toBe('77');
    expect(parsed.deposit_to_account_ref).toBe('89');
  });
});

describe('tool wrappers', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  it('create_purchase returns the created purchase, or the QBO error', async () => {
    mockQuickBooksInstance.createPurchase.mockImplementation((p: any, cb: any) => cb(null, { Id: '31', TotalAmt: 100 }));
    const ok = await (CreatePurchaseTool.handler as any)({ params: { purchase: { Line: [purchaseLine] } } });
    expect(ok.content).toEqual([
      { type: 'text', text: 'Purchase created:' },
      { type: 'text', text: JSON.stringify({ Id: '31', TotalAmt: 100 }) },
    ]);

    mockQuickBooksInstance.createPurchase.mockImplementation((p: any, cb: any) => cb(new Error('Invalid account')));
    const failed = await (CreatePurchaseTool.handler as any)({ params: { purchase: { Line: [purchaseLine] } } });
    expect(failed.content[0].text).toMatch(/^Error creating purchase: .*Invalid account/);
  });

  it('create-bill returns the created bill, or the QBO error', async () => {
    mockQuickBooksInstance.createBill.mockImplementation((p: any, cb: any) => cb(null, { Id: '41' }));
    const ok = await (CreateBillTool.handler as any)({ params: { bill: { VendorRef: { value: '1' }, Line: [] } } });
    expect(ok.content).toEqual([{ type: 'text', text: JSON.stringify({ Id: '41' }) }]);

    const failed = await (CreateBillTool.handler as any)({
      params: { bill: { VendorRef: { value: '1' }, Line: [], GlobalTaxCalculation: 'Bogus' } },
    });
    expect(failed.content[0].text).toMatch(/^Error creating bill: .*Invalid GlobalTaxCalculation "Bogus"/);
  });

  it('update_payment returns the updated payment, or the QBO error', async () => {
    mockQuickBooksInstance.updatePayment.mockImplementation((p: any, cb: any) => cb(null, { Id: '9', SyncToken: '1' }));
    const ok = await (UpdatePaymentTool.handler as any)({ params: { id: '9', sync_token: '0', private_note: 'x' } });
    expect(ok.content).toEqual([
      { type: 'text', text: 'Payment updated successfully:' },
      { type: 'text', text: JSON.stringify({ Id: '9', SyncToken: '1' }, null, 2) },
    ]);

    mockQuickBooksInstance.updatePayment.mockImplementation((p: any, cb: any) => cb(new Error('Stale Object Error')));
    const failed = await (UpdatePaymentTool.handler as any)({ params: { id: '9', sync_token: '0', private_note: 'x' } });
    expect(failed.content[0].text).toMatch(/^Error updating payment: .*Stale Object Error/);
  });
});
