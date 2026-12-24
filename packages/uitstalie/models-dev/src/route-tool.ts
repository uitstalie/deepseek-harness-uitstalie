/**
 * Agent-facing `models_route` tool over the host modelsDev route service. The
 * tool only shapes arguments and results: defaults, validation, materialization,
 * conditional writes, and rollback stay in the service shared with the page
 * and RPC callers.
 *
 * @module @deepseek-ai/dsh-models-dev/route-tool
 */

import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonValue } from './catalog.ts'
import type ModelsDevCatalog from './api.ts'

/** Model-facing tool name. */
export const MODELS_ROUTE_TOOL_NAME = 'models_route'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonObject(value: JsonValue): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether any raw draft carries a non-blank one-time secret; tool arguments are session-logged. */
function carriesApiKey(drafts: unknown): boolean {
  if (!isRecord(drafts)) return false
  return Object.values(drafts).some(draft =>
    isRecord(draft) && typeof draft['apiKey'] === 'string' && draft['apiKey'].trim() !== '')
}

function errorResult(error: unknown): string | undefined {
  const failure = remoteErrorOf(error)
  if (failure === undefined) return undefined
  return JSON.stringify({
    ok: false,
    error: { code: failure.code, message: failure.message, details: failure.details },
  })
}

function successResult(result: unknown): string {
  return JSON.stringify({ ok: true, result })
}

/**
 * Build the `models_route` tool definition for the live modelsDev service.
 * @param catalog - host catalog and route service instance.
 * @returns the tool definition to register on the host tool registry.
 */
export function modelsRouteTool(catalog: ModelsDevCatalog): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    name: MODELS_ROUTE_TOOL_NAME,
    description:
      'Manage llm-pi-ai model routes from the models.dev catalog. Actions: '
      + '`list_providers` lists catalog providers; `list_models` needs `providerId` and lists its catalog models; '
      + '`default_draft` needs `providerId` and returns the host-owned default route draft with routeId, displayName, api, '
      + 'baseURL, and apiKeyEnv defaults; `validate` and `preview` validate a `drafts` object and return the materialized '
      + 'routes without writing anything; `save` validates and creates the new routes. '
      + '`drafts` is a JSON object keyed by catalog provider id; each value is a draft returned by `default_draft` with '
      + 'edited fields. Missing draft fields inherit host catalog defaults; blank or invalid routeId/api/headers/body, '
      + 'unknown model ids, duplicate or existing route ids, and existing credentials fail before any write. '
      + '`save` writes settings with a freshly read namespace revision, creates only missing credentials with an '
      + 'atomic conditional write, never overwrites an existing route or credential, and rolls back settings and '
      + 'newly created credentials if a later credential step fails. '
      + 'Do not pass `apiKey` through this tool because tool arguments are logged; save the route with `apiKeyEnv` '
      + 'and manage the one-time credential through the credentials service or the Models page. Tool results never '
      + 'contain credential values.',
    parameters: {
      action: {
        type: 'string', required: true,
        enum: ['list_providers', 'list_models', 'default_draft', 'validate', 'preview', 'save'],
        description: 'Route operation to run.',
      },
      providerId: {
        type: 'string',
        description: 'Catalog provider id; required for list_models and default_draft.',
      },
      drafts: {
        type: 'json',
        description: 'For validate/preview/save: JSON object keyed by catalog provider id whose values are route drafts. Never include apiKey.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      try {
        switch (args.action) {
          case 'list_providers':
            return successResult(await catalog.listCatalogProviders())
          case 'list_models':
            if (args.providerId === undefined) throw new ToolArgsError(['providerId is required for list_models'])
            return successResult(await catalog.listCatalogModels(args.providerId))
          case 'default_draft':
            if (args.providerId === undefined) throw new ToolArgsError(['providerId is required for default_draft'])
            return successResult(await catalog.defaultRouteDraft(args.providerId))
          case 'validate':
          case 'preview':
            if (args.drafts === undefined) throw new ToolArgsError([`drafts is required for ${args.action}`])
            if (!isJsonObject(args.drafts)) {
              return JSON.stringify({
                ok: false,
                error: {
                  code: 'modelsDev/route-invalid',
                  message: 'route batch is invalid: drafts must be a JSON object keyed by catalog provider id',
                },
              })
            }
            if (carriesApiKey(args.drafts)) {
              return JSON.stringify({
                ok: false,
                error: {
                  code: 'modelsDev/api-key-not-accepted',
                  message: 'apiKey is not accepted through models_route because tool arguments are logged; save the route with apiKeyEnv and set the credential through the credentials service or Models page',
                },
              })
            }
            return successResult(await catalog.previewRouteBatch(args.drafts))
          case 'save':
            if (args.drafts === undefined) throw new ToolArgsError(['drafts is required for save'])
            if (!isJsonObject(args.drafts)) {
              return JSON.stringify({
                ok: false,
                error: {
                  code: 'modelsDev/route-invalid',
                  message: 'route batch is invalid: drafts must be a JSON object keyed by catalog provider id',
                },
              })
            }
            if (carriesApiKey(args.drafts)) {
              return JSON.stringify({
                ok: false,
                error: {
                  code: 'modelsDev/api-key-not-accepted',
                  message: 'apiKey is not accepted through models_route because tool arguments are logged; save the route with apiKeyEnv and set the credential through the credentials service or Models page',
                },
              })
            }
            return successResult(await catalog.commitRouteBatch(args.drafts))
        }
      } catch (error) {
        const result = errorResult(error)
        if (result !== undefined) return result
        throw error
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Models route: ${args.action}`,
      kind: args.action === 'save' ? 'other' : 'read',
      rawInput: args,
    }),
  })
}
