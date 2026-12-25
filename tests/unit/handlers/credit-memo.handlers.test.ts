import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// ESM-compatible module mocking
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

// Dynamic imports after mock setup
const { createQuickbooksCreditMemo } = await import('../../../src/handlers/create-quickbooks-credit-memo.handler');
const { getQuickbooksCreditMemo } = await import('../../../src/handlers/get-quickbooks-credit-memo.handler');
const { updateQuickbooksCreditMemo } = await import('../../../src/handlers/update-quickbooks-credit-memo.handler');
const { searchQuickbooksCreditMemos } = await import('../../../src/handlers/search-quickbooks-credit-memos.handler');

describe('CreditMemo Handlers', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe('createQuickbooksCreditMemo', () => {
    it('should create a credit memo successfully', async () => {
      const mockMemo = { Id: '123', TotalAmt: 100 };
      mockQuickBooksInstance.createCreditMemo.mockImplementation((payload: any, cb: any) => cb(null, mockMemo));

      const result = await createQuickbooksCreditMemo({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 100 }]
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockMemo);
      const payload = (mockQuickBooksInstance.createCreditMemo.mock.calls[0] as any)[0];
      expect(payload).not.toHaveProperty('GlobalTaxCalculation');
    });

    it('should pass per-line TaxCodeRef and GlobalTaxCalculation to QuickBooks', async () => {
      mockQuickBooksInstance.createCreditMemo.mockImplementation((payload: any, cb: any) => cb(null, { Id: '123' }));

      const result = await createQuickbooksCreditMemo({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 2, unit_price: 50, tax_code_ref: '14' },
          { item_ref: 'item-2', qty: 1, unit_price: 75 }
        ],
        global_tax_calculation: 'TaxExcluded'
      });

      expect(result.isError).toBe(false);
      const payload = (mockQuickBooksInstance.createCreditMemo.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: '14' });
      expect(payload.Line[1].SalesItemLineDetail.TaxCodeRef).toBeUndefined();
      expect(payload.GlobalTaxCalculation).toBe('TaxExcluded');
    });

    it('should reject a non-numeric class_ref before calling QuickBooks', async () => {
      const result = await createQuickbooksCreditMemo({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: 'Restoration' }],
      });

      expect(result.isError).toBe(true);
      expect(mockQuickBooksInstance.createCreditMemo).not.toHaveBeenCalled();
    });

    it('should pass per-line ClassRef to QuickBooks when class_ref is given', async () => {
      mockQuickBooksInstance.createCreditMemo.mockImplementation((payload: any, cb: any) =>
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

      await createQuickbooksCreditMemo({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 1, unit_price: 100, class_ref: '682828' },
          { item_ref: 'item-2', qty: 1, unit_price: 50 },
        ],
      });

      const payload = (mockQuickBooksInstance.createCreditMemo.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '682828' });
      expect(payload.Line[1].SalesItemLineDetail.ClassRef).toBeUndefined();
    });

    it('should handle errors', async () => {
      mockQuickBooksInstance.createCreditMemo.mockImplementation((payload: any, cb: any) =>
        cb('Error occurred', null)
      );

      const result = await createQuickbooksCreditMemo({ customer_ref: 'cust-1', line_items: [] });

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await createQuickbooksCreditMemo({ customer_ref: 'cust-1', line_items: [] });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should create with all optional fields', async () => {
      const mockMemo = { Id: '123', TotalAmt: 200 };
      mockQuickBooksInstance.createCreditMemo.mockImplementation((payload: any, cb: any) => cb(null, mockMemo));

      const result = await createQuickbooksCreditMemo({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 2, unit_price: 100, description: 'Test item' }
        ],
        txn_date: '2024-01-15',
        doc_number: 'CM-001',
        private_note: 'Test credit memo'
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockMemo);
    });
  });

  describe('getQuickbooksCreditMemo', () => {
    it('should get a credit memo by ID', async () => {
      const mockMemo = { Id: '123' };
      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) => cb(null, mockMemo));

      const result = await getQuickbooksCreditMemo('123');

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockMemo);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) =>
        cb(new Error('Not found'), null)
      );

      const result = await getQuickbooksCreditMemo('999');

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await getQuickbooksCreditMemo('123');

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });
  });

  describe('updateQuickbooksCreditMemo', () => {
    it('should update a credit memo', async () => {
      const mockUpdated = { Id: '123' };
      mockQuickBooksInstance.updateCreditMemo.mockImplementation((payload: any, cb: any) => cb(null, mockUpdated));

      const result = await updateQuickbooksCreditMemo({ id: '123', sync_token: '0' });

      expect(result.isError).toBe(false);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.updateCreditMemo.mockImplementation((payload: any, cb: any) =>
        cb(new Error('Update failed'), null)
      );

      const result = await updateQuickbooksCreditMemo({ id: '123', sync_token: '0' });

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await updateQuickbooksCreditMemo({ id: '123', sync_token: '0' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should update with all optional fields', async () => {
      const mockUpdated = { Id: '123', DocNumber: 'CM-002' };
      mockQuickBooksInstance.updateCreditMemo.mockImplementation((payload: any, cb: any) => cb(null, mockUpdated));

      const result = await updateQuickbooksCreditMemo({
        id: '123',
        sync_token: '0',
        customer_ref: 'cust-2',
        private_note: 'Updated note',
        doc_number: 'CM-002'
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockUpdated);
    });

    it('should update line_items via read-merge-write, preserving omitted ClassRef/TaxCodeRef/ItemRef/UnitPrice and recomputing Amount', async () => {
      const currentMemo = {
        Id: '123',
        SyncToken: '2',
        CustomerRef: { value: 'cust-1', name: 'Acme' },
        Line: [
          {
            Id: '1',
            LineNum: 1,
            Description: 'Original consulting',
            Amount: 500,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: {
              ItemRef: { value: '10', name: 'Consulting' },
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
      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) => cb(null, currentMemo));
      let sentPayload: any;
      mockQuickBooksInstance.updateCreditMemo.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, { ...payload, SyncToken: '3' });
      });

      const result = await updateQuickbooksCreditMemo({
        id: '123',
        line_items: [{ id: '1', qty: 3 }],
        global_tax_calculation: 'TaxExcluded',
      });

      expect(result.isError).toBe(false);
      expect(mockQuickBooksInstance.getCreditMemo).toHaveBeenCalledWith('123', expect.any(Function));
      expect(sentPayload.sparse).toBe(true);
      expect(sentPayload.SyncToken).toBe('2');
      expect(sentPayload.CustomerRef).toBeUndefined();
      expect(sentPayload.GlobalTaxCalculation).toBe('TaxExcluded');
      expect(sentPayload.Line).toHaveLength(1);
      expect(sentPayload.Line[0].Amount).toBe(300);
      expect(sentPayload.Line[0].SalesItemLineDetail.ItemRef).toEqual({ value: '10', name: 'Consulting' });
      expect(sentPayload.Line[0].SalesItemLineDetail.UnitPrice).toBe(100);
      expect(sentPayload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '100', name: 'Ops' });
      expect(sentPayload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: 'TAX' });
    });

    it('should fetch SyncToken when omitted on header-only update and keep fast path when supplied', async () => {
      mockQuickBooksInstance.updateCreditMemo.mockImplementation((payload: any, cb: any) => cb(null, payload));

      await updateQuickbooksCreditMemo({ id: '123', sync_token: '7', private_note: '' });
      expect(mockQuickBooksInstance.getCreditMemo).not.toHaveBeenCalled();

      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) =>
        cb(null, { Id: '123', SyncToken: '9' })
      );
      const res = await updateQuickbooksCreditMemo({ id: '123', doc_number: '' });
      expect(res.isError).toBe(false);
      expect(mockQuickBooksInstance.getCreditMemo).toHaveBeenCalledTimes(1);
      expect(res.result.SyncToken).toBe('9');
      expect(res.result.DocNumber).toBe('');
      expect(res.result.Line).toBeUndefined();

      // Empty sync_token falls back to fetched SyncToken, while "0" wins over fetched SyncToken
      const emptyTokenRes = await updateQuickbooksCreditMemo({ id: '123', sync_token: '' });
      expect(emptyTokenRes.isError).toBe(false);
      expect(emptyTokenRes.result.SyncToken).toBe('9');

      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) =>
        cb(null, {
          Id: '123',
          SyncToken: '9',
          Line: [
            {
              Id: '1',
              Amount: 100,
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '10' }, Qty: 1, UnitPrice: 100 },
            },
          ],
        })
      );
      const zeroTokenRes = await updateQuickbooksCreditMemo({
        id: '123',
        sync_token: '0',
        line_items: [{ id: '1', qty: 2 }],
      });
      expect(zeroTokenRes.isError).toBe(false);
      expect(zeroTokenRes.result.SyncToken).toBe('0');
    });

    it('should reject non-numeric class_ref and unknown line id before updating QuickBooks', async () => {
      const badClass = await updateQuickbooksCreditMemo({
        id: '123',
        line_items: [{ id: '1', class_ref: 'Operations' }],
      });
      expect(badClass.isError).toBe(true);
      expect(mockQuickBooksInstance.getCreditMemo).not.toHaveBeenCalled();

      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) =>
        cb(null, { Id: '123', SyncToken: '1', Line: [] })
      );
      const unknownId = await updateQuickbooksCreditMemo({
        id: '123',
        line_items: [{ id: '99' }],
      });
      expect(unknownId.isError).toBe(true);
      expect(unknownId.error).toContain('Line Id "99" was not found');
      expect(mockQuickBooksInstance.updateCreditMemo).not.toHaveBeenCalled();
    });

    it('should handle getCreditMemo failures and enrich API errors when class_ref was sent', async () => {
      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) =>
        cb(new Error('Not found'), null)
      );
      const readErr = await updateQuickbooksCreditMemo({ id: '404', line_items: [{ id: '1' }] });
      expect(readErr.isError).toBe(true);
      expect(readErr.error).toContain('Not found');

      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) =>
        cb(null, {
          Id: '123',
          SyncToken: '1',
          Line: [
            {
              Id: '1',
              Amount: 100,
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '10' }, Qty: 1, UnitPrice: 100 },
            },
          ],
        })
      );
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxn: false, ClassTrackingPerTxnLine: false } })
      );
      mockQuickBooksInstance.updateCreditMemo.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('Bad Request'), null)
      );
      const writeErr = await updateQuickbooksCreditMemo({
        id: '123',
        line_items: [{ id: '1', class_ref: '100' }],
      });
      expect(writeErr.isError).toBe(true);
      expect(writeErr.error).toContain('Class tracking appears to be off');
    });

    it('should error when QuickBooks drops a ClassRef during line_items update', async () => {
      const currentMemo = {
        Id: '123',
        SyncToken: '2',
        Line: [
          {
            Id: '1',
            Amount: 100,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: {
              ItemRef: { value: '10' },
              Qty: 1,
              UnitPrice: 100,
              ClassRef: { value: '100' },
            },
          },
        ],
      };
      mockQuickBooksInstance.getCreditMemo.mockImplementation((_id: any, cb: any) => cb(null, currentMemo));
      mockQuickBooksInstance.updateCreditMemo.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '123',
          SyncToken: '3',
          Line: [
            {
              Id: '1',
              Amount: 200,
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '10' }, Qty: 2, UnitPrice: 100 },
            },
          ],
        })
      );

      const result = await updateQuickbooksCreditMemo({
        id: '123',
        sync_token: '2',
        line_items: [{ id: '1', qty: 2 }],
      });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('ClassRef');
    });
  });


  describe('searchQuickbooksCreditMemos', () => {
    it('should search credit memos', async () => {
      const mockMemos = [{ Id: '1' }];
      mockQuickBooksInstance.findCreditMemos.mockImplementation((criteria: any, cb: any) =>
        cb(null, { QueryResponse: { CreditMemo: mockMemos } })
      );

      const result = await searchQuickbooksCreditMemos({});

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockMemos);
    });

    it('should search with all filter options', async () => {
      mockQuickBooksInstance.findCreditMemos.mockImplementation((criteria: any, cb: any) =>
        cb(null, { QueryResponse: { CreditMemo: [] } })
      );

      const result = await searchQuickbooksCreditMemos({
        customer_ref: 'cust-1',
        txn_date_from: '2024-01-01',
        txn_date_to: '2024-12-31',
        limit: 50
      });

      expect(result.isError).toBe(false);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.findCreditMemos.mockImplementation((criteria: any, cb: any) =>
        cb(new Error('Search failed'), null)
      );

      const result = await searchQuickbooksCreditMemos({});

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await searchQuickbooksCreditMemos({});

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should handle empty QueryResponse', async () => {
      mockQuickBooksInstance.findCreditMemos.mockImplementation((criteria: any, cb: any) =>
        cb(null, { QueryResponse: {} })
      );

      const result = await searchQuickbooksCreditMemos({ limit: 5 });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual([]);
    });
  });
});


