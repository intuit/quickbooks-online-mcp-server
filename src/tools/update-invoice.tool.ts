import { updateQuickbooksInvoice } from "../handlers/update-quickbooks-invoice.handler.js";
import {
  salesGlobalTaxCalculationSchema,
  salesUpdateLineItemSchema,
} from "../helpers/sales-line-update.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "update_invoice";
const toolDescription =
  "Updates an existing invoice in QuickBooks Online by ID. Changes only the fields you send in `patch` or `line_items`; other fields are kept. " +
  "A `Line` array replaces all lines. Include every line to keep: pass `line_items` (with each existing line's `id` to preserve omitted sub-fields like ClassRef and TaxCodeRef, or omit `id` to add a new line) or raw `patch.Line`. " +
  "Nested objects (e.g. BillAddr, ShipAddr, PrimaryEmailAddr) replace the whole object — send all of its sub-fields.";

const toolSchema = z.object({
  invoice_id: z.string().min(1),
  patch: z.record(z.any()).optional().describe("Sparse update fields per QuickBooks Online spec"),
  line_items: z
    .array(salesUpdateLineItemSchema)
    .min(1)
    .optional()
    .describe(
      "Full replacement list of line items. Include each existing line's `id` to keep or modify it while preserving omitted sub-fields; omit `id` to add a new line. Cannot be combined with patch.Line."
    ),
  global_tax_calculation: salesGlobalTaxCalculationSchema.optional(),
});

const toolHandler = async ({ params }: any) => {
  const response = await updateQuickbooksInvoice(params);
  if (response.isError) {
    return { content: [{ type: "text" as const, text: `Error updating invoice: ${response.error}` }] };
  }
  return {
    content: [
      { type: "text" as const, text: `Invoice updated successfully:` },
      { type: "text" as const, text: JSON.stringify(response.result, null, 2) },
    ],
  };
};

export const UpdateInvoiceTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
