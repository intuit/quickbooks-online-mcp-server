/**
 * get_journal_entry: the id may arrive as `id` or either legacy alias
 * (`journal_entry_id`, `entry_id`), and the handler tolerates a missing
 * `params` envelope. These pin the "at least one id" rule (enforced in the
 * handler, so the schema stays a plain object), the alias precedence, and the
 * envelope fallbacks — asserting on the id actually forwarded to the (mocked)
 * handler.
 */
import { jest, describe, it, expect } from '@jest/globals';

// `id` is optional here because the tool can forward undefined (see the
// no-arguments test), even though the real handler is typed (id: string).
const mockGetJournalEntry = jest.fn<(id?: string) => Promise<any>>();

jest.unstable_mockModule('../../../src/handlers/get-quickbooks-journal-entry.handler', () => ({
  getQuickbooksJournalEntry: mockGetJournalEntry,
}));

const { GetJournalEntryTool } = await import('../../../src/tools/get-journal-entry.tool');

const getJournalEntry = GetJournalEntryTool.handler as (args: any) => Promise<any>;

const found = (entry: unknown) => ({ result: entry, isError: false, error: null });

describe('get_journal_entry schema', () => {
  it('stays a plain object so unsupported-parameter reporting sees its keys', () => {
    expect(Object.keys((GetJournalEntryTool.schema as any).shape)).toEqual(['id', 'journal_entry_id', 'entry_id']);
  });

  it.each([
    ['id', { id: '7' }],
    ['journal_entry_id', { journal_entry_id: '8' }],
    ['entry_id', { entry_id: '9' }],
  ])('accepts the id supplied only as %s', (_name, input) => {
    const result = GetJournalEntryTool.schema.safeParse(input);

    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toEqual(input);
  });
});

describe('get_journal_entry tool handler', () => {
  it('forwards the entry_id alias when neither id nor journal_entry_id is given', async () => {
    mockGetJournalEntry.mockResolvedValue(found({ Id: '9' }));

    const result = await getJournalEntry({ params: { entry_id: '9' } });

    expect(mockGetJournalEntry).toHaveBeenCalledWith('9');
    expect(result).toEqual({
      content: [
        { type: 'text', text: 'Journal entry retrieved:' },
        { type: 'text', text: JSON.stringify({ Id: '9' }) },
      ],
    });
  });

  it('prefers id over both aliases when several are supplied', async () => {
    mockGetJournalEntry.mockResolvedValue(found({ Id: '1' }));

    await getJournalEntry({ params: { id: '1', journal_entry_id: '2', entry_id: '3' } });

    expect(mockGetJournalEntry).toHaveBeenCalledWith('1');
  });

  it('reads the id from a flat (un-enveloped) argument object', async () => {
    mockGetJournalEntry.mockResolvedValue(found({ Id: '5' }));

    await getJournalEntry({ id: '5' });

    expect(mockGetJournalEntry).toHaveBeenCalledWith('5');
  });

  it.each([
    ['no arguments at all', undefined],
    ['an empty envelope', { params: {} }],
    ['empty-string ids under every name', { params: { id: '', journal_entry_id: '', entry_id: '' } }],
  ])('asks for the id, without calling QuickBooks, when given %s', async (_name, args) => {
    const result = await getJournalEntry(args);

    expect(mockGetJournalEntry).not.toHaveBeenCalled();
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Error: Provide the journal entry id (params.id).' }],
    });
  });

  it('reports a handler failure as an "Error getting journal entry" message', async () => {
    mockGetJournalEntry.mockResolvedValue({
      result: null,
      isError: true,
      error: 'Error: Object Not Found: JournalEntry 404',
    });

    const result = await getJournalEntry({ params: { id: '404' } });

    expect(mockGetJournalEntry).toHaveBeenCalledWith('404');
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Error getting journal entry: Error: Object Not Found: JournalEntry 404' }],
    });
  });
});
