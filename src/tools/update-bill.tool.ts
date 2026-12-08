import { updateQuickbooksBill } from "../handlers/update-quickbooks-bill.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "update-bill";
const toolDescription =
  "Update a bill in QuickBooks Online. Header fields you omit are kept (read-merge-write). " +
  "LINES ARE REPLACED: if you pass Line, that array becomes the bill's COMPLETE line list — " +
  "every existing line you leave out is DELETED. To keep a line, include it with its Id " +
  "(its ClassRef/TaxCodeRef and other omitted detail are kept by merge); a line without " +
  "an Id is created as a new line. Omit Line entirely to change only header fields. To add, " +
  "change or delete individual lines while keeping the rest, use patch-bill-lines instead. " +
  "A write that would lower the total of a bill with linked bill payments is refused unless " +
  "AllowTotalDecrease: true (QBO would otherwise shrink those payments' applied amounts). " +
  "SyncToken is optional — the latest is fetched automatically.";

const refSchema = z.object({
  value: z.string(),
  name: z.string().optional(),
});

const lineSchema = z
  .object({
    Id: z.string().optional(), // present → keep/merge that existing line; absent → new line
    Amount: z.number().optional(),
    DetailType: z.string().optional(),
    Description: z.string().optional(),
    AccountBasedExpenseLineDetail: z
      .object({
        AccountRef: refSchema.optional(),
        ClassRef: refSchema.optional(),
        TaxCodeRef: refSchema.optional(),
        BillableStatus: z.string().optional(),
        CustomerRef: refSchema.optional(),
      })
      .passthrough()
      .optional(),
    ItemBasedExpenseLineDetail: z
      .object({
        ItemRef: refSchema,
        ClassRef: refSchema.optional(),
        TaxCodeRef: refSchema.optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const toolSchema = z.object({
  bill: z
    .object({
      Id: z.string(),
      SyncToken: z.string().optional(),
      DocNumber: z.string().optional(),
      Line: z.array(lineSchema).optional(),
      VendorRef: refSchema.optional(),
      DueDate: z.string().optional(),
      TxnDate: z.string().optional(),
      PrivateNote: z.string().optional(),
      Balance: z.number().optional(),
      TotalAmt: z.number().optional(),
      AllowTotalDecrease: z.boolean().optional(),
    })
    .passthrough(),
});

const toolHandler = async (args: { [x: string]: any }) => {
  const response = await updateQuickbooksBill(args.params.bill);

  if (response.isError) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Error updating bill: ${response.error}`,
        },
      ],
    };
  }

  const bill = response.result;

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(bill),
      },
    ],
  };
};

export const UpdateBillTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
