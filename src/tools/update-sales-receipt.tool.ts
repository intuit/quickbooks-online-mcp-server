import { updateQuickbooksSalesReceipt } from "../handlers/update-quickbooks-sales-receipt.handler.js";
import {
  salesGlobalTaxCalculationSchema,
  salesUpdateLineItemSchema,
} from "../helpers/sales-line-update.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "update_sales_receipt";
const toolDescription =
  "Updates an existing sales receipt in QuickBooks Online. Changes only the fields you send; other fields are kept. " +
  "Providing `line_items` replaces the line list: include every line to keep (pass each existing line's `id` to preserve its omitted sub-fields such as ClassRef, TaxCodeRef, ItemRef, and UnitPrice; omit `id` to add a new line).";

const toolSchema = z.object({
  id: z.string().min(1).describe("Sales Receipt ID"),
  sync_token: z
    .string()
    .min(1)
    .optional()
    .describe("Sync token for optimistic locking (fetched automatically if omitted)"),
  customer_ref: z.string().optional().describe("Customer ID"),
  private_note: z.string().optional().describe("Private note"),
  doc_number: z.string().optional().describe("Document number"),
  line_items: z
    .array(salesUpdateLineItemSchema)
    .min(1)
    .optional()
    .describe(
      "Full replacement list of line items. Include each existing line's `id` to keep or modify it while preserving omitted sub-fields; omit `id` to add a new line."
    ),
  global_tax_calculation: salesGlobalTaxCalculationSchema.optional(),
});

const toolHandler = async ({ params }: any) => {
  const response = await updateQuickbooksSalesReceipt(params);
  if (response.isError) {
    return { content: [{ type: "text" as const, text: `Error updating sales receipt: ${response.error}` }] };
  }
  return {
    content: [
      { type: "text" as const, text: `Sales receipt updated successfully:` },
      { type: "text" as const, text: JSON.stringify(response.result, null, 2) },
    ],
  };
};

export const UpdateSalesReceiptTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
