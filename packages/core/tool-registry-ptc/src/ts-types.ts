/**
 * PTC mode codegen: the pure projection from registered tool schemas to the TypeScript SDK
 * text the model programs against (the `tools:sdk` prompt section). Sibling of
 * `json-schema.ts` — `projectToolSchema()` (native function calling) and this module (the generated
 * `tools.<name>` SDK API) are two projections of the same definitions.
 * @module @deepseek-ai/dsh-tool-registry-ptc/src/ts-types
 */

import { isDeepStrictEqual } from 'node:util'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import type { PtcProgramFormat } from '@deepseek-ai/dsh-ptc-runtime'
import { assertSupportedJsonSchema, JsonSchemaError, projectToolSchema } from '@deepseek-ai/dsh-tools'
import type { JsonSchemaNode, JsonSchemaScalar, ProgramResultAdaptation, ToolDefinition } from '@deepseek-ai/dsh-tools'
import { ESCALATION_SCHEMA_FIELDS } from '@deepseek-ai/dsh-sandbox'
/** Internal PTC mode projection: the model-facing schema plus the canonical output schema. */
export interface ToolSdkSchema extends Readonly<ToolSchema> {
  /** Validated canonical value returned by the tool binding. */
  readonly output: JsonSchemaNode
  /**
   * Program result adaptation the definition declares; omitted means the
   * declaration is the canonical value. See `ToolDefinition.programResult`.
   */
  readonly programResult?: ProgramResultAdaptation
}

/** Property names that are valid bare TS identifiers; anything else is quoted. */
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** Render an object key: bare when it is a valid identifier, quoted otherwise (every name stays reachable, no aliasing). */
function renderKey(name: string): string {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name)
}

/** One `indent`-deep line prefix (two spaces per level). */
function pad(indent: number): string {
  return '  '.repeat(indent)
}

/** Collapse whitespace runs into single spaces and trim outer whitespace. */
function collapseProse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** A one-line JSDoc block for a schema `description`, or no lines when there is none. */
function docLines(description: unknown, indent: number): string[] {
  if (typeof description !== 'string' || description.length === 0) return []
  // Collapse prose to stable one-line docs and escape comment closers so a
  // schema description cannot terminate generated JSDoc.
  const collapsed = collapseProse(description)
  return [`${pad(indent)}/** ${collapsed.replaceAll('*/', String.raw`*\/`)} */`]
}

/** Render one scalar already validated by the unified schema boundary. */
function renderScalar(value: JsonSchemaScalar): string {
  return JSON.stringify(value)
}

/** Render a validated scalar `const`/`enum`, falling back to the broad type. */
function renderConstrainedScalar(node: Record<string, unknown>, type: string): string {
  const broad = type === 'integer' ? 'number' : type
  if (Object.hasOwn(node, 'const')) return renderScalar(node.const as JsonSchemaScalar)
  if (Object.hasOwn(node, 'enum')) {
    return (node.enum as JsonSchemaScalar[]).map(renderScalar).join(' | ')
  }
  return broad
}

/** A composable type document that can be flattened without recursive string concatenation. */
interface TypeDocument {
  readonly parts: readonly (string | TypeDocument)[]
  readonly containsUnionOrIntersection: boolean
}

/** Build one document from captured parts while retaining the legacy array-parenthesization test. */
function typeDocumentFrom(parts: readonly (string | TypeDocument)[]): TypeDocument {
  return {
    parts,
    containsUnionOrIntersection: parts.some(part => typeof part === 'string'
      ? part.includes('|') || part.includes('&')
      : part.containsUnionOrIntersection),
  }
}

/** Build a small document without an intermediate array at each call site. */
function typeDocument(...parts: (string | TypeDocument)[]): TypeDocument {
  return typeDocumentFrom(parts)
}

/** Flatten a nested document with an explicit work stack. */
function flattenTypeDocument(document: TypeDocument): string {
  const chunks: string[] = []
  const tasks: (string | TypeDocument)[] = [document]
  for (let task = tasks.pop(); task !== undefined; task = tasks.pop()) {
    if (typeof task === 'string') {
      chunks.push(task)
      continue
    }
    for (let index = task.parts.length - 1; index >= 0; index--) {
      const part = task.parts[index]
      /* v8 ignore next -- the loop is bounded by the captured part count. */
      if (part !== undefined) tasks.push(part)
    }
  }
  return chunks.join('')
}

/** One explicit call frame for stack-safe schema-to-TypeScript rendering. */
interface SchemaRenderFrame {
  readonly node: JsonSchemaNode
  readonly indent: number
  phase: 'start' | 'children'
  kind?: 'oneOf' | 'array' | 'object'
  children: { node: JsonSchemaNode; indent: number }[]
  childIndex: number
  childDocuments: TypeDocument[]
  entries: [string, JsonSchemaNode][]
}

/** Initialize one schema-render frame with empty aggregation state. */
function schemaRenderFrame(node: JsonSchemaNode, indent: number): SchemaRenderFrame {
  return { node, indent, phase: 'start', children: [], childIndex: 0, childDocuments: [], entries: [] }
}

/** Render an already asserted schema to a composable document. */
function renderSupportedSchema(schema: JsonSchemaNode, indent: number): TypeDocument {
  const frames: SchemaRenderFrame[] = [schemaRenderFrame(schema, indent)]
  let rootDocument: TypeDocument | undefined
  const finish = (document: TypeDocument): void => {
    frames.pop()
    const parent = frames.at(-1)
    if (parent === undefined) rootDocument = document
    else parent.childDocuments.push(document)
  }

  while (frames.length > 0) {
    const frame = frames.at(-1)
    /* v8 ignore next -- the loop condition guarantees a current frame. */
    if (frame === undefined) break
    if (frame.phase === 'children') {
      if (frame.childIndex < frame.children.length) {
        const child = frame.children[frame.childIndex]
        /* v8 ignore next -- childIndex is bounded by children.length. */
        if (child === undefined) throw new Error('missing schema render child')
        frame.childIndex++
        frames.push(schemaRenderFrame(child.node, child.indent))
        continue
      }
      if (frame.kind === 'oneOf') {
        const parts: (string | TypeDocument)[] = []
        for (let index = 0; index < frame.childDocuments.length; index++) {
          if (index > 0) parts.push(' | ')
          const child = frame.childDocuments[index]
          /* v8 ignore next -- child documents correspond one-to-one with children. */
          if (child !== undefined) parts.push(child)
        }
        finish(typeDocumentFrom(parts))
        continue
      }
      if (frame.kind === 'array') {
        const child = frame.childDocuments[0]
        /* v8 ignore next -- array frames always schedule exactly one child. */
        if (child === undefined) throw new Error('missing array item type')
        finish(child.containsUnionOrIntersection
          ? typeDocument('(', child, ')[]')
          : typeDocument(child, '[]'))
        continue
      }

      const required = new Set(frame.node.required)
      const parts: (string | TypeDocument)[] = ['{']
      for (let index = 0; index < frame.entries.length; index++) {
        const entry = frame.entries[index]
        const child = frame.childDocuments[index]
        /* v8 ignore next -- object entries and child documents have the same length. */
        if (entry === undefined || child === undefined) throw new Error('missing object property type')
        const [name, prop] = entry
        for (const line of docLines(prop.description, frame.indent + 1)) parts.push('\n', line)
        parts.push('\n', `${pad(frame.indent + 1)}${renderKey(name)}${required.has(name) ? '' : '?'}: `, child, ';')
      }
      parts.push('\n', `${pad(frame.indent)}}`)
      finish(typeDocumentFrom(parts))
      continue
    }

    const node = frame.node
    if (node.oneOf !== undefined) {
      frame.kind = 'oneOf'
      frame.children = Array.from(node.oneOf, child => ({ node: child, indent: frame.indent }))
      frame.childIndex = 0
      frame.childDocuments = []
      frame.phase = 'children'
      continue
    }
    if (node.type === undefined) {
      finish(typeDocument('JsonValue'))
      continue
    }
    switch (node.type) {
      case 'string':
      case 'number':
      case 'integer':
      case 'boolean':
      case 'null':
        finish(typeDocument(renderConstrainedScalar(node as Record<string, unknown>, node.type)))
        break
      case 'array':
        if (node.items === undefined) {
          finish(typeDocument('JsonValue[]'))
        } else {
          frame.kind = 'array'
          frame.children = [{ node: node.items, indent: frame.indent }]
          frame.childIndex = 0
          frame.childDocuments = []
          frame.phase = 'children'
        }
        break
      case 'object': {
        const open = node.additionalProperties !== false
        const entries = Object.entries(node.properties ?? {})
        if (entries.length === 0) {
          finish(typeDocument(open ? 'Record<string, JsonValue>' : 'Record<string, never>'))
        } else {
          frame.kind = 'object'
          frame.entries = entries
          frame.children = entries.map(([, child]) => ({ node: child, indent: frame.indent + 1 }))
          frame.childIndex = 0
          frame.childDocuments = []
          frame.phase = 'children'
        }
        break
      }
      /* v8 ignore next -- assertSupportedJsonSchema narrowed this closed type union. */
      default:
        throw /* plain-error: legacy */ new Error('JSON-Schema node type is outside the asserted union')
    }
  }

  /* v8 ignore next -- every root frame produces one document. */
  if (rootDocument === undefined) throw /* plain-error: legacy */ new Error('schema renderer produced no root type document')
  return rootDocument
}

/**
 * Check whether a value is a non-array object record.
 * @param value - candidate JSON Schema node.
 * @returns whether the value can carry schema keywords.
 */
function isSchemaRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const JSON_SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null', 'object', 'array'])

function isScalarValue(value: unknown): value is JsonSchemaScalar {
  return value === null
    || typeof value === 'string'
    || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value)
}

function scalarMatchesType(type: string, value: JsonSchemaScalar): boolean {
  switch (type) {
    case 'string': return typeof value === 'string'
    case 'number': return typeof value === 'number'
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    default: return false
  }
}

function isSchemaTypeList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0
    && value.every(type => typeof type === 'string' && JSON_SCHEMA_TYPES.has(type))
}

function renderGeneralJsonSchema(schema: unknown, indent: number): string {
  if (!isSchemaRecord(schema)) throw /* plain-error: legacy */ new Error('JSON-Schema node must be an object')
  let definitions: Record<string, unknown> | undefined
  if (isSchemaRecord(schema.$defs)) definitions = schema.$defs
  else if (isSchemaRecord(schema.definitions)) definitions = schema.definitions
  const render = (node: unknown, level: number, depth: number, references: ReadonlySet<string>): string => {
    if (!isSchemaRecord(node)) throw /* plain-error: legacy */ new Error('JSON-Schema node must be an object')
    if (depth > 256) throw /* plain-error: legacy */ new Error('JSON-Schema nesting exceeds the renderer limit')
    if (node.$ref !== undefined) {
      if (typeof node.$ref !== 'string') throw /* plain-error: legacy */ new Error('JSON-Schema $ref must be a string')
      const reference = /^#\/(?:\$defs|definitions)\/(.+)$/u.exec(node.$ref)
      const name = reference?.[1] === undefined ? undefined : decodeURIComponent(reference[1])
      if (name === undefined) throw /* plain-error: legacy */ new Error(`JSON-Schema $ref cannot resolve ${JSON.stringify(node.$ref)}`)
      const target = definitions?.[name]
      if (!isSchemaRecord(target)) throw /* plain-error: legacy */ new Error(`JSON-Schema $ref cannot resolve ${JSON.stringify(node.$ref)}`)
      if (references.has(name)) return 'JsonValue'
      return render(target, level, depth + 1, new Set([...references, name]))
    }
    const variants = node.oneOf ?? node.anyOf
    if (variants !== undefined) {
      if (!Array.isArray(variants) || variants.length < 2) throw /* plain-error: legacy */ new Error('JSON-Schema union needs at least two branches')
      return variants.map(branch => render(branch, level, depth + 1, references)).join(' | ')
    }
    let declaredTypes: string[] | undefined
    if (node.type !== undefined) {
      if (typeof node.type === 'string' && JSON_SCHEMA_TYPES.has(node.type)) {
        declaredTypes = [node.type]
      } else if (isSchemaTypeList(node.type)) {
        declaredTypes = node.type
      } else {
        throw /* plain-error: legacy */ new Error('JSON-Schema type must be a supported type name or a non-empty type list')
      }
    }
    if (node.const !== undefined) {
      if (!isScalarValue(node.const)) throw /* plain-error: legacy */ new Error('JSON-Schema const must be a JSON scalar')
      if (declaredTypes !== undefined && !declaredTypes.some(type => scalarMatchesType(type, node.const as JsonSchemaScalar))) {
        throw /* plain-error: legacy */ new Error('JSON-Schema const does not match the declared type')
      }
      return JSON.stringify(node.const)
    }
    if (node.enum !== undefined) {
      if (!Array.isArray(node.enum) || node.enum.length === 0 || !node.enum.every(isScalarValue)) {
        throw /* plain-error: legacy */ new Error('JSON-Schema enum must be a non-empty array of JSON scalars')
      }
      if (declaredTypes !== undefined && !node.enum.every(value =>
        declaredTypes.some(type => scalarMatchesType(type, value)))) {
        throw /* plain-error: legacy */ new Error('JSON-Schema enum member does not match the declared type')
      }
      return node.enum.map(value => JSON.stringify(value)).join(' | ')
    }
    const hasObjectKeys = 'properties' in node || 'required' in node || 'additionalProperties' in node || 'propertyNames' in node
    if (declaredTypes !== undefined && hasObjectKeys && !declaredTypes.includes('object')) {
      throw /* plain-error: legacy */ new Error('JSON-Schema object keywords require type "object"')
    }
    if ('items' in node && declaredTypes !== undefined && !declaredTypes.includes('array')) {
      throw /* plain-error: legacy */ new Error('JSON-Schema items requires type "array"')
    }
    if (declaredTypes === undefined) {
      if (hasObjectKeys) return renderObject(node, level, depth, references, render)
      if ('items' in node) return renderArray(node, level, depth, references, render)
      return 'JsonValue'
    }
    return [...new Set(declaredTypes)].map((type) => {
      switch (type) {
        case 'string':
        case 'number':
        case 'integer':
        case 'boolean':
        case 'null':
          return type === 'integer' ? 'number' : type
        case 'array':
          return renderArray(node, level, depth, references, render)
        case 'object':
          return renderObject(node, level, depth, references, render)
        /* v8 ignore next 2 -- declaredTypes was validated against JSON_SCHEMA_TYPES above. */
        default:
          throw /* plain-error: legacy */ new Error(`JSON-Schema type ${JSON.stringify(type)} is not renderable`)
      }
    }).join(' | ')
  }
  return render(schema, indent, 0, new Set())
}

function renderArray(
  node: Record<string, unknown>,
  level: number,
  depth: number,
  references: ReadonlySet<string>,
  render: (node: unknown, level: number, depth: number, references: ReadonlySet<string>) => string,
): string {
  if (node.items === undefined) return 'JsonValue[]'
  if (!isSchemaRecord(node.items)) throw /* plain-error: legacy */ new Error('JSON-Schema items must be a schema object')
  const item = render(node.items, level, depth + 1, references)
  return item.includes('|') || item.includes('&') ? `(${item})[]` : `${item}[]`
}

function renderObject(
  node: Record<string, unknown>,
  level: number,
  depth: number,
  references: ReadonlySet<string>,
  render: (node: unknown, level: number, depth: number, references: ReadonlySet<string>) => string,
): string {
  if (node.properties !== undefined && !isSchemaRecord(node.properties)) {
    throw /* plain-error: legacy */ new Error('JSON-Schema properties must be an object')
  }
  if (node.required !== undefined
    && (!Array.isArray(node.required) || !node.required.every(key => typeof key === 'string'))) {
    throw /* plain-error: legacy */ new Error('JSON-Schema required must be an array of strings')
  }
  if (node.propertyNames !== undefined && !isSchemaRecord(node.propertyNames)) {
    throw /* plain-error: legacy */ new Error('JSON-Schema propertyNames must be a schema object')
  }
  const additional = node.additionalProperties
  let additionalType: string | undefined
  if (additional === true || additional === undefined) {
    additionalType = 'JsonValue'
  } else if (additional !== false) {
    if (!isSchemaRecord(additional)) throw /* plain-error: legacy */ new Error('JSON-Schema additionalProperties must be a boolean or schema')
    additionalType = render(additional, level, depth + 1, references)
  }
  const properties = node.properties ?? {}
  const required = new Set(node.required ?? [])
  const entries = Object.entries(properties)
  if (entries.length === 0) {
    return additionalType === undefined ? 'Record<string, never>' : `Record<string, ${additionalType}>`
  }
  const lines = entries.map(([key, value]) => {
    if (!isSchemaRecord(value)) throw /* plain-error: legacy */ new Error('JSON-Schema property must be a schema object')
    const property = render(value, level + 1, depth + 1, references)
    return [
      ...docLines(value.description, level + 1),
      `${pad(level + 1)}${renderKey(key)}${required.has(key) ? '' : '?'}: ${property};`,
    ].join('\n')
  })
  const shape = `{\n${lines.join('\n')}\n${pad(level)}}`
  return additionalType === undefined ? shape : `${shape} & Record<string, ${additionalType}>`
}

/**
 * Map one enforced JSON-Schema node to a TypeScript type literal. The enforced
 * subset renders exactly as before. External schemas (MCP and CUA tool input)
 * may use additional standard JSON Schema keywords; those render their type
 * structure while validation-only keywords and `propertyNames` are advisory
 * here. Malformed schemas and renderer defects throw instead of widening.
 * @param schema - the JSON-Schema node; an unsupported or malformed shape throws.
 * @param indent - the indentation level for nested object members.
 * @returns the TS type text (multi-line for objects with properties).
 * @throws Error when the schema is not supported or the renderer cannot produce a type document.
 */
export function jsonSchemaToTs(schema: unknown, indent = 0): string {
  try {
    assertSupportedJsonSchema(schema)
  } catch (error: unknown) {
    if (!(error instanceof JsonSchemaError)) throw error
    return renderGeneralJsonSchema(schema, indent)
  }
  return flattenTypeDocument(renderSupportedSchema(schema, indent))
}

/** Render the argument and call instructions for the selected execution syntax. */
function renderSdkInstructions(programFormat: PtcProgramFormat): string {
  const programDescription = programFormat === 'function-body'
    ? 'the body of an async TypeScript function (erasable syntax only — no `enum` or namespaces; type annotations are advisory, the code runs type-stripped)'
    : 'the program to execute'
  return `## Writing code for run_code

\`run_code\` takes two required arguments: \`code\`, ${programDescription}, and \`description\`, a short summary of what the program does. The declarations below are SDK bindings for this program. A declaration does not make its name a directly callable tool; only names supplied as separate tool schemas may be called directly.`
}

/** Render tool execution and output instructions for the selected execution syntax. */
function renderSdkProgramInstructions(): string {
  return `Inside the program:

- Call tools as \`await tools.name(args)\` — quoted access for exotic names: \`tools["my-tool"](args)\`. Every call resolves to its declared value, which may be an Image. Tool arguments must be lossless JSON.
- A FAILED tool call rejects with \`ToolCallError\`, whose \`toolName\` identifies the failed tool and whose \`message\` is human-readable — \`try/catch\` it to handle and continue.
- Independent read-only calls MAY overlap under \`Promise.all\` (safe calls run concurrently; mutating calls run alone, in submission order). Sequence dependent work with \`await\`.
- Show selected values and images with \`inspect(...values)\`; every other intermediate result stays out of the conversation, so extract just what you need.
- Inspecting a tool result directly shows the text that tool call returns; for example, \`inspect(await tools.read({ file_path: 'README.md' }))\` prints its line-numbered content.

Program-only SDK bindings:`
}

/** Whether one string schema accepts the literal used by the bash example. */
function acceptsExampleString(schema: JsonSchemaNode | undefined, value: string): boolean {
  return schema?.type === 'string'
    && (schema.const === undefined || schema.const === value)
    && (schema.enum === undefined || schema.enum.includes(value))
}

/** Render the bash example only when its literal arguments satisfy the current parameter schema. */
function renderBashExample(schemas: ToolSdkSchema[]): string {
  const bash = schemas.find(schema => schema.name === 'bash')
  if (bash === undefined) return ''
  const parameters = bash.parameters as JsonSchemaNode
  if (parameters.type !== 'object') return ''
  const required = parameters.required ?? []
  if (required.some(name => name !== 'command' && name !== 'description')) return ''
  if (!acceptsExampleString(parameters.properties?.command, 'pwd')) return ''
  const needsDescription = required.includes('description')
  if (needsDescription && !acceptsExampleString(parameters.properties?.description, 'Show current directory')) return ''
  const description = needsDescription ? "description: 'Show current directory', " : ''
  const program = `inspect(await tools.bash({ ${description}command: 'pwd' }))`
  return ` When no separate \`bash\` schema is supplied, invoke a declared \`bash\` binding inside \`run_code\`:\n\n\`run_code({ code: "${program}", description: "Show current directory" })\``
}

/**
 * Strip per-call sandbox escalation parameters from an inner PTC tool's object schema
 * when both `sandbox_permissions` and `justification` match the canonical
 * `@deepseek-ai/dsh-sandbox` escalation fields, leaving unrelated tool parameters untouched.
 * @param parameters - Projected tool parameter schema.
 * @returns Schema copy without the canonical `sandbox_permissions` and `justification` properties.
 */
export function omitSandboxParameters(parameters: Record<string, unknown>): Record<string, unknown> {
  const raw: unknown = parameters
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return parameters
  const properties = parameters.properties
  if (parameters.type !== 'object' || typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    return parameters
  }
  const propRecord = properties as Record<string, unknown>
  const matches = Object.values(ESCALATION_SCHEMA_FIELDS).some(expected =>
    isDeepStrictEqual(propRecord.sandbox_permissions, expected.sandbox_permissions)
    && isDeepStrictEqual(propRecord.justification, expected.justification),
  )
  if (!matches) return parameters
  const nextProperties = { ...propRecord }
  delete nextProperties.sandbox_permissions
  delete nextProperties.justification
  const nextRequired = Array.isArray(parameters.required)
    ? (parameters.required as string[]).filter(name => name !== 'sandbox_permissions' && name !== 'justification')
    : undefined
  const next: Record<string, unknown> = { ...parameters, properties: nextProperties }
  if (nextRequired !== undefined && nextRequired.length > 0) next.required = nextRequired
  else delete next.required
  return next
}

/**
 * Project one tool definition for PTC SDK rendering or runtime binding dispatch,
 * omitting canonical per-call escalation parameters when the PTC runtime confines execution.
 * @param definition - Registered tool definition.
 * @param detach - Whether to deep-clone projected parameter schemas for runtime dispatch.
 * @param confine - Whether the active PTC runtime supports sandbox confinement.
 * @returns Projected schema with canonical escalation fields removed when confined.
 */
export function projectBindingSchema(definition: ToolDefinition, detach: boolean, confine: boolean): ToolSchema {
  const schema = projectToolSchema(definition, detach)
  if (!confine) return schema
  return { ...schema, parameters: omitSandboxParameters(schema.parameters) }
}

/**
 * Render the full `tools:sdk` prompt section: the fixed usage instructions,
 * shared runtime declarations, and one per-tool section with its description
 * and `tools.<name>` signature.
 * Deterministic — tools are emitted in lexicographic name order, so an
 * unchanged tool set produces byte-identical text across assemblies. The sort
 * is not a total order on byte-equal names, so two schemas sharing a name
 * would render in argument order; the caller's visible-capability map is keyed
 * by name, so the input never carries a duplicate.
 * @param schemas - the tool schemas to declare (the caller excludes
 *   `run_code` itself).
 * @param programFormat - Runtime syntax selecting function-body, REPL, or Script instructions and examples.
 * @returns the complete section text.
 */
export function renderToolsSdk(schemas: readonly ToolSdkSchema[], programFormat: PtcProgramFormat = 'function-body'): string {
  const sorted = [...schemas].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  const preamble = [
    'type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }',
    'declare class Image { private constructor(); readonly attachmentId: string; readonly path: string; readonly width: number; readonly height: number; }',
    'declare function inspect(...values: unknown[]): void;',
    ['declare class ToolCallError extends Error {', '  readonly name: "ToolCallError";', '  readonly toolName: string;', '}'].join('\n'),
  ].join('\n\n')
  const toolSections = sorted.map((schema) => {
    const binding = IDENTIFIER.test(schema.name)
      ? `tools.${schema.name}`
      : `tools[${JSON.stringify(schema.name)}]`
    const params = jsonSchemaToTs(schema.parameters, 0)
    const value = jsonSchemaToTs(schema.output, 0)
    let output = value
    if (schema.programResult === 'image') output = 'Image'
    else if (schema.programResult === 'image-or-value') output = `Image | ${value}`
    const signature = `\`\`\`ts\n${binding}: (args: ${params}) => Promise<${output}>\n\`\`\``
    const heading = `Available \`run_code\` tool \`${collapseProse(schema.name).replaceAll('`', '\\`')}\`:`
    const description = collapseProse(schema.description).replace(/^(?:#|```)/, '\\$&')
    return description.length > 0
      ? `${heading}\n\n${description}\n${signature}`
      : `${heading}\n${signature}`
  })
  const instructions = renderSdkInstructions(programFormat)
  const programInstructions = renderSdkProgramInstructions()
  const blocks = [`\`\`\`ts\n${preamble}\n\`\`\``, ...toolSections]
  return `${instructions}${renderBashExample(sorted)}\n\n${programInstructions}\n\n${blocks.join('\n\n')}`
}
