import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import { buildSparsePayload } from "../helpers/sparse-patch.js";
import { formatSalesCreateError } from "../helpers/sales-line-class-ref.js";
import {
  mergeRawSalesLines,
  mergeStructuredSalesLines,
  SalesGlobalTaxCalculation,
  SalesUpdateLineItemInput,
  validatePatchLineOptions,
  verifySalesLineUpdate,
} from "../helpers/sales-line-update.js";

export interface UpdateInvoiceInput {
  invoice_id: string;
  patch?: Record<string, any>; // Sparse update fields per Quickbooks spec
  line_items?: SalesUpdateLineItemInput[];
  global_tax_calculation?: SalesGlobalTaxCalculation;
}

export async function updateQuickbooksInvoice({
  invoice_id,
  patch,
  line_items,
  global_tax_calculation,
}: UpdateInvoiceInput): Promise<ToolResponse<any>> {
  try {
    const validationError = validatePatchLineOptions({ patch, line_items, global_tax_calculation });
    if (validationError) {
      return { result: null, isError: true, error: validationError };
    }

    const quickbooks = await QuickbooksClient.getInstance();

    // Need SyncToken (and existing lines when updating Line); fetch existing invoice first
    const existing: any = await new Promise((res, rej) => {
      (quickbooks as any).getInvoice(invoice_id, (e: any, inv: any) => (e ? rej(e) : res(inv)));
    });

    const basePatch = patch ?? {};
    const updatePayload = buildSparsePayload(invoice_id, existing, basePatch);

    let linesUpdated = false;
    if (line_items !== undefined) {
      const merged = mergeStructuredSalesLines("Invoice", invoice_id, existing, line_items);
      if (merged.error) {
        return { result: null, isError: true, error: merged.error };
      }
      updatePayload.Line = merged.lines;
      linesUpdated = true;
    } else if (Array.isArray(basePatch.Line)) {
      updatePayload.Line = mergeRawSalesLines(existing, basePatch.Line);
      linesUpdated = true;
    }

    if (global_tax_calculation !== undefined) {
      updatePayload.GlobalTaxCalculation = global_tax_calculation;
    }

    let updated: any;
    try {
      updated = await new Promise((resolve, reject) => {
        (quickbooks as any).updateInvoice(updatePayload, (err: any, res: any) =>
          err ? reject(err) : resolve(res)
        );
      });
    } catch (err) {
      return {
        result: null,
        isError: true,
        error: await formatSalesCreateError(quickbooks, err, line_items ?? []),
      };
    }

    if (linesUpdated) {
      return verifySalesLineUpdate({
        quickbooks,
        entityLabel: "Invoice",
        entityId: invoice_id,
        current: existing,
        updated,
        sentLines: updatePayload.Line,
        requestedLineItems: line_items,
      });
    }

    return { result: updated, isError: false, error: null };
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
