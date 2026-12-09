/**
 * Tool-layer tests for create-bill, update-bill and create-vendor.
 *
 * The handler modules are mocked outright, so these pin only what the TOOL
 * does: which slice of the MCP envelope it hands the handler (the nested
 * `bill` / `vendor` object, not the whole params), and how it shapes the
 * handler's success and error results into MCP content.
 */
import { jest, describe, it, expect } from '@jest/globals';

const mockCreateBill = jest.fn<(bill: any) => Promise<any>>();
const mockUpdateBill = jest.fn<(bill: any) => Promise<any>>();
const mockCreateVendor = jest.fn<(vendor: any) => Promise<any>>();

// Mocking the handlers also keeps the real quickbooks-client (which throws at
// import time without OAuth env vars) out of the module graph.
jest.unstable_mockModule('../../../src/handlers/create-quickbooks-bill.handler', () => ({
  createQuickbooksBill: mockCreateBill,
}));
jest.unstable_mockModule('../../../src/handlers/update-quickbooks-bill.handler', () => ({
  updateQuickbooksBill: mockUpdateBill,
}));
jest.unstable_mockModule('../../../src/handlers/create-quickbooks-vendor.handler', () => ({
  createQuickbooksVendor: mockCreateVendor,
}));

const { CreateBillTool } = await import('../../../src/tools/create-bill.tool');
const { UpdateBillTool } = await import('../../../src/tools/update-bill.tool');
const { CreateVendorTool } = await import('../../../src/tools/create-vendor.tool');

// The typed signature is the MCP ToolCallback (args, extra); the implementations
// ignore `extra`, so they are invoked as plain functions here.
const createBill = CreateBillTool.handler as (args: any) => Promise<any>;
const updateBill = UpdateBillTool.handler as (args: any) => Promise<any>;
const createVendor = CreateVendorTool.handler as (args: any) => Promise<any>;

const ok = (result: unknown) => ({ result, isError: false, error: null });
const fail = (error: string) => ({ result: null, isError: true, error });

describe('create-bill tool handler', () => {
  const bill = {
    VendorRef: { value: '56' },
    Line: [
      {
        Amount: 42.5,
        DetailType: 'AccountBasedExpenseLineDetail',
        AccountBasedExpenseLineDetail: { AccountRef: { value: '7' } },
      },
    ],
  };

  it('forwards only params.bill to the handler and returns the created bill as compact JSON', async () => {
    const created = { Id: '901', SyncToken: '0', TotalAmt: 42.5 };
    mockCreateBill.mockResolvedValue(ok(created));

    const result = await createBill({ params: { bill } });

    expect(mockCreateBill).toHaveBeenCalledTimes(1);
    expect(mockCreateBill).toHaveBeenCalledWith(bill);
    // Single content item, un-indented JSON (unlike the attachable tools).
    expect(result).toEqual({ content: [{ type: 'text', text: JSON.stringify(created) }] });
  });

  it('reports a handler failure as an "Error creating bill" message', async () => {
    mockCreateBill.mockResolvedValue(fail('Error: Business Validation Error: VendorRef is invalid'));

    const result = await createBill({ params: { bill } });

    expect(result).toEqual({
      content: [
        { type: 'text', text: 'Error creating bill: Error: Business Validation Error: VendorRef is invalid' },
      ],
    });
  });
});

describe('update-bill tool handler', () => {
  const patch = { Id: '901', PrivateNote: 'corrected memo' };

  it('forwards only params.bill to the handler and returns the updated bill as compact JSON', async () => {
    const updated = { Id: '901', SyncToken: '3', PrivateNote: 'corrected memo' };
    mockUpdateBill.mockResolvedValue(ok(updated));

    const result = await updateBill({ params: { bill: patch } });

    expect(mockUpdateBill).toHaveBeenCalledTimes(1);
    expect(mockUpdateBill).toHaveBeenCalledWith(patch);
    expect(result).toEqual({ content: [{ type: 'text', text: JSON.stringify(updated) }] });
  });

  it('reports a handler failure as an "Error updating bill" message', async () => {
    mockUpdateBill.mockResolvedValue(fail('Error: Stale Object Error'));

    const result = await updateBill({ params: { bill: patch } });

    expect(result).toEqual({
      content: [{ type: 'text', text: 'Error updating bill: Error: Stale Object Error' }],
    });
  });
});

describe('create-vendor tool handler', () => {
  const vendor = { DisplayName: 'ACME Supply', CurrencyRef: { value: 'USD' } };

  it('forwards only params.vendor to the handler and returns the created vendor as compact JSON', async () => {
    const created = { Id: '77', DisplayName: 'ACME Supply', CurrencyRef: { value: 'USD' } };
    mockCreateVendor.mockResolvedValue(ok(created));

    const result = await createVendor({ params: { vendor } });

    expect(mockCreateVendor).toHaveBeenCalledTimes(1);
    expect(mockCreateVendor).toHaveBeenCalledWith(vendor);
    expect(result).toEqual({ content: [{ type: 'text', text: JSON.stringify(created) }] });
  });

  it('reports a handler failure as an "Error creating vendor" message', async () => {
    mockCreateVendor.mockResolvedValue(fail('Error: Duplicate Name Exists Error'));

    const result = await createVendor({ params: { vendor } });

    expect(result).toEqual({
      content: [{ type: 'text', text: 'Error creating vendor: Error: Duplicate Name Exists Error' }],
    });
  });
});
