import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

export interface UpdateDepositLineInput {
  id?: string;
  amount?: number;
  account_ref?: string;
  description?: string;
  tax_code_ref?: string;
}

export interface UpdateDepositInput {
  id: string;
  sync_token: string;
  private_note?: string;
  line_items?: UpdateDepositLineInput[];
}

// Overlay the caller's line changes onto the fetched lines. A change with an
// id edits that line and keeps every field it does not name (Entity, ClassRef,
// LinkedTxn, ...); a change without an id adds a new line. Lines the caller
// does not mention are sent back unchanged.
function mergeLines(currentLines: any[], changes: UpdateDepositLineInput[]): any[] {
  const lines = currentLines.map((l) => ({ ...l }));
  for (const change of changes) {
    if (change.id === undefined) {
      if (change.amount === undefined) throw new Error("A new deposit line (no id) needs an amount");
      lines.push({
        Amount: change.amount,
        Description: change.description,
        DetailType: "DepositLineDetail",
        DepositLineDetail: {
          AccountRef: change.account_ref ? { value: change.account_ref } : undefined,
          TaxCodeRef: change.tax_code_ref ? { value: change.tax_code_ref } : undefined,
        },
      });
      continue;
    }
    const idx = lines.findIndex((l) => String(l.Id) === String(change.id));
    if (idx === -1) throw new Error(`Deposit has no line with id ${change.id}`);
    const line = lines[idx];
    if (change.amount !== undefined) line.Amount = change.amount;
    if (change.description !== undefined) line.Description = change.description;
    if (change.account_ref || change.tax_code_ref) {
      line.DepositLineDetail = { ...(line.DepositLineDetail ?? {}) };
      if (change.account_ref) line.DepositLineDetail.AccountRef = { value: change.account_ref };
      if (change.tax_code_ref) line.DepositLineDetail.TaxCodeRef = { value: change.tax_code_ref };
    }
  }
  return lines;
}

export async function updateQuickbooksDeposit(data: UpdateDepositInput): Promise<ToolResponse<any>> {
  try {
    const quickbooks = await QuickbooksClient.getInstance();

    // QBO rejects a sparse Deposit update that omits DepositToAccountRef (and
    // other required fields), and a Line array always replaces every line.
    // Fetch the current record, overlay the caller's changes and send the full
    // object back, so nothing the caller did not name is lost. sparse must be
    // sent as false: node-quickbooks sets sparse:true on any entity that lacks
    // the key.
    const current: any = await new Promise((resolve, reject) => {
      (quickbooks as any).getDeposit(data.id, (err: any, deposit: any) => {
        if (err) reject(err); else resolve(deposit);
      });
    });

    const payload: any = { ...current, Id: data.id, SyncToken: data.sync_token, sparse: false };
    if (data.private_note) payload.PrivateNote = data.private_note;
    if (data.line_items && data.line_items.length > 0) {
      payload.Line = mergeLines(current.Line ?? [], data.line_items);
    }

    return new Promise((resolve) => {
      (quickbooks as any).updateDeposit(payload, (err: any, updated: any) => {
        if (err) resolve({ result: null, isError: true, error: formatError(err) });
        else resolve({ result: updated, isError: false, error: null });
      });
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
