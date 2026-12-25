import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ToolDefinition } from '../../../src/types/tool-definition';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { RegisterTool } = await import('../../../src/helpers/register-tool');
const { UpdateCreditMemoTool } = await import('../../../src/tools/update-credit-memo.tool');
const { UpdateSalesReceiptTool } = await import('../../../src/tools/update-sales-receipt.tool');
const { UpdateRefundReceiptTool } = await import('../../../src/tools/update-refund-receipt.tool');
const { UpdateInvoiceTool } = await import('../../../src/tools/update-invoice.tool');
const { UpdateEstimateTool } = await import('../../../src/tools/update-estimate.tool');

describe('sales update tools', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe('Group A tool schemas & handlers', () => {
    const groupA = [
      {
        label: 'credit memo',
        tool: UpdateCreditMemoTool,
        updateMethod: 'updateCreditMemo' as const,
        successText: 'Credit memo updated successfully:',
        errorText: 'Error updating credit memo:',
      },
      {
        label: 'sales receipt',
        tool: UpdateSalesReceiptTool,
        updateMethod: 'updateSalesReceipt' as const,
        successText: 'Sales receipt updated successfully:',
        errorText: 'Error updating sales receipt:',
      },
      {
        label: 'refund receipt',
        tool: UpdateRefundReceiptTool,
        updateMethod: 'updateRefundReceipt' as const,
        successText: 'Refund receipt updated successfully:',
        errorText: 'Error updating refund receipt:',
      },
    ];

    it.each(groupA)('$label schema allows optional sync_token, accepts line_items, and rejects empty line_items', ({ tool }) => {
      expect(tool.schema.safeParse({ id: '1', line_items: [{ id: '1', qty: 2 }] }).success).toBe(true);
      expect(tool.schema.safeParse({ id: '1', sync_token: '0', global_tax_calculation: 'TaxExcluded' }).success).toBe(true);
      expect(tool.schema.safeParse({ id: '1', line_items: [] }).success).toBe(false);
      expect(tool.schema.safeParse({ id: '' }).success).toBe(false);
    });

    it.each(groupA)('$label toolHandler formats both success and error responses', async ({ tool, updateMethod, successText, errorText }) => {
      mockQuickBooksInstance[updateMethod].mockImplementation((_p: any, cb: any) =>
        cb(null, { Id: '1', SyncToken: '1' })
      );

      const ok = await (tool.handler as any)({ params: { id: '1', sync_token: '0', private_note: 'ok' } });
      expect(ok.content[0].text).toBe(successText);
      expect(ok.content[1].text).toContain('"Id": "1"');

      mockQuickBooksInstance[updateMethod].mockImplementation((_p: any, cb: any) =>
        cb(new Error('QBO fault'), null)
      );

      const bad = await (tool.handler as any)({ params: { id: '1', sync_token: '0' } });
      expect(bad.content[0].text).toContain(errorText);
      expect(bad.content[0].text).toContain('QBO fault');
    });
  });

  describe('Group B tool schemas', () => {
    it('update_invoice accepts line_items without patch and rejects empty line_items', () => {
      expect(UpdateInvoiceTool.schema.safeParse({ invoice_id: '10', line_items: [{ id: '1', qty: 3 }] }).success).toBe(true);
      expect(UpdateInvoiceTool.schema.safeParse({ invoice_id: '10', global_tax_calculation: 'TaxInclusive' }).success).toBe(true);
      expect(UpdateInvoiceTool.schema.safeParse({ invoice_id: '10', line_items: [] }).success).toBe(false);
    });

    it('update_estimate accepts line_items without patch and rejects empty line_items', () => {
      expect(UpdateEstimateTool.schema.safeParse({ estimate_id: '20', line_items: [{ id: '1', class_ref: '100' }] }).success).toBe(true);
      expect(UpdateEstimateTool.schema.safeParse({ estimate_id: '20', global_tax_calculation: 'NotApplicable' }).success).toBe(true);
      expect(UpdateEstimateTool.schema.safeParse({ estimate_id: '20', line_items: [] }).success).toBe(false);
    });
  });

  describe('RegisterTool nested unsupported-parameter diagnostics inside line_items[]', () => {
    const tools = [
      {
        tool: UpdateCreditMemoTool,
        getMethod: 'getCreditMemo' as const,
        updateMethod: 'updateCreditMemo' as const,
        params: { id: '10', line_items: [{ id: '1', qty: 2, bogus_line_field: 'nope' }] },
      },
      {
        tool: UpdateSalesReceiptTool,
        getMethod: 'getSalesReceipt' as const,
        updateMethod: 'updateSalesReceipt' as const,
        params: { id: '10', line_items: [{ id: '1', qty: 2, bogus_line_field: 'nope' }] },
      },
      {
        tool: UpdateRefundReceiptTool,
        getMethod: 'getRefundReceipt' as const,
        updateMethod: 'updateRefundReceipt' as const,
        params: { id: '10', line_items: [{ id: '1', qty: 2, bogus_line_field: 'nope' }] },
      },
      {
        tool: UpdateInvoiceTool,
        getMethod: 'getInvoice' as const,
        updateMethod: 'updateInvoice' as const,
        params: { invoice_id: '10', line_items: [{ id: '1', qty: 2, bogus_line_field: 'nope' }] },
      },
      {
        tool: UpdateEstimateTool,
        getMethod: 'getEstimate' as const,
        updateMethod: 'updateEstimate' as const,
        params: { estimate_id: '10', line_items: [{ id: '1', qty: 2, bogus_line_field: 'nope' }] },
      },
    ];

    it.each(tools)('strips and reports unknown nested key in line_items[] on $tool.name', async ({ tool, getMethod, updateMethod, params }) => {
      const existing = {
        Id: '10',
        SyncToken: '1',
        Line: [
          {
            Id: '1',
            Amount: 100,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '5' }, Qty: 1, UnitPrice: 100 },
          },
        ],
      };
      mockQuickBooksInstance[getMethod].mockImplementation((_id: any, cb: any) => cb(null, existing));
      let sentPayload: any;
      mockQuickBooksInstance[updateMethod].mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, { ...payload, SyncToken: '2' });
      });

      const server = new McpServer({ name: 'test', version: '0.0.1' });
      RegisterTool(server, tool as ToolDefinition<z.ZodTypeAny>);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'test-client', version: '0.0.1' });
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

      const res = await client.callTool({ name: tool.name, arguments: { params } });
      await client.close();

      const texts = (res.content as Array<{ text: string }>).map((c) => c.text);
      expect(texts[0]).toContain('line_items[0].bogus_line_field');
      expect(texts[0]).toContain('Supported in line_items[]:');
      expect(sentPayload.Line[0].bogus_line_field).toBeUndefined();
      expect(sentPayload.Line[0].Amount).toBe(200);
    });
  });
});
