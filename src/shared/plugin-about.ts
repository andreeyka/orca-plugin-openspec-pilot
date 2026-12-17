import manifest from '../../orca-plugin.json' with { type: 'json' }

/** What the running plugin knows about itself, from the manifest it was loaded with. */
export interface PluginAbout {
  id: string
  version: string
  repository: string | null
}

export const PLUGIN_ABOUT: PluginAbout = {
  id: manifest.id,
  version: manifest.version,
  repository: typeof manifest.repository === 'string' ? manifest.repository : null
}
