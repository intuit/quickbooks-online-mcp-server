import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// ESM-compatible module mocking
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

// Dynamic imports after mock setup
const { updateQuickbooksEstimate } = await import('../../../src/handlers/update-quickbooks-estimate.handler');

describe('updateQuickbooksEstimate (sparse)', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  it('fetches the current estimate and sends a sparse update with its SyncToken', async () => {
    const existing = {
      Id: '42',
      SyncToken: '3',
      CustomerRef: { value: '7' },
      CustomerMemo: { value: 'Thanks!' },
      Line: [{ Amount: 100 }],
    };
    mockQuickBooksInstance.getEstimate.mockImplementation((id: any, cb: any) => cb(null, existing));
    mockQuickBooksInstance.updateEstimate.mockImplementation((payload: any, cb: any) => cb(null, { ...payload, SyncToken: '4' }));

    const result = await updateQuickbooksEstimate({ estimate_id: '42', patch: { TxnDate: '2026-10-05' } });

    expect(result.isError).toBe(false);
    expect((mockQuickBooksInstance.getEstimate.mock.calls[0] as any)[0]).toBe('42');
    const payload = (mockQuickBooksInstance.updateEstimate.mock.calls[0] as any)[0];
    expect(payload).toEqual({ Id: '42', SyncToken: '3', sparse: true, TxnDate: '2026-10-05' });
  });

  it('does not let the patch override Id or sparse', async () => {
    mockQuickBooksInstance.getEstimate.mockImplementation((id: any, cb: any) => cb(null, { Id: '42', SyncToken: '0' }));
    mockQuickBooksInstance.updateEstimate.mockImplementation((payload: any, cb: any) => cb(null, payload));

    await updateQuickbooksEstimate({ estimate_id: '42', patch: { Id: '99', sparse: false } });

    const payload = (mockQuickBooksInstance.updateEstimate.mock.calls[0] as any)[0];
    expect(payload.Id).toBe('42');
    expect(payload.sparse).toBe(true);
  });

  it('returns an error without updating when the estimate cannot be fetched', async () => {
    mockQuickBooksInstance.getEstimate.mockImplementation((id: any, cb: any) => cb(new Error('Object Not Found')));

    const result = await updateQuickbooksEstimate({ estimate_id: 'nope', patch: {} });

    expect(result.isError).toBe(true);
    expect(result.error).toContain('Object Not Found');
    expect(mockQuickBooksInstance.updateEstimate).not.toHaveBeenCalled();
  });

  it('returns an error when the update call fails', async () => {
    mockQuickBooksInstance.getEstimate.mockImplementation((id: any, cb: any) => cb(null, { Id: '42', SyncToken: '0' }));
    mockQuickBooksInstance.updateEstimate.mockImplementation((payload: any, cb: any) => cb(new Error('Stale object')));

    const result = await updateQuickbooksEstimate({ estimate_id: '42', patch: {} });

    expect(result.isError).toBe(true);
    expect(result.error).toContain('Stale object');
  });

  it('merges structured line_items without requiring patch and preserves omitted refs', async () => {
    const existing = {
      Id: '42',
      SyncToken: '3',
      Line: [
        {
          Id: '1',
          Amount: 300,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '5' },
            Qty: 3,
            UnitPrice: 100,
            ClassRef: { value: '300' },
            TaxCodeRef: { value: 'TAX' },
          },
        },
        {
          Amount: 300,
          DetailType: 'SubTotalLineDetail',
          SubTotalLineDetail: {},
        },
      ],
    };
    mockQuickBooksInstance.getEstimate.mockImplementation((_id: any, cb: any) => cb(null, existing));
    let sentPayload: any;
    mockQuickBooksInstance.updateEstimate.mockImplementation((payload: any, cb: any) => {
      sentPayload = payload;
      cb(null, { ...payload, SyncToken: '4' });
    });

    const result = await updateQuickbooksEstimate({
      estimate_id: '42',
      line_items: [{ id: '1', class_ref: '400' }],
      global_tax_calculation: 'TaxInclusive',
    });

    expect(result.isError).toBe(false);
    expect(sentPayload.sparse).toBe(true);
    expect(sentPayload.GlobalTaxCalculation).toBe('TaxInclusive');
    expect(sentPayload.Line).toHaveLength(1);
    expect(sentPayload.Line[0].Amount).toBe(300);
    expect(sentPayload.Line[0].SalesItemLineDetail.ItemRef).toEqual({ value: '5' });
    expect(sentPayload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '400' });
    expect(sentPayload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: 'TAX' });
  });

  it('merges raw patch.Line, validates errors, and enriches API errors with class_ref', async () => {
    const existing = {
      Id: '42',
      SyncToken: '3',
      Line: [
        {
          Id: '1',
          Amount: 300,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '5' },
            Qty: 3,
            UnitPrice: 100,
            ClassRef: { value: '300' },
          },
        },
      ],
    };

    const missingInputs = await updateQuickbooksEstimate({ estimate_id: '42' });
    expect(missingInputs.isError).toBe(true);
    expect(mockQuickBooksInstance.getEstimate).not.toHaveBeenCalled();

    mockQuickBooksInstance.getEstimate.mockImplementation((_id: any, cb: any) => cb(null, existing));
    let sentPayload: any;
    mockQuickBooksInstance.updateEstimate.mockImplementation((payload: any, cb: any) => {
      sentPayload = payload;
      cb(null, { ...payload, SyncToken: '4' });
    });

    const rawRes = await updateQuickbooksEstimate({
      estimate_id: '42',
      patch: { Line: [{ Id: '1', SalesItemLineDetail: { Qty: 4 } }] },
    });
    expect(rawRes.isError).toBe(false);
    expect(sentPayload.Line[0].Amount).toBe(400);
    expect(sentPayload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '300' });

    const mergeErr = await updateQuickbooksEstimate({
      estimate_id: '42',
      line_items: [{ id: '999' }],
    });
    expect(mergeErr.isError).toBe(true);

    mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
      cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxn: false, ClassTrackingPerTxnLine: false } })
    );
    mockQuickBooksInstance.updateEstimate.mockImplementation((_payload: any, cb: any) =>
      cb(new Error('Estimate write failed'), null)
    );
    const writeErr = await updateQuickbooksEstimate({
      estimate_id: '42',
      line_items: [{ id: '1', class_ref: '400' }],
    });
    expect(writeErr.isError).toBe(true);
    expect(writeErr.error).toContain('Class tracking appears to be off');
  });

  it('verifies dropped ClassRef/TaxCodeRef end-to-end and allows intentional raw patch.Line ClassRef clearing', async () => {
    const existing = {
      Id: '42',
      SyncToken: '3',
      Line: [
        {
          Id: '1',
          Amount: 300,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '5' },
            Qty: 3,
            UnitPrice: 100,
            ClassRef: { value: '300' },
            TaxCodeRef: { value: 'TAX' },
          },
        },
      ],
    };
    mockQuickBooksInstance.getEstimate.mockImplementation((_id: any, cb: any) => cb(null, existing));
    mockQuickBooksInstance.updateEstimate.mockImplementation((_payload: any, cb: any) =>
      cb(null, {
        Id: '42',
        SyncToken: '4',
        Line: [
          {
            Id: '1',
            Amount: 400,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '5' }, Qty: 4, UnitPrice: 100, TaxCodeRef: { value: 'TAX' } },
          },
        ],
      })
    );

    const droppedClass = await updateQuickbooksEstimate({
      estimate_id: '42',
      patch: { Line: [{ Id: '1', SalesItemLineDetail: { Qty: 4 } }] },
    });
    expect(droppedClass.isError).toBe(true);
    expect(droppedClass.error).toContain('ClassRef');

    const intentionalClear = await updateQuickbooksEstimate({
      estimate_id: '42',
      patch: { Line: [{ Id: '1', SalesItemLineDetail: { Qty: 4, ClassRef: null } }] },
    });
    expect(intentionalClear.isError).toBe(false);

    mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
      cb(null, { TaxPrefs: { PartnerTaxEnabled: true } })
    );
    mockQuickBooksInstance.updateEstimate.mockImplementation((_payload: any, cb: any) =>
      cb(null, {
        Id: '42',
        SyncToken: '4',
        Line: [
          {
            Id: '1',
            Amount: 300,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '5' }, Qty: 3, UnitPrice: 100, ClassRef: { value: '300' } },
          },
        ],
      })
    );
    const astWarn = await updateQuickbooksEstimate({
      estimate_id: '42',
      line_items: [{ id: '1', description: 'AST warning check' }],
    });
    expect(astWarn.isError).toBe(false);
    expect(astWarn.result._warning).toContain('Automated Sales Tax');
  });
});
