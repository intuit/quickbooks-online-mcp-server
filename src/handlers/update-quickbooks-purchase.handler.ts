import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import { buildSparsePayload } from "../helpers/sparse-patch.js";
import { normalizePayloadGlobalTax } from "../helpers/global-tax.js";

export interface UpdatePurchaseInput {
  purchase_id: string;
  patch: Record<string, any>; // Fields to change; everything else is kept
}

/**
 * Sparse-update a purchase in QuickBooks Online. Fetches the current record only for
 * its SyncToken so callers only send the fields they want to change (a caller-supplied
 * SyncToken in the patch wins over the fetched one).
 */
export async function updateQuickbooksPurchase({ purchase_id, patch }: UpdatePurchaseInput): Promise<ToolResponse<any>> {
  try {
    // Same GlobalTaxCalculation normalization as create_purchase, before any
    // request is made: an invalid value would fail the update with QBO's opaque
    // "Failed to parse json object" fault. Copied so the caller's object is untouched.
    const normalizedPatch = normalizePayloadGlobalTax({ ...patch });
    const quickbooks = await QuickbooksClient.getInstance();

    const existing: any = await new Promise((res, rej) => {
      (quickbooks as any).getPurchase(purchase_id, (e: any, found: any) => (e ? rej(e) : res(found)));
    });

    const updatePayload = buildSparsePayload(purchase_id, existing, normalizedPatch);

    return new Promise((resolve) => {
      quickbooks.updatePurchase(updatePayload, (err: any, updated: any) => {
        if (err) {
          resolve({ result: null, isError: true, error: formatError(err) });
        } else {
          resolve({ result: updated, isError: false, error: null });
        }
      });
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
