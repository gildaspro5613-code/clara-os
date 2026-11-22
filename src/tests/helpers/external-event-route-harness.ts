import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { authenticateExternalProduct, ExternalProductConfigurationError } from "@/lib/external-capabilities/config";
import { DocumentRetryAuthorizationError, documentOperations, operationScopeKey, operationFingerprint } from "@/lib/external-capabilities/document-operations";

export function routeHarness(failDispatch = false, store = documentOperations, failSession = false,
  generate?: () => Promise<{ success: boolean; content: string; responseStatus?: "completed" | "incomplete" | "failed" | "other"; incompleteReason?: "max_output_tokens" | "content_filter" | "other"; failureCategory?: "provider_timeout" | "provider_auth" | "provider_rate_limit"; providerHttpStatus?: number; outputTokens?: number }>, compose?: (...args:Parameters<typeof import("@/lib/brain/response-composer").composeClaraResponseWithProposal>) => Promise<string | import("@/lib/brain/response-composer").ComposedClaraResponse>,
  sourceFactory?: (event:Record<string,unknown>)=>Promise<unknown[]>,
  loadCanonicalSession?: (key:string)=>Promise<Record<string,unknown>>) {
  const metrics = { documentAnalyses: 0 };
  const products = new Map([
    ["clara-live", { productId: "clara-live", workspaceId: "os-workspace", token: "test-credential", capabilities: [] }],
    ["other-product", { productId: "other-product", workspaceId: "other-os-workspace", token: "other-test-credential", capabilities: ["existing-grant"] }],
  ]);
  const received: Record<string, unknown>[] = [];
  const workspaces: string[] = [];
  const logs: Record<string, unknown>[] = [];
  const require = createRequire(import.meta.url);
  const modules: Record<string, unknown> = {
    "@/lib/external-capabilities/document-operations": { DocumentRetryAuthorizationError, documentOperations: store, operationScopeKey, operationFingerprint },
    "next/server": { NextResponse: Response },
    "@/lib/external-capabilities/config": { ExternalProductConfigurationError,
      authenticateExternalProduct: (id: string | null, auth: string | null) => authenticateExternalProduct(id, auth, products) },
    "@/lib/core/clara": { Clara: class { constructor(public key: string, workspace: string) { workspaces.push(workspace); } } },
    "@/lib/core/event-bus": { dispatchEvent: async (_clara: unknown, event: Record<string, unknown>) => {
      if (failDispatch) throw new Error("confidential-downstream-error");
      received.push(event); return { conversation: [], ...(loadCanonicalSession?await loadCanonicalSession((_clara as {key:string}).key):{}), sources: sourceFactory ? await sourceFactory(event) : [], state: "WORKING" };
    } },
    "@/lib/brain/response-composer": { composeClaraResponseWithProposal: async (...args:Parameters<typeof import("@/lib/brain/response-composer").composeClaraResponseWithProposal>) => {
      const composed=compose ? await compose(...args) : "Contract accepted.";
      return typeof composed === "string" ? {content:composed,generation:{status:"completed",recoverable:false}} : composed;
    } },
    "@/lib/core/store/session-store": { saveSession: async () => { if (failSession) throw new Error("private-storage-error"); } },
    "@/lib/connectors/internal/openai/responses/openai-responses-engine": { OpenAIResponsesEngine: class { async generate() { metrics.documentAnalyses += 1; if (generate) return generate(); return { success: true, content: JSON.stringify({ entities: [], facts: [], ambiguities: [], conflicts: [] }) }; } } },
    "@/types": { EventType: { USER_MESSAGE: "USER_MESSAGE", DOCUMENT_RECEIVED: "DOCUMENT_RECEIVED" } },
  };
  // Execute the actual route, substituting only downstream cognition/storage.
  // No production credentials, database, network or second validator copy.
  const source = readFileSync(new URL("../../lib/external-capabilities/external-event-handler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(compiled, { exports, require: (name: string) => modules[name] ?? require(name),
    Response, Request, crypto: globalThis.crypto, performance, process: { env: {} },
    console: { ...console, info: (_label: string, data: string) => logs.push(JSON.parse(data)) } });
  const statusSource = readFileSync(new URL("../../app/api/external/document-operations/status/route.ts", import.meta.url), "utf8");
  const statusExports: Record<string, unknown> = {};
  vm.runInNewContext(ts.transpileModule(statusSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: statusExports, require: (name: string) => modules[name] ?? require(name) });
  const recoverySource = readFileSync(new URL("../../app/api/external/document-operations/recovery/route.ts", import.meta.url), "utf8");
  const recoveryExports: Record<string, unknown> = {};
  vm.runInNewContext(ts.transpileModule(recoverySource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: recoveryExports, require: (name: string) => modules[name] ?? require(name), performance,
      console: { info: (data: string) => logs.push(JSON.parse(data)) } });
  return { execute: exports.executeExternalEvent as typeof import("@/lib/external-capabilities/external-event-handler").executeExternalEvent, parse: exports.parseBody, products, post: exports.handleExternalEvent as (request: Request) => Promise<Response>,
    recoveryPost: recoveryExports.POST as (request: Request) => Promise<Response>,
    statusPost: statusExports.POST as (request: Request) => Promise<Response>, received, workspaces, logs, metrics };
}

