/** A declarative preset row in an ordinary Cordis composition. */
import { Context, Service } from '@deepseek-ai/cordis'
import { EntryGroup } from '@deepseek-ai/cordis-plugin-loader'
import z from '@deepseek-ai/schemastery'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { PRESET_AVAILABILITIES } from '@deepseek-ai/dsh-agent-preset-registry/display'

/** Definition submitted to the preset registry. */
export type Config = PresetDefinition

/** Registers child plugin configuration without owning Agents using older revisions. */
export default class AgentPreset {
  static inject = ['agentPresets']
  /** Preserve child expressions until their own plugins activate. */
  static readonly [EntryGroup.key] = true
  static Config: z<Config> = z.object({
    id: z.string().required(),
    name: z.string(),
    description: z.string(),
    // The locale dictionary keys this declaration's display copy resolves through.
    // An omitted object must not become `{}` and fail the required key pair.
    copy: z.object({
      name: z.string().required(),
      description: z.string().required(),
    }).default(undefined as never),
    // Tier role; the registry resolves an Agent's role from this declaration.
    role: z.union([z.const('super'), z.const('actor'), z.const('reviewer'), z.const('subagent-slim')]),
    order: z.number(),
    // A derived preset names its base instead of repeating the base's rows.
    extends: z.string(),
    // Inherited row ids deleted before override and add.
    remove: z.array(z.any()),
    // Rows appended after the base's rows; validated as an entry list by the registry.
    add: z.array(z.any()),
    // `{ id, config }` replacements for inherited rows, by row id.
    override: z.array(z.any()),
    availability: z.union(PRESET_AVAILABILITIES.map(value => z.const(value))),
    // Cordis owns individual plugin schemas; the registry validates entry structure.
    plugins: z.array(z.any()),
  }) as z<Config>

  constructor(private readonly ctx: Context, private readonly config: Config) {}

  async* [Service.init]() {
    yield await this.ctx.agentPresets.register(this.config)
  }
}
