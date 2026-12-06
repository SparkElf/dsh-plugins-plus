// @vitest-environment jsdom
/**
 * Scene-first grouping for the graph rail tree.
 *
 * The pure helper owns the rule (scenes nest their has_member members, the rest
 * group by type directory); the mounted-tree cases prove the rail renders that
 * shape — scene container rows with nested member rows, type groups for the
 * unclaimed fragments, collapse on demand, and the flat list unchanged for a
 * graph without scene membership.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KnowledgeGraphLink, KnowledgeGraphNode, KnowledgeGraphTopic } from '../src/graphTypes.ts'
import { groupGraphTopics, hasSceneStructure, isSceneTopic } from '../src/client/graph/graphGrouping.ts'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => {
      const { children } = props as { children?: React.ReactNode }
      return <span data-stub={name}>{children}</span>
    }
    Component.displayName = name
    return Component
  }
  return {
    __esModule: true,
    IconChevronDownOutlineRegular: passthrough('IconChevronDownOutlineRegular'),
    IconChevronRightOutlineRegular: passthrough('IconChevronRightOutlineRegular'),
  }
})

vi.mock('dsh-better-sidebar/src/client/file-icons.tsx', () => ({
  builtinFileIcon: () => <span data-stub="file-icon" />,
  builtinFolderIcon: () => <span data-stub="folder-icon" />,
}))

const { KnowledgeGraphTree } = await import('../src/client/graph/KnowledgeGraphTree.tsx')

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
  for (const entry of mounted.splice(0)) entry.unmount()
})

function topic(id: string, folder: string, title: string, extra: Partial<KnowledgeGraphTopic> = {}): KnowledgeGraphTopic {
  return {
    id,
    title,
    status: 'draft',
    depth: 1,
    domain: folder,
    tags: [],
    summary: `${title}的一句话摘要。`,
    body: '',
    folder,
    path: `personal/个人记忆图谱/${folder}/${id}.md`,
    documents: [],
    ...extra,
  }
}

function scene(id: string, title: string): KnowledgeGraphTopic {
  return topic(id, 'scenes', title, { domain: 'topic', tags: ['scene'] })
}

function memberLinks(sceneId: string, memberIds: string[]): KnowledgeGraphLink[] {
  return memberIds.map(id => ({ a: sceneId, b: id, label: 'has_member', body: '' }))
}

function memoryGraph(): KnowledgeGraphNode {
  const topics = [
    scene('scene-a', '场景：大场景'),
    scene('scene-b', '场景：小场景'),
    topic('mem-1', 'fact', '片段1'),
    topic('mem-2', 'fact', '片段2'),
    topic('mem-3', 'fact', '片段3'),
    topic('mem-4', 'lesson', '无归属教训'),
    topic('mem-5', 'preference', '无归属偏好'),
  ]
  const links = [
    ...memberLinks('scene-a', ['mem-1', 'mem-2']),
    ...memberLinks('scene-b', ['mem-3']),
  ]
  return {
    id: 'personal/.graphs/personal-memory',
    name: '个人记忆图谱',
    scope: 'personal',
    path: 'personal/.graphs/personal-memory',
    group: '',
    topics,
    links,
    counts: { topics: topics.length, links: links.length, documents: 0 },
  }
}

function stateOf(graph: KnowledgeGraphNode) {
  return {
    kind: 'ready' as const,
    tree: {
      scopes: [
        { key: 'global' as const, groups: [] },
        { key: 'department' as const, groups: [] },
        { key: 'personal' as const, groups: [{ key: '', label: '', graphs: [graph] }] },
      ],
      visible: 1,
      denied: 0,
    },
  }
}

describe('groupGraphTopics', () => {
  it('nests has_member members under their scene, largest scene first', () => {
    const graph = memoryGraph()
    const groups = groupGraphTopics(graph.topics, graph.links)
    expect(groups.map(group => group.key)).toEqual([
      'scene:scene-a', 'scene:scene-b', 'type:preference', 'type:lesson',
    ])
    expect(groups[0]?.members.map(member => member.id)).toEqual(['mem-1', 'mem-2'])
    expect(groups[1]?.members.map(member => member.id)).toEqual(['mem-3'])
    expect(groups[2]?.label).toBe('偏好')
    expect(groups[3]?.label).toBe('教训')
  })

  it('claims a doubly-linked fragment once, under the larger scene', () => {
    const graph = memoryGraph()
    const links = [...graph.links, { a: 'scene-b', b: 'mem-1', label: 'has_member', body: '' }]
    const groups = groupGraphTopics(graph.topics, links)
    const occurrences = groups.flatMap(group => group.members.map(member => member.id))
    expect(occurrences.filter(id => id === 'mem-1')).toHaveLength(1)
    expect(groups[0]?.members.map(member => member.id)).toContain('mem-1')
  })

  it('keeps every unclaimed fragment in a type group (unknown folder keeps its name)', () => {
    const topics = [topic('x', '自定义目录', '自定义片段'), topic('y', '', '根片段')]
    const groups = groupGraphTopics(topics, [])
    expect(groups.map(group => group.label)).toEqual(['其他', '自定义目录'])
    expect(groups.flatMap(group => group.members.map(member => member.id))).toEqual(['y', 'x'])
  })

  it('detects scene topics by path or tag and the membership trigger by link label', () => {
    expect(isSceneTopic(topic('s', 'scenes', 'S'))).toBe(true)
    expect(isSceneTopic(topic('t', 'fact', 'T', { tags: ['scene'] }))).toBe(true)
    expect(isSceneTopic(topic('f', 'fact', 'F'))).toBe(false)
    expect(hasSceneStructure([{ a: 's', b: 'm', label: 'has_member', body: '' }])).toBe(true)
    expect(hasSceneStructure([{ a: 's', b: 'm', label: 'depends_on', body: '' }])).toBe(false)
  })

  it('folds the legacy pitfall directory into the lesson type group', () => {
    const topics = [topic('a', 'lesson', '新教训'), topic('b', 'pitfall', '旧踩坑')]
    const groups = groupGraphTopics(topics, [])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.label).toBe('教训')
    expect(groups[0]?.members.map(member => member.id)).toEqual(['a', 'b'])
  })
})

describe('KnowledgeGraphTree scene nesting', () => {
  async function mountTree(graph: KnowledgeGraphNode, activeTopicId?: string) {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const onSelectTopic = vi.fn()
    act(() => {
      root.render(
        <KnowledgeGraphTree
          state={stateOf(graph)}
          t={(key: string) => key}
          activeGraphId={graph.id}
          activeTopicId={activeTopicId}
          filter=""
          onSelectGraph={vi.fn()}
          onSelectTopic={onSelectTopic}
          onRetry={vi.fn()}
        />,
      )
    })
    mounted.push({
      unmount: () => {
        act(() => { root.unmount() })
        container.remove()
      },
    })
    // The personal scope and the graph row start collapsed; open them the way
    // a reader click does.
    const scopeRow = container.querySelector(
      '[data-testid="kg-scope"][data-scope="personal"] [data-testid="kg-scope-row"]',
    ) as HTMLElement
    await act(async () => { scopeRow.click() })
    const graphRow = container.querySelector('[data-testid="kg-graph"]') as HTMLElement
    await act(async () => { graphRow.click() })
    return { container, onSelectTopic }
  }

  it('renders scene containers with nested members and type groups for the rest', async () => {
    const { container } = await mountTree(memoryGraph())
    const scenes = [...container.querySelectorAll('[data-testid="kg-scene"]')]
    expect(scenes.map(row => row.getAttribute('data-scene-id'))).toEqual(['scene-a', 'scene-b'])
    expect(scenes[0]?.textContent).toContain('场景：大场景')
    expect(scenes[0]?.textContent).toContain('2')
    const typeGroups = [...container.querySelectorAll('[data-testid="kg-type-group"]')]
    expect(typeGroups.map(row => row.getAttribute('data-type-folder'))).toEqual(['preference', 'lesson'])
    // Members render once, nested under their scene (deeper indent than the scene row).
    const memberRows = [...container.querySelectorAll('[data-topic-id="mem-1"]')]
    expect(memberRows).toHaveLength(1)
    const scenePadding = parseInt(scenes[0]!.style.paddingLeft, 10)
    const memberPadding = parseInt(memberRows[0]!.style.paddingLeft, 10)
    expect(memberPadding).toBeGreaterThan(scenePadding)
    // Unclaimed fragments stay visible under their type group.
    expect(container.querySelector('[data-topic-id="mem-4"]')).not.toBeNull()
    expect(container.querySelector('[data-topic-id="mem-5"]')).not.toBeNull()
  })

  it('collapses a scene container on a second click and keeps members hidden', async () => {
    // The scene is the current selection, so a click toggles its container
    // exactly like the graph row toggles its topic list.
    const { container } = await mountTree(memoryGraph(), 'scene-a')
    const sceneRow = container.querySelector('[data-testid="kg-scene"]') as HTMLElement
    expect(sceneRow.getAttribute('aria-expanded')).toBe('true')
    await act(async () => { sceneRow.click() })
    expect(sceneRow.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-topic-id="mem-1"]')).toBeNull()
    await act(async () => { sceneRow.click() })
    expect(container.querySelector('[data-topic-id="mem-1"]')).not.toBeNull()
  })

  it('selects a member row through onSelectTopic', async () => {
    const { container, onSelectTopic } = await mountTree(memoryGraph())
    const memberRow = container.querySelector('[data-topic-id="mem-1"]') as HTMLElement
    await act(async () => { memberRow.click() })
    expect(onSelectTopic).toHaveBeenCalledWith('personal/.graphs/personal-memory', 'mem-1')
  })

  it('keeps the flat topic list for a graph without scene membership', async () => {
    const graph = memoryGraph()
    const legacy: KnowledgeGraphNode = { ...graph, links: [] }
    const { container } = await mountTree(legacy)
    expect(container.querySelector('[data-testid="kg-scene"]')).toBeNull()
    expect(container.querySelector('[data-testid="kg-type-group"]')).toBeNull()
    expect(container.querySelectorAll('[data-testid="kg-topic"]').length).toBe(graph.topics.length)
  })
})
