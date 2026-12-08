import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

interface LayoutNode {
  key?: string
  items?: (string | LayoutNode)[]
}

const schemaPath = new URL('../config.schema.json', import.meta.url),
  schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
    schema: { properties: Record<string, unknown> }
    layout: (string | LayoutNode)[]
  }

function collectKeys(nodes: (string | LayoutNode)[], keys: string[] = []) {
  for (const node of nodes) {
    if (typeof node === 'string') {
      keys.push(node)
      continue
    }
    if (node.key) keys.push(node.key.replace(/\[\]$/, ''))
    if (node.items) collectKeys(node.items, keys)
  }
  return keys
}

describe('config.schema.json', () => {
  it('is valid JSON with a schema and layout', () => {
    expect(schema.schema.properties).toBeTypeOf('object')
    expect(Array.isArray(schema.layout)).toBe(true)
  })

  it('shows every schema property in the layout', () => {
    const layoutKeys = new Set(collectKeys(schema.layout)),
      missing = Object.keys(schema.schema.properties).filter(
        (key) => !layoutKeys.has(key),
      )
    expect(missing).toEqual([])
  })

  it('does not list unknown keys in the layout', () => {
    const properties = Object.keys(schema.schema.properties),
      unknown = collectKeys(schema.layout).filter(
        (key) => !properties.includes(key),
      )
    expect(unknown).toEqual([])
  })
})
