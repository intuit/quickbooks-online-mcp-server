import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// ESM-compatible module mocking
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

// Dynamic imports after mock setup
const { createQuickbooksInvoice } = await import('../../../src/handlers/create-quickbooks-invoice.handler');
const { updateQuickbooksInvoice } = await import('../../../src/handlers/update-quickbooks-invoice.handler');

describe('Invoice Handlers', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe('createQuickbooksInvoice', () => {
    it('should create an invoice successfully', async () => {
      const mockInvoice = { Id: '123', TotalAmt: 100 };
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) => cb(null, mockInvoice));

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 100 }]
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockInvoice);
      const payload = (mockQuickBooksInstance.createInvoice.mock.calls[0] as any)[0];
      expect(payload).not.toHaveProperty('GlobalTaxCalculation');
    });

    it('should pass per-line TaxCodeRef and GlobalTaxCalculation to QuickBooks', async () => {
      const mockInvoice = { Id: '123', TotalAmt: 100 };
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) => cb(null, mockInvoice));

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 2, unit_price: 50, tax_code_ref: '14' },
          { item_ref: 'item-2', qty: 1, unit_price: 75 }
        ],
        global_tax_calculation: 'TaxExcluded'
      });

      expect(result.isError).toBe(false);
      const payload = (mockQuickBooksInstance.createInvoice.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: '14' });
      expect(payload.Line[1].SalesItemLineDetail.TaxCodeRef).toBeUndefined();
      expect(payload.GlobalTaxCalculation).toBe('TaxExcluded');
    });

    it('should pass per-line ClassRef to QuickBooks when class_ref is given', async () => {
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) =>
        cb(null, {
          Id: '123',
          Line: [
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ClassRef: { value: '682828' } },
            },
            { DetailType: 'SalesItemLineDetail', SalesItemLineDetail: {} },
          ],
        })
      );

      await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 1, unit_price: 100, class_ref: '682828' },
          { item_ref: 'item-2', qty: 1, unit_price: 50 },
        ],
      });

      const payload = (mockQuickBooksInstance.createInvoice.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '682828' });
      expect(payload.Line[1].SalesItemLineDetail.ClassRef).toBeUndefined();
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await createQuickbooksInvoice({ customer_ref: 'cust-1', line_items: [] });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) =>
        cb(new Error('Validation error'), null)
      );

      const result = await createQuickbooksInvoice({ customer_ref: 'cust-1', line_items: [] });

      expect(result.isError).toBe(true);
    });

    it('should reject a non-numeric class_ref before calling QuickBooks', async () => {
      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: 'Restoration' }],
      });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('search_classes');
      expect(mockQuickBooksInstance.createInvoice).not.toHaveBeenCalled();
    });

    it('should attach _warning when QuickBooks saves without applying class_ref', async () => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxn: false, ClassTrackingPerTxnLine: false } })
      );
      mockQuickBooksInstance.createInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '169',
          Line: [
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '4' } },
            },
          ],
        })
      );

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: '682828' }],
      });

      expect(result.isError).toBe(false);
      expect((result.result as any)._warning).toContain('did not apply class_ref on line(s) 1');
      expect((result.result as any)._warning).toContain(
        'The transaction already exists, so do not retry the create; read or update that record (Id 169) instead.'
      );
      expect(mockQuickBooksInstance.getPreferences).toHaveBeenCalledTimes(1);
    });

    it('should not call getPreferences when class_ref was saved correctly', async () => {
      mockQuickBooksInstance.createInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '170',
          Line: [
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ClassRef: { value: '682828' } },
            },
          ],
        })
      );

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: '682828' }],
      });

      expect(result.isError).toBe(false);
      expect((result.result as any)._warning).toBeUndefined();
      expect(mockQuickBooksInstance.getPreferences).not.toHaveBeenCalled();
    });

    it('should use formatError without a class tracking note when create fails with tracking on', async () => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxnLine: true } })
      );
      mockQuickBooksInstance.createInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('Request failed with status code 400'), null)
      );

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: '999999' }],
      });

      expect(result.isError).toBe(true);
      expect(result.error).toBe('Error: Request failed with status code 400');
    });
  });

  describe('updateQuickbooksInvoice', () => {
    const existingInvoice = {
      Id: '456',
      SyncToken: '2',
      CustomerRef: { value: '123', name: 'Test Customer' },
      Line: [
        {
          Id: '1',
          LineNum: 1,
          Description: 'Consulting Services',
          Amount: 500,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '1', name: 'Consulting' },
            Qty: 5,
            UnitPrice: 100,
            ClassRef: { value: '100', name: 'Ops' },
            TaxCodeRef: { value: 'TAX' },
          },
        },
        {
          Amount: 500,
          DetailType: 'SubTotalLineDetail',
          SubTotalLineDetail: {},
        },
      ],
    };

    it('merges structured line_items without requiring patch and preserves omitted sub-fields', async () => {
      mockQuickBooksInstance.getInvoice.mockImplementation((_id: any, cb: any) => cb(null, existingInvoice));
      let sentPayload: any;
      mockQuickBooksInstance.updateInvoice.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, { ...payload, SyncToken: '3' });
      });

      const result = await updateQuickbooksInvoice({
        invoice_id: '456',
        line_items: [{ id: '1', qty: 8 }],
        global_tax_calculation: 'TaxExcluded',
      });

      expect(result.isError).toBe(false);
      expect(sentPayload.sparse).toBe(true);
      expect(sentPayload.GlobalTaxCalculation).toBe('TaxExcluded');
      expect(sentPayload.Line).toHaveLength(1);
      expect(sentPayload.Line[0].Amount).toBe(800);
      expect(sentPayload.Line[0].SalesItemLineDetail.ItemRef).toEqual({ value: '1', name: 'Consulting' });
      expect(sentPayload.Line[0].SalesItemLineDetail.UnitPrice).toBe(100);
      expect(sentPayload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '100', name: 'Ops' });
      expect(sentPayload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: 'TAX' });
    });

    it('merges raw patch.Line by Id so omitted ClassRef and TaxCodeRef survive', async () => {
      mockQuickBooksInstance.getInvoice.mockImplementation((_id: any, cb: any) => cb(null, existingInvoice));
      let sentPayload: any;
      mockQuickBooksInstance.updateInvoice.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, { ...payload, SyncToken: '3' });
      });

      const result = await updateQuickbooksInvoice({
        invoice_id: '456',
        patch: {
          Line: [
            {
              Id: '1',
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { Qty: 2 },
            },
          ],
        },
      });

      expect(result.isError).toBe(false);
      expect(sentPayload.Line[0].Amount).toBe(200);
      expect(sentPayload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '100', name: 'Ops' });
      expect(sentPayload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: 'TAX' });
      expect(sentPayload.Line[0].SalesItemLineDetail.ItemRef).toEqual({ value: '1', name: 'Consulting' });
    });

    it('rejects conflicting or missing options, merge errors, and enriches API errors with class_ref', async () => {
      const emptyRes = await updateQuickbooksInvoice({ invoice_id: '456' });
      expect(emptyRes.isError).toBe(true);
      expect(mockQuickBooksInstance.getInvoice).not.toHaveBeenCalled();

      const conflictRes = await updateQuickbooksInvoice({
        invoice_id: '456',
        patch: { Line: [] },
        line_items: [{ id: '1' }],
      });
      expect(conflictRes.isError).toBe(true);
      expect(mockQuickBooksInstance.getInvoice).not.toHaveBeenCalled();

      mockQuickBooksInstance.getInvoice.mockImplementation((_id: any, cb: any) => cb(null, existingInvoice));
      const unknownLine = await updateQuickbooksInvoice({
        invoice_id: '456',
        line_items: [{ id: '999' }],
      });
      expect(unknownLine.isError).toBe(true);
      expect(mockQuickBooksInstance.updateInvoice).not.toHaveBeenCalled();

      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxn: false, ClassTrackingPerTxnLine: false } })
      );
      mockQuickBooksInstance.updateInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('Bad Request'), null)
      );
      const apiErr = await updateQuickbooksInvoice({
        invoice_id: '456',
        line_items: [{ id: '1', class_ref: '200' }],
      });
      expect(apiErr.isError).toBe(true);
      expect(apiErr.error).toContain('Class tracking appears to be off');
    });

    it('verifies dropped ClassRef/TaxCodeRef end-to-end and allows intentional raw patch.Line ClassRef clearing', async () => {
      mockQuickBooksInstance.getInvoice.mockImplementation((_id: any, cb: any) => cb(null, existingInvoice));
      mockQuickBooksInstance.updateInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '456',
          SyncToken: '3',
          Line: [
            {
              Id: '1',
              Amount: 200,
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '1' }, Qty: 2, UnitPrice: 100, TaxCodeRef: { value: 'TAX' } },
            },
          ],
        })
      );

      // QBO dropped ClassRef even though merge preserved it -> error
      const droppedClass = await updateQuickbooksInvoice({
        invoice_id: '456',
        patch: { Line: [{ Id: '1', SalesItemLineDetail: { Qty: 2 } }] },
      });
      expect(droppedClass.isError).toBe(true);
      expect(droppedClass.error).toContain('ClassRef');

      // Caller intentionally cleared ClassRef via raw patch.Line -> succeeds without error
      const intentionalClear = await updateQuickbooksInvoice({
        invoice_id: '456',
        patch: { Line: [{ Id: '1', SalesItemLineDetail: { Qty: 2, ClassRef: null } }] },
      });
      expect(intentionalClear.isError).toBe(false);

      // QBO dropped TaxCodeRef on non-AST company -> error
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) => cb(null, { TaxPrefs: {} }));
      mockQuickBooksInstance.updateInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '456',
          SyncToken: '3',
          Line: [
            {
              Id: '1',
              Amount: 500,
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '1' }, Qty: 5, UnitPrice: 100, ClassRef: { value: '100' } },
            },
          ],
        })
      );
      const droppedTax = await updateQuickbooksInvoice({
        invoice_id: '456',
        line_items: [{ id: '1', description: 'check tax' }],
      });
      expect(droppedTax.isError).toBe(true);
      expect(droppedTax.error).toContain('TaxCodeRef');
    });
  });
});
