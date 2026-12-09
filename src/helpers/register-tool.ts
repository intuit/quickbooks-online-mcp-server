import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";
import {
  collectAndStrip,
  deepPermissiveSchema,
  nestedUnsupportedWarning,
  unsupportedParamsWarning,
} from "./unsupported-params.js";
import { injectQboLinkIntoContent } from "./qbo-entity-link.js";

export { unsupportedParamsWarning };

/**
 * Defines CRUD categories for tools
 */
export const CRUD_CATEGORY = {
  WRITE:  "WRITE",
  UPDATE: "UPDATE",
  DELETE: "DELETE",
  READ:   "READ",
} as const;

export type CrudCategory = typeof CRUD_CATEGORY[keyof typeof CRUD_CATEGORY];

/** 
 * Maps each CRUD category to its corresponding environment variable for disabling tools.
 */
export const DISABLE_ENV = {
  [CRUD_CATEGORY.WRITE]:  "QUICKBOOKS_DISABLE_WRITE",
  [CRUD_CATEGORY.UPDATE]: "QUICKBOOKS_DISABLE_UPDATE",
  [CRUD_CATEGORY.DELETE]: "QUICKBOOKS_DISABLE_DELETE",
} as const;

/** 
 * Maps every non-READ verb prefix to its category. Handles both underscore
 * and legacy hyphen separator variants (e.g. create-bill, update-vendor).
 * Insertion order is preserved in V8; all prefixes are distinct so order
 * does not affect correctness.
 */
export const PREFIX_CATEGORY_MAP: Record<string, CrudCategory> = {
  "create_": CRUD_CATEGORY.WRITE,
  "create-": CRUD_CATEGORY.WRITE,
  // send_* emails a document to a customer: an outward, irreversible action,
  // so it is gated with the other write tools by QUICKBOOKS_DISABLE_WRITE.
  "send_":   CRUD_CATEGORY.WRITE,
  "send-":   CRUD_CATEGORY.WRITE,
  "update_": CRUD_CATEGORY.UPDATE,
  "update-": CRUD_CATEGORY.UPDATE,
  "delete_": CRUD_CATEGORY.DELETE,
  "delete-": CRUD_CATEGORY.DELETE,
};

/** 
 * Determines the CRUD category of a tool based on its name prefix.
 * Defaults to READ if no prefix matches.
 */
export function getCrudCategory(toolName: string): CrudCategory {
  for (const [prefix, category] of Object.entries(PREFIX_CATEGORY_MAP)) {
    if (toolName.startsWith(prefix)) return category;
  }
  return CRUD_CATEGORY.READ;
}

/** 
 * Checks if a tool is disabled based on its CRUD category and corresponding environment variable.
 * READ tools are never disabled.
 */
export function isToolDisabled(toolName: string): boolean {
  const category = getCrudCategory(toolName);
  if (category === CRUD_CATEGORY.READ) return false;
  return process.env[DISABLE_ENV[category]] === "true";
}

/** 
 * Registers a tool with the MCP server if it is not disabled.
 * Tools are categorized by their name prefix (e.g. create_, send_, update_, delete_).
 * The corresponding environment variable (e.g. QUICKBOOKS_DISABLE_WRITE) determines if the tool is registered.
 */
/**
 * Unsupported-parameter reporting.
 *
 * Tool schemas are strict zod objects, so a parameter a tool does not declare is
 * SILENTLY DISCARDED during validation: the call succeeds, the value never
 * reaches QuickBooks, and the caller has no way to find out. In practice this
 * surfaced as an invoice sent to a customer with a blank Ship Date — the caller
 * passed `ship_date`, `create_invoice` did not declare it, and nothing said so.
 *
 * Hard-failing on unknown keys would turn a harmless stray parameter into a
 * failed transaction, so instead the schema is registered permissively (unknown
 * keys survive validation and can therefore be seen), the wrapper STRIPS them
 * before the handler runs, and the response names them.
 */

/** Top-level keys a tool's params schema declares, or null if not an object schema. */
export function knownParamKeys(schema: unknown): Set<string> | null {
  const shape = (schema as any)?._def?.shape;
  if (!shape) return null;
  try {
    return new Set(Object.keys(typeof shape === "function" ? shape() : shape));
  } catch {
    return null;
  }
}

/** Keep unknown keys through validation so they can be reported rather than vanish. */
export function permissiveParamsSchema<T>(schema: T): T {
  const anySchema = schema as any;
  return typeof anySchema?.passthrough === "function" ? anySchema.passthrough() : schema;
}

/**
 * Error flagging.
 *
 * Tool handlers report a failure as ordinary text content - "Error: ...",
 * "Error getting customer: ...", "Invalid criteria: ..." - and never set the MCP
 * `isError` flag. A client therefore cannot tell a failed call from a successful
 * one without parsing prose: a health check that reads `isError` reports a
 * rejected refresh token as healthy. RegisterTool sets the flag once, for every
 * tool, from the handler's own first text item.
 */
const ERROR_TEXT_PATTERN = /^(Error\b|Invalid criteria:)/;

/** True when the handler's first content item is one of the tools' error texts. */
export function isErrorContent(content: unknown): boolean {
  if (!Array.isArray(content) || content.length === 0) return false;
  const first = content[0] as { type?: unknown; text?: unknown } | null;
  return (
    !!first &&
    first.type === "text" &&
    typeof first.text === "string" &&
    ERROR_TEXT_PATTERN.test(first.text)
  );
}

export function RegisterTool<T extends z.ZodType<any, any>>(
  server: McpServer,
  toolDefinition: ToolDefinition<T>
) {
  if (isToolDisabled(toolDefinition.name)) return;

  const known = knownParamKeys(toolDefinition.schema);
  const paramsSchema = permissiveParamsSchema(deepPermissiveSchema(toolDefinition.schema));
  const baseHandler = toolDefinition.handler as unknown as (...a: any[]) => Promise<any>;
  const category = getCrudCategory(toolDefinition.name);
  const addsQboLink = category === CRUD_CATEGORY.WRITE || category === CRUD_CATEGORY.UPDATE;

  const handler = (async (...a: any[]) => {
    let callArgs = a;
    let warning: string | null = null;
    try {
      const params = (a[0] as any)?.params;
      const stripped = collectAndStrip(toolDefinition.schema, params);
      warning = nestedUnsupportedWarning(toolDefinition.name, known, stripped, params);
      if (warning && params && typeof params === "object" && !Array.isArray(params)) {
        // Strip unknown keys before the handler runs. The permissive schema
        // exists only so they can be SEEN; it must not change what reaches
        // QuickBooks. Several search tools destructure their params with a rest
        // element and pass the rest on as query criteria (search-bills,
        // search-customers, search-estimates, search-vendors), so an unknown key
        // left in place would become a real SQL filter - quietly changing which
        // records the search returns while this warning claimed it was ignored.
        callArgs = [{ ...(a[0] as any), params: stripped.cleaned }, ...a.slice(1)];
      }
    } catch {
      /* diagnostics must never break a working call */
    }

    const result = await baseHandler(...callArgs);

    try {
      // create_/update_ transaction tools get a qbo_link deep link in their JSON
      // response, prefixed with the company name: txnId resolves against the
      // company ACTIVE in the user's browser, so the user must be able to check
      // the header before acting. Best-effort; never fails the call.
      if (addsQboLink && result && Array.isArray(result.content)) {
        await injectQboLinkIntoContent(toolDefinition.name, result.content);
      }
    } catch {
      /* link injection is best-effort - never fail the tool call */
    }

    try {
      // Checked before the unsupported-parameter warning is prepended, so the
      // handler's own first item decides. An explicit isError is left alone.
      if (result && typeof result === "object" && result.isError === undefined && isErrorContent(result.content)) {
        result.isError = true;
      }
    } catch {
      /* diagnostics must never break a working call */
    }

    try {
      if (warning && result && Array.isArray(result.content)) {
        // Prepended so it cannot be missed, and added even on error responses.
        result.content.unshift({ type: "text" as const, text: warning });
      }
    } catch {
      /* diagnostics must never break a working call */
    }
    return result;
  }) as typeof toolDefinition.handler;

  server.tool(toolDefinition.name, toolDefinition.description, { params: paramsSchema }, handler);

  // Legacy hyphenated names (create-bill, update-vendor, ...) also get an
  // underscore alias (create_bill, ...) for consistency with the rest of the
  // surface. The hyphen name stays registered for backward compatibility.
  if (toolDefinition.name.includes("-")) {
    const alias = toolDefinition.name.replace(/-/g, "_");
    server.tool(
      alias,
      `${toolDefinition.description} (Alias of ${toolDefinition.name}.)`,
      { params: paramsSchema },
      handler
    );
  }
}
