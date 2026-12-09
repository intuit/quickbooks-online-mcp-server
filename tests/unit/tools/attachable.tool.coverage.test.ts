/**
 * Tool-layer tests for search_attachables and get_entity_attachments.
 *
 * This file mocks the handler modules to pin what each tool forwards, how it
 * reports a handler failure, and get_entity_attachments' incomplete-scan
 * notice.
 */
import { jest, describe, it, expect } from '@jest/globals';

const mockSearchAttachables = jest.fn<(data: any) => Promise<any>>();
const mockGetEntityAttachments = jest.fn<(data: any) => Promise<any>>();

jest.unstable_mockModule('../../../src/handlers/search-quickbooks-attachables.handler', () => ({
  searchQuickbooksAttachables: mockSearchAttachables,
  getQuickbooksEntityAttachments: mockGetEntityAttachments,
}));

const { SearchAttachablesTool } = await import('../../../src/tools/search-attachables.tool');
const { GetEntityAttachmentsTool } = await import('../../../src/tools/get-entity-attachments.tool');

const run = (tool: { handler: unknown }, params: unknown) =>
  (tool.handler as (args: any) => Promise<any>)({ params });

const fail = (error: string) => ({ result: null, isError: true, error });

// Both tools report a handler failure the same way: one text item,
// "Error: " + the handler's message, and nothing else (no partial result).
const errorOnly = (message: string) => ({ content: [{ type: 'text', text: `Error: ${message}` }] });

describe('attachable search tools report handler failures', () => {
  it('search_attachables forwards its filters unchanged and surfaces the error', async () => {
    const params = { file_name_like: 'invoice', created_after: '2026-01-01', limit: 50 };
    mockSearchAttachables.mockResolvedValue(fail('Error: QueryParserError'));

    const result = await run(SearchAttachablesTool, params);

    expect(mockSearchAttachables).toHaveBeenCalledWith(params);
    expect(result).toEqual(errorOnly('Error: QueryParserError'));
  });

  it('get_entity_attachments forwards its params unchanged and surfaces the error', async () => {
    const params = { entity_type: 'Bill', entity_id: '24238', max_scan: 2000 };
    mockGetEntityAttachments.mockResolvedValue(fail('Error: Throttled'));

    const result = await run(GetEntityAttachmentsTool, params);

    expect(mockGetEntityAttachments).toHaveBeenCalledWith(params);
    expect(result).toEqual(errorOnly('Error: Throttled'));
  });
});

describe('get_entity_attachments scan-completeness notice', () => {
  const match = { Id: '1', FileName: 'vendor-invoice.pdf', AttachableRef: [{ EntityRef: { type: 'Bill', value: '24238' } }] };

  it('warns that the result may be incomplete when the scan cap was reached', async () => {
    mockGetEntityAttachments.mockResolvedValue({
      result: { matches: [match], scanned: 2000, complete: false },
      isError: false,
      error: null,
    });

    const result = await run(GetEntityAttachmentsTool, { entity_type: 'Bill', entity_id: '24238', max_scan: 2000 });

    expect(result.content[0]).toEqual({
      type: 'text',
      text:
        'Found 1 attachment(s) for Bill 24238 (scanned 2000 attachables' +
        ' — scan cap reached, result may be incomplete; raise max_scan):',
    });
    expect(JSON.parse(result.content[1].text)).toEqual([match]);
  });

  it('omits the warning when the scan exhausted every attachable', async () => {
    mockGetEntityAttachments.mockResolvedValue({
      result: { matches: [], scanned: 37, complete: true },
      isError: false,
      error: null,
    });

    const result = await run(GetEntityAttachmentsTool, { entity_type: 'Purchase', entity_id: '8' });

    expect(result.content[0].text).toBe('Found 0 attachment(s) for Purchase 8 (scanned 37 attachables):');
    expect(JSON.parse(result.content[1].text)).toEqual([]);
  });
});

describe('search_attachables success', () => {
  it('reports the count and returns the attachables as indented JSON', async () => {
    const rows = [{ Id: '2', FileName: 'b.pdf' }, { Id: '1', FileName: 'a.pdf' }];
    mockSearchAttachables.mockResolvedValue({ result: rows, isError: false, error: null });

    const result = await run(SearchAttachablesTool, { orderby: 'FileName ASC' });

    expect(mockSearchAttachables).toHaveBeenCalledWith({ orderby: 'FileName ASC' });
    expect(result).toEqual({
      content: [
        { type: 'text', text: 'Found 2 attachables:' },
        { type: 'text', text: JSON.stringify(rows, null, 2) },
      ],
    });
  });
});
