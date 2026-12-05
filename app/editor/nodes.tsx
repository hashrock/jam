import {
  Handle,
  NodeResizeControl,
  NodeResizer,
  type NodeProps,
  type Node,
  Position,
} from '@xyflow/react'
import { type CSSProperties, type KeyboardEvent, type ReactNode, useState } from 'react'
import { COLORS, DEFAULT_COLOR, type El, ELEMENT_SPECS, type ElType } from '../board/model'
import { isWebUrl, normalizeUrl, URL_RE } from '../board/url'
import { commitOverlay, setEditing, setOverlay, tryCommit, useBoardState } from './store'

export type ElNode = Node<{ el: El }>

// ---------------------------------------------------------------------------
// 小さな Markdown: 見出し / 箇条書き / **太字** / `code` / URL

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = new RegExp(String.raw`(\*\*[^*]+\*\*|` + '`[^`]+`|' + URL_RE.source + ')', 'g')
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    if (t.startsWith('**')) out.push(<strong key={m.index}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('`')) out.push(<code key={m.index}>{t.slice(1, -1)}</code>)
    else
      out.push(
        <a key={m.index} href={t} target="_blank" rel="noreferrer" className="nodrag">
          {t}
        </a>,
      )
    last = m.index + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: ReactNode[] = []
  const flushList = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list}</ul>)
    list = []
  }
  text.split('\n').forEach((line, i) => {
    const bullet = line.match(/^\s*[-*] (.*)/)
    if (bullet) return list.push(<li key={i}>{inline(bullet[1])}</li>)
    flushList()
    const h = line.match(/^#+ (.*)/)
    if (h) blocks.push(<div key={i} className="md-h">{inline(h[1])}</div>)
    else blocks.push(<div key={i}>{line ? inline(line) : ' '}</div>)
  })
  flushList()
  return <div className="md">{blocks}</div>
}

// ---------------------------------------------------------------------------
// 編集

function useEditing(id: string) {
  return useBoardState((s) => s.editing === id)
}

function commit(id: string, patch: Record<string, unknown>) {
  setEditing(null)
  tryCommit([{ op: 'update', id, ...patch }])
}

function onEditorKey(e: KeyboardEvent, done: () => void) {
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
    e.preventDefault()
    done()
  }
}

function TextEditor({ value, onDone, className }: { value: string; onDone: (v: string) => void; className?: string }) {
  const [v, setV] = useState(value)
  const done = () => onDone(v)
  return (
    <textarea
      className={`editor nodrag nowheel ${className ?? ''}`}
      autoFocus
      value={v}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => onEditorKey(e, done)}
    />
  )
}

/** 要素の本文（ELEMENT_SPECS の contentField）を表示し、編集中なら入力欄にする */
function EditableText({ el, md }: { el: El; md?: boolean }) {
  const editing = useEditing(el.id)
  const readOnly = useBoardState((s) => s.readOnly)
  const field = ELEMENT_SPECS[el.type].contentField
  const value = ((el as Record<string, unknown>)[field] as string | undefined) ?? ''
  if (editing)
    return (
      <TextEditor
        value={value}
        className={field === 'code' ? 'mono' : ''}
        onDone={(v) => (v !== value ? commit(el.id, { [field]: v }) : setEditing(null))}
      />
    )
  if (field === 'code') return <pre className="code-body">{value}</pre>
  if (!value) return <div className="placeholder">{readOnly ? '' : 'ダブルクリックで編集'}</div>
  return md ? <Markdown text={value} /> : <div className="plain">{value}</div>
}

// ---------------------------------------------------------------------------
// 共通パーツ

function Handles() {
  return (
    <>
      <Handle type="source" position={Position.Top} id="t" />
      <Handle type="source" position={Position.Right} id="r" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Left} id="l" />
    </>
  )
}

function WidthResizer({ id }: { id: string }) {
  return (
    <NodeResizeControl
      position="right"
      variant={'line' as never}
      resizeDirection="horizontal"
      minWidth={80}
      onResize={(_, p) => setOverlay(new Map([[id, { w: Math.round(p.width) }]]))}
      onResizeEnd={commitOverlay}
    />
  )
}

const colorOf = (el: El) => COLORS[el.color ?? DEFAULT_COLOR[el.type] ?? 'white']

// ---------------------------------------------------------------------------
// nodes

type ElOf<T extends El['type']> = Extract<El, { type: T }>

/** 要素の種類ごとのノード。型の合わない要素は描かない（React Flow の type と el.type は一致しているはず） */
function typedNode<T extends El['type']>(type: T, Comp: (p: { el: ElOf<T>; selected: boolean }) => ReactNode) {
  const TypedNode = ({ data: { el }, selected }: NodeProps<ElNode>) =>
    el.type === type ? <Comp el={el as ElOf<T>} selected={!!selected} /> : null
  TypedNode.displayName = `${type[0].toUpperCase()}${type.slice(1)}Node`
  return TypedNode
}

/** ノードの外枠。接続用のハンドルと、選択中の幅リサイズを付ける */
function NodeFrame({
  el,
  selected,
  resizable = true,
  className,
  style,
  children,
}: {
  el: El
  selected: boolean
  resizable?: boolean
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <div className={['el', el.type, className].filter(Boolean).join(' ')} style={style}>
      {children}
      <Handles />
      {resizable && selected && <WidthResizer id={el.id} />}
    </div>
  )
}

const NoteNode = typedNode('note', ({ el, selected }) => (
  <NodeFrame el={el} selected={selected} style={{ background: colorOf(el).bg }}>
    <EditableText el={el} md />
  </NodeFrame>
))

const TaskNode = typedNode('task', ({ el, selected }) => {
  const readOnly = useBoardState((s) => s.readOnly)
  const c = colorOf(el)
  return (
    <NodeFrame el={el} selected={selected} className={el.done ? 'done' : ''} style={{ background: c.bg, borderColor: c.border }}>
      <input
        type="checkbox"
        className="nodrag"
        checked={!!el.done}
        disabled={readOnly}
        onChange={(e) => tryCommit([{ op: 'update', id: el.id, done: e.target.checked }])}
      />
      <EditableText el={el} md />
    </NodeFrame>
  )
})

function LinkEditor({ el }: { el: ElOf<'link'> }) {
  const [draft, setDraft] = useState({ title: el.title ?? '', url: el.url })
  const done = () => commit(el.id, { ...draft, url: normalizeUrl(draft.url) })
  return (
    <div
      className="link-form nodrag"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && done()}
      onKeyDown={(e) => onEditorKey(e, done)}
    >
      <input autoFocus placeholder="タイトル" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      <input placeholder="https://" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} />
    </div>
  )
}

const LinkNode = typedNode('link', ({ el, selected }) => {
  const editing = useEditing(el.id)
  const readOnly = useBoardState((s) => s.readOnly)
  const c = colorOf(el)
  let host = el.url
  try {
    const u = new URL(el.url)
    host = u.host + u.pathname
  } catch {
    // URL として不正ならそのまま表示
  }
  return (
    <NodeFrame el={el} selected={selected} style={{ background: c.bg, borderColor: c.border }}>
      {editing ? (
        <LinkEditor el={el} />
      ) : (
        <>
          <div className="link-title">{el.title || host || (readOnly ? '' : 'ダブルクリックで編集')}</div>
          {el.url && (
            <a className="link-url nodrag" href={isWebUrl(el.url) ? el.url : undefined} target="_blank" rel="noreferrer">
              {host}
            </a>
          )}
        </>
      )}
    </NodeFrame>
  )
})

const BoxNode = typedNode('box', ({ el, selected }) => {
  const c = colorOf(el)
  const shape = el.shape ?? 'round'
  const svgShape = shape === 'diamond' || shape === 'db'
  return (
    <NodeFrame el={el} selected={selected} className={`box-${shape}`} style={svgShape ? undefined : { background: c.bg, borderColor: c.border }}>
      {svgShape && (
        <svg className="box-bg" viewBox="0 0 100 100" preserveAspectRatio="none">
          {shape === 'diamond' ? (
            <polygon points="50,1 99,50 50,99 1,50" fill={c.bg} stroke={c.border} vectorEffect="non-scaling-stroke" strokeWidth={2} />
          ) : (
            <>
              <path d="M1,10 A49,9 0 0 0 99,10 V90 A49,9 0 0 1 1,90 Z" fill={c.bg} stroke={c.border} vectorEffect="non-scaling-stroke" strokeWidth={2} />
              <ellipse cx="50" cy="10" rx="49" ry="9" fill={c.bg} stroke={c.border} vectorEffect="non-scaling-stroke" strokeWidth={2} />
            </>
          )}
        </svg>
      )}
      <EditableText el={el} />
    </NodeFrame>
  )
})

const CodeNode = typedNode('code', ({ el, selected }) => (
  <NodeFrame el={el} selected={selected}>
    <div className="code-lang">{el.lang ?? 'code'}</div>
    <EditableText el={el} />
  </NodeFrame>
))

const TextNode = typedNode('text', ({ el, selected }) => (
  <NodeFrame el={el} selected={selected} resizable={false} className={`tsize-${el.size ?? 'md'}`}>
    <EditableText el={el} />
  </NodeFrame>
))

// セクションは幅だけでなく高さも変えられる（位置も変わりうる）ので、専用のリサイズを使う
const SectionNode = typedNode('section', ({ el, selected }) => {
  const c = colorOf(el)
  return (
    <NodeFrame
      el={el}
      selected={selected}
      resizable={false}
      style={{ background: c.section, borderColor: selected ? undefined : c.border }}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={200}
        minHeight={120}
        onResize={(_, p) =>
          setOverlay(
            new Map([[el.id, { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), h: Math.round(p.height) }]]),
          )
        }
        onResizeEnd={commitOverlay}
      />
      <div className="section-title" style={{ background: c.bg }}>
        <EditableText el={el} />
      </div>
    </NodeFrame>
  )
})

/** React Flow のノードの type = 要素の種類。種類を足したらここにも足す（足りなければ型エラー） */
export const nodeTypes = {
  section: SectionNode,
  note: NoteNode,
  task: TaskNode,
  link: LinkNode,
  box: BoxNode,
  code: CodeNode,
  text: TextNode,
} satisfies Record<ElType, unknown>
