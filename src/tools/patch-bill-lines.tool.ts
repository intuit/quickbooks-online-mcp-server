import { patchQuickbooksBillLines } from "../handlers/update-quickbooks-bill.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "patch-bill-lines";
const toolDescription =
  "Add, change or delete individual lines on an existing QuickBooks Online bill, keeping " +
  "every line you do not mention. Pass bill.Id and Line: a line WITHOUT an Id is appended " +
  "as a new line; a line WITH an existing Id is merged into that line (fields you omit, " +
  "including ClassRef/TaxCodeRef, are kept); a line with an Id and Delete: true removes " +
  "that line. An Id that is not on the bill is an error. Header fields you pass (DueDate, " +
  "PrivateNote, ...) are merged too. A write that would lower the total of a bill with " +
  "linked bill payments is refused unless AllowTotalDecrease: true. Use update-bill instead " +
  "when you want to send the bill's complete new line list.";

const refSchema = z.object({
  value: z.string(),
  name: z.string().optional(),
});

const lineSchema = z
  .object({
    Id: z.string().optional(), // present → merge into that existing line; absent → append
    Delete: z.boolean().optional(), // with Id → remove that existing line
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
  const response = await patchQuickbooksBillLines(args.params.bill);

  if (response.isError) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Error patching bill lines: ${response.error}`,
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

export const PatchBillLinesTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
