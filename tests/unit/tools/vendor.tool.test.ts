import { jest, describe, it, expect } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass } from '../../mocks/quickbooks.mock';

// The tool modules import their handlers, which import the quickbooks-client.
// Mock the client so importing the tool doesn't spin up real auth/config.
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { CreateVendorTool } = await import('../../../src/tools/create-vendor.tool');
const { UpdateVendorTool } = await import('../../../src/tools/update-vendor.tool');

describe('update-vendor schema', () => {
  it('keeps Active so a vendor can be made inactive with only Id and SyncToken', () => {
    const result = UpdateVendorTool.schema.safeParse({ vendor: { Id: '56', SyncToken: '0', Active: false } });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.vendor).toEqual({ Id: '56', SyncToken: '0', Active: false });
  });

  it('rejects a non-boolean Active', () => {
    const result = UpdateVendorTool.schema.safeParse({ vendor: { Id: '56', SyncToken: '0', Active: 'no' } });
    expect(result.success).toBe(false);
  });
});

describe('create-vendor schema', () => {
  it('accepts currency_ref and CompanyName', () => {
    const result = CreateVendorTool.schema.safeParse({
      vendor: { DisplayName: 'Acme Corp', CompanyName: 'Acme Corp' },
      currency_ref: 'USD',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.currency_ref).toBe('USD');
      expect(result.data.vendor.CompanyName).toBe('Acme Corp');
    }
  });
});
