import { updateQuickbooksDeposit } from "../handlers/update-quickbooks-deposit.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "update_deposit";
const toolDescription =
  "Update a deposit in QuickBooks Online. The current deposit is fetched and only the given changes are applied; " +
  "lines not listed in line_items are kept unchanged.";

const lineItemSchema = z.object({
  id: z.string().min(1).optional().describe("Id of the existing line to change; omit to add a new line"),
  amount: z.number().positive().optional().describe("Line amount; required for a new line"),
  account_ref: z.string().optional().describe("Account ID for the line"),
  description: z.string().optional(),
  tax_code_ref: z.string().optional().describe("Tax code ID for the line"),
});

const toolSchema = z.object({
  id: z.string().min(1).describe("Deposit ID"),
  sync_token: z.string().min(1).describe("Sync token"),
  private_note: z.string().optional().describe("Private note"),
  line_items: z.array(lineItemSchema).optional().describe("Line changes, matched to existing lines by id"),
});

const toolHandler = async ({ params }: any) => {
  const response = await updateQuickbooksDeposit(params);
  if (response.isError) return { content: [{ type: "text" as const, text: `Error: ${response.error}` }] };
  return { content: [{ type: "text" as const, text: `Deposit updated:` }, { type: "text" as const, text: JSON.stringify(response.result, null, 2) }] };
};

export const UpdateDepositTool: ToolDefinition<typeof toolSchema> = { name: toolName, description: toolDescription, schema: toolSchema, handler: toolHandler };
