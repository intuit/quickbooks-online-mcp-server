import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// ESM-compatible module mocking
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

// Dynamic imports after mock setup
const { createQuickbooksSalesReceipt } = await import('../../../src/handlers/create-quickbooks-sales-receipt.handler');
const { getQuickbooksSalesReceipt } = await import('../../../src/handlers/get-quickbooks-sales-receipt.handler');
const { updateQuickbooksSalesReceipt } = await import('../../../src/handlers/update-quickbooks-sales-receipt.handler');
const { searchQuickbooksSalesReceipts } = await import('../../../src/handlers/search-quickbooks-sales-receipts.handler');

describe('SalesReceipt Handlers', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe('createQuickbooksSalesReceipt', () => {
    it('should create a sales receipt successfully', async () => {
      const mockReceipt = { Id: '123', TotalAmt: 250 };
      mockQuickBooksInstance.createSalesReceipt.mockImplementation((payload: any, cb: any) => cb(null, mockReceipt));

      const result = await createQuickbooksSalesReceipt({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 250 }]
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockReceipt);
      const payload = (mockQuickBooksInstance.createSalesReceipt.mock.calls[0] as any)[0];
      expect(payload).not.toHaveProperty('GlobalTaxCalculation');
    });

    it('should pass per-line TaxCodeRef and GlobalTaxCalculation to QuickBooks', async () => {
      mockQuickBooksInstance.createSalesReceipt.mockImplementation((payload: any, cb: any) => cb(null, { Id: '123' }));

      const result = await createQuickbooksSalesReceipt({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 2, unit_price: 50, tax_code_ref: '14' },
          { item_ref: 'item-2', qty: 1, unit_price: 75 }
        ],
        global_tax_calculation: 'TaxExcluded'
      });

      expect(result.isError).toBe(false);
      const payload = (mockQuickBooksInstance.createSalesReceipt.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: '14' });
      expect(payload.Line[1].SalesItemLineDetail.TaxCodeRef).toBeUndefined();
      expect(payload.GlobalTaxCalculation).toBe('TaxExcluded');
    });

    it('should reject a non-numeric class_ref before calling QuickBooks', async () => {
      const result = await createQuickbooksSalesReceipt({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: 'Restoration' }],
      });

      expect(result.isError).toBe(true);
      expect(mockQuickBooksInstance.createSalesReceipt).not.toHaveBeenCalled();
    });

    it('should pass per-line ClassRef to QuickBooks when class_ref is given', async () => {
      mockQuickBooksInstance.createSalesReceipt.mockImplementation((payload: any, cb: any) =>
        cb(null, {
          Id: '123',
          Line: [
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ClassRef: { value: '1' } },
            },
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ClassRef: { value: '2' } },
            },
            { DetailType: 'SalesItemLineDetail', SalesItemLineDetail: {} },
          ],
        })
      );

      const result = await createQuickbooksSalesReceipt({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 1, unit_price: 850, class_ref: '1' },
          { item_ref: 'item-2', qty: 1, unit_price: 150, class_ref: '2' },
          { item_ref: 'item-3', qty: 1, unit_price: 10 }
        ]
      });

      expect(result.isError).toBe(false);
      const payload = (mockQuickBooksInstance.createSalesReceipt.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '1' });
      expect(payload.Line[1].SalesItemLineDetail.ClassRef).toEqual({ value: '2' });
      // Lines without class_ref must not send a ClassRef, so QuickBooks leaves the line unclassed
      expect(payload.Line[2].SalesItemLineDetail.ClassRef).toBeUndefined();
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.createSalesReceipt.mockImplementation((payload: any, cb: any) =>
        cb(new Error('Validation error'), null)
      );

      const result = await createQuickbooksSalesReceipt({ customer_ref: 'cust-1', line_items: [] });

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await createQuickbooksSalesReceipt({ customer_ref: 'cust-1', line_items: [] });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should create with all optional fields', async () => {
      const mockReceipt = { Id: '123', TotalAmt: 500 };
      mockQuickBooksInstance.createSalesReceipt.mockImplementation((payload: any, cb: any) => cb(null, mockReceipt));

      const result = await createQuickbooksSalesReceipt({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 2, unit_price: 250, description: 'Test item' }
        ],
        payment_method_ref: 'pm-1',
        deposit_to_account_ref: 'acc-1',
        txn_date: '2024-01-15',
        doc_number: 'SR-001',
        private_note: 'Test sales receipt'
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockReceipt);
    });
  });

  describe('getQuickbooksSalesReceipt', () => {
    it('should get a sales receipt by ID', async () => {
      const mockReceipt = { Id: '123', TotalAmt: 250 };
      mockQuickBooksInstance.getSalesReceipt.mockImplementation((_id: any, cb: any) => cb(null, mockReceipt));

      const result = await getQuickbooksSalesReceipt('123');

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockReceipt);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.getSalesReceipt.mockImplementation((_id: any, cb: any) =>
        cb(new Error('Not found'), null)
      );

      const result = await getQuickbooksSalesReceipt('999');

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await getQuickbooksSalesReceipt('123');

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });
  });

  describe('updateQuickbooksSalesReceipt', () => {
    it('should update a sales receipt', async () => {
      const mockUpdated = { Id: '123', TotalAmt: 300 };
      mockQuickBooksInstance.updateSalesReceipt.mockImplementation((payload: any, cb: any) => cb(null, mockUpdated));

      const result = await updateQuickbooksSalesReceipt({ id: '123', sync_token: '0' });

      expect(result.isError).toBe(false);
    });

    it('should update with all optional fields', async () => {
      const mockUpdated = { Id: '123' };
      mockQuickBooksInstance.updateSalesReceipt.mockImplementation((payload: any, cb: any) => cb(null, mockUpdated));

      const result = await updateQuickbooksSalesReceipt({
        id: '123',
        sync_token: '0',
        customer_ref: 'cust-1',
        private_note: 'Updated note',
        doc_number: 'SR-002'
      });

      expect(result.isError).toBe(false);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.updateSalesReceipt.mockImplementation((payload: any, cb: any) =>
        cb(new Error('Update failed'), null)
      );

      const result = await updateQuickbooksSalesReceipt({ id: '123', sync_token: '0' });

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await updateQuickbooksSalesReceipt({ id: '123', sync_token: '0' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should update line_items via read-merge-write, preserving omitted ClassRef/TaxCodeRef and recomputing Amount', async () => {
      const currentReceipt = {
        Id: '123',
        SyncToken: '4',
        CustomerRef: { value: 'cust-1' },
        Line: [
          {
            Id: '1',
            Amount: 200,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: {
              ItemRef: { value: '11' },
              Qty: 2,
              UnitPrice: 100,
              ClassRef: { value: '555' },
              TaxCodeRef: { value: 'NON' },
            },
          },
        ],
      };
      mockQuickBooksInstance.getSalesReceipt.mockImplementation((_id: any, cb: any) => cb(null, currentReceipt));
      let sentPayload: any;
      mockQuickBooksInstance.updateSalesReceipt.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, { ...payload, SyncToken: '5' });
      });

      const result = await updateQuickbooksSalesReceipt({
        id: '123',
        line_items: [
          { id: '1', qty: 4 },
          { item_ref: '12', qty: 1, unit_price: 25, class_ref: '777' },
        ],
        global_tax_calculation: 'TaxInclusive',
      });

      expect(result.isError).toBe(false);
      expect(sentPayload.sparse).toBe(true);
      expect(sentPayload.SyncToken).toBe('4');
      expect(sentPayload.GlobalTaxCalculation).toBe('TaxInclusive');
      expect(sentPayload.Line).toHaveLength(2);
      expect(sentPayload.Line[0].Amount).toBe(400);
      expect(sentPayload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '555' });
      expect(sentPayload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: 'NON' });
      expect(sentPayload.Line[1].Id).toBeUndefined();
      expect(sentPayload.Line[1].Amount).toBe(25);
      expect(sentPayload.Line[1].SalesItemLineDetail.ClassRef).toEqual({ value: '777' });
    });

    it('should validate class_ref, handle read/merge errors, and support header-only SyncToken fetch', async () => {
      const badClass = await updateQuickbooksSalesReceipt({
        id: '123',
        line_items: [{ id: '1', class_ref: 'BadName' }],
      });
      expect(badClass.isError).toBe(true);
      expect(mockQuickBooksInstance.getSalesReceipt).not.toHaveBeenCalled();

      mockQuickBooksInstance.getSalesReceipt.mockImplementation((_id: any, cb: any) =>
        cb(new Error('Receipt missing'), null)
      );
      const readErr = await updateQuickbooksSalesReceipt({ id: '123' });
      expect(readErr.isError).toBe(true);
      expect(readErr.error).toContain('Receipt missing');

      mockQuickBooksInstance.getSalesReceipt.mockImplementation((_id: any, cb: any) =>
        cb(null, { Id: '123', SyncToken: '8', Line: [] })
      );
      const mergeErr = await updateQuickbooksSalesReceipt({
        id: '123',
        line_items: [{ id: '999' }],
      });
      expect(mergeErr.isError).toBe(true);
      expect(mockQuickBooksInstance.updateSalesReceipt).not.toHaveBeenCalled();

      mockQuickBooksInstance.updateSalesReceipt.mockImplementation((payload: any, cb: any) => cb(null, payload));
      const headerFetch = await updateQuickbooksSalesReceipt({ id: '123', private_note: 'fetched' });
      expect(headerFetch.isError).toBe(false);
      expect(headerFetch.result.SyncToken).toBe('8');

      const emptyToken = await updateQuickbooksSalesReceipt({ id: '123', sync_token: '' });
      expect(emptyToken.isError).toBe(false);
      expect(emptyToken.result.SyncToken).toBe('8');

      const zeroToken = await updateQuickbooksSalesReceipt({ id: '123', sync_token: '0' });
      expect(zeroToken.isError).toBe(false);
      expect(zeroToken.result.SyncToken).toBe('0');
    });

    it('should enrich API errors when line_items includes class_ref', async () => {
      mockQuickBooksInstance.getSalesReceipt.mockImplementation((_id: any, cb: any) =>
        cb(null, {
          Id: '123',
          SyncToken: '1',
          Line: [
            {
              Id: '1',
              Amount: 50,
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '11' }, Qty: 1, UnitPrice: 50 },
            },
          ],
        })
      );
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxn: true, ClassTrackingPerTxnLine: false } })
      );
      mockQuickBooksInstance.updateSalesReceipt.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('Update rejected'), null)
      );

      const res = await updateQuickbooksSalesReceipt({
        id: '123',
        sync_token: '1',
        line_items: [{ id: '1', class_ref: '100' }],
      });
      expect(res.isError).toBe(true);
      expect(res.error).toContain('one class per transaction');
    });

    it('should error on dropped TaxCodeRef when company is not on AST', async () => {
      const currentReceipt = {
        Id: '123',
        SyncToken: '4',
        Line: [
          {
            Id: '1',
            Amount: 100,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: {
              ItemRef: { value: '11' },
              Qty: 1,
              UnitPrice: 100,
              TaxCodeRef: { value: 'TAX' },
            },
          },
        ],
      };
      mockQuickBooksInstance.getSalesReceipt.mockImplementation((_id: any, cb: any) => cb(null, currentReceipt));
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) => cb(null, { TaxPrefs: {} }));
      mockQuickBooksInstance.updateSalesReceipt.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '123',
          SyncToken: '5',
          Line: [
            {
              Id: '1',
              Amount: 100,
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '11' }, Qty: 1, UnitPrice: 100 },
            },
          ],
        })
      );

      const result = await updateQuickbooksSalesReceipt({
        id: '123',
        line_items: [{ id: '1', description: 'updated' }],
      });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('TaxCodeRef');
    });
  });


  describe('searchQuickbooksSalesReceipts', () => {
    it('should search sales receipts', async () => {
      const mockReceipts = [{ Id: '1' }];
      mockQuickBooksInstance.findSalesReceipts.mockImplementation((criteria: any, cb: any) =>
        cb(null, { QueryResponse: { SalesReceipt: mockReceipts } })
      );

      const result = await searchQuickbooksSalesReceipts({});

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockReceipts);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.findSalesReceipts.mockImplementation((criteria: any, cb: any) =>
        cb(new Error('Search failed'), null)
      );

      const result = await searchQuickbooksSalesReceipts({});

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await searchQuickbooksSalesReceipts({});

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should search with all filter options', async () => {
      mockQuickBooksInstance.findSalesReceipts.mockImplementation((criteria: any, cb: any) =>
        cb(null, { QueryResponse: { SalesReceipt: [] } })
      );

      const result = await searchQuickbooksSalesReceipts({
        customer_ref: 'cust-1',
        txn_date_from: '2024-01-01',
        txn_date_to: '2024-12-31',
        limit: 50
      });

      expect(result.isError).toBe(false);
    });

    it('should handle empty QueryResponse', async () => {
      mockQuickBooksInstance.findSalesReceipts.mockImplementation((criteria: any, cb: any) =>
        cb(null, { QueryResponse: {} })
      );

      const result = await searchQuickbooksSalesReceipts({ limit: 5 });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual([]);
    });
  });
});


