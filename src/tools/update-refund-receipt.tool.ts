import { updateQuickbooksRefundReceipt } from "../handlers/update-quickbooks-refund-receipt.handler.js";
import {
  salesGlobalTaxCalculationSchema,
  salesUpdateLineItemSchema,
} from "../helpers/sales-line-update.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "update_refund_receipt";
const toolDescription =
  "Updates an existing refund receipt in QuickBooks Online. Changes only the fields you send; other fields are kept. " +
  "Providing `line_items` replaces the line list: include every line to keep (pass each existing line's `id` to preserve its omitted sub-fields such as ClassRef, TaxCodeRef, ItemRef, and UnitPrice; omit `id` to add a new line).";

const toolSchema = z.object({
  id: z.string().min(1).describe("Refund Receipt ID"),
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
  const response = await updateQuickbooksRefundReceipt(params);
  if (response.isError) {
    return { content: [{ type: "text" as const, text: `Error updating refund receipt: ${response.error}` }] };
  }
  return {
    content: [
      { type: "text" as const, text: `Refund receipt updated successfully:` },
      { type: "text" as const, text: JSON.stringify(response.result, null, 2) },
    ],
  };
};

export const UpdateRefundReceiptTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
