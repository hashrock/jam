import {
  Background,
  ConnectionMode,
  Controls,
  type EdgeChange,
  MarkerType,
  type NodeChange,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  useStoreApi,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { type DragEvent, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { absRect, contains } from '../board/geometry'
import { DEFAULT_WIDTH, type El, type ElType, isPlaced, sectionSize } from '../board/model'
import type { SessionUser } from '../user'
import { BoardMenu, ConnectionStatus, DRAG_TYPE, ELEMENT_TOOLS, SelectionBar, Toolbar, ViewerPill } from './chrome'
import { pasteOps, serialize } from './clipboard'
import { FloatingEdge, type JamEdge } from './FloatingEdge'
import { createMouseWheelDetector, stepZoomFactor, zoomAt } from './wheelZoom'
import { type ElNode, nodeTypes } from './nodes'
import {
  byId,
  connect,
  dropElements,
  getState,
  placeElement,
  redo,
  setEditing,
  setMeasured,
  setOverlay,
  setSelected,
  setTool,
  sizeOf,
  type Tool,
  tryCommit,
  undo,
  useBoardState,
} from './store'
import { interactionMode } from './interaction'
import { registerWebMcp } from './webmcp'

const edgeTypes = { floating: FloatingEdge }

function isTyping(e: Event) {
  const t = (e.target ?? document.activeElement) as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

/** 1文字のショートカットでツールを切り替える（FigJam と同じ割り当て） */
const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'hand', s: 'note', r: 'box', t: 'text', S: 'section' }

type KeyContext = { fitView: () => void }
/** キーに当てはまれば処理して true を返す */
type KeyBinding = (e: KeyboardEvent, ctx: KeyContext) => boolean
const isMod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey

/** 閲覧だけのときも使えるキー */
const VIEW_KEYS: KeyBinding[] = [
  // ⇧1: 全体を表示
  (e, { fitView }) => e.shiftKey && e.key === '!' && (fitView(), true),
]

/** 編集できるときだけのキー（VIEW_KEYS より先に見る） */
const EDIT_KEYS: KeyBinding[] = [
  (e) => {
    if (!(isMod(e) && e.key.toLowerCase() === 'z')) return false
    e.preventDefault()
    if (e.shiftKey) redo()
    else undo()
    return true
  },
  (e) => {
    if (!(isMod(e) && e.key.toLowerCase() === 'y')) return false
    e.preventDefault()
    redo()
    return true
  },
  (e) => {
    if (!(e.key === 'Enter' && getState().selected.size === 1)) return false
    e.preventDefault()
    setEditing([...getState().selected][0])
    return true
  },
  (e) => e.key === 'Escape' && (setTool('select'), true),
  (e) => !isMod(e) && !e.altKey && !!TOOL_KEYS[e.key] && (setTool(TOOL_KEYS[e.key]), true),
]

function toNode(raw: El, overlay: object | undefined, selected: boolean, measured: { width: number; height: number } | undefined): ElNode {
  const el = (overlay ? { ...raw, ...overlay } : raw) as El
  const width = el.w ?? DEFAULT_WIDTH[el.type]
  const unplaced = !isPlaced(el)
  return {
    id: el.id,
    type: el.type,
    position: { x: el.x ?? 0, y: el.y ?? 0 },
    parentId: el.parent,
    data: { el },
    selected,
    measured,
    ...(el.type === 'section'
      ? sectionSize(el)
      : { style: { width: width || undefined, visibility: unplaced ? 'hidden' : undefined } }),
  }
}

const MIN_ZOOM = 0.1
const MAX_ZOOM = 2

function Canvas({ menu }: { menu: React.ReactNode }) {
  const board = useBoardState((s) => s.board)
  const readOnly = useBoardState((s) => s.readOnly)
  const overlay = useBoardState((s) => s.overlay)
  const selected = useBoardState((s) => s.selected)
  const measured = useBoardState((s) => s.measured)
  const loaded = useBoardState((s) => s.loaded)
  const tool = useBoardState((s) => s.tool)
  const mode = useMemo(() => interactionMode(readOnly, tool), [readOnly, tool])
  const { canEdit } = mode
  const { screenToFlowPosition, fitView, getViewport, setViewport } = useReactFlow()
  const flowStore = useStoreApi()
  const canvasRef = useRef<HTMLDivElement>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const selectionStart = useRef<{ x: number; y: number } | null>(null)
  // カーソル用: Space を押している間（ドラッグでパンできる）と、ドラッグでパンしている最中
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e)) setSpace(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpace(false)
    }
    const reset = () => setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', reset)
    }
  }, [])

  // ⌘・Ctrl + マウスホイールのズームは React Flow に任せると 1 ノッチで何倍にも飛ぶので、1 段ずつにする。
  // ピンチや ⌘ + 2本指スクロールは滑らかなのでそのまま React Flow に渡す
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const isMouse = createMouseWheelDetector()
    const onWheel = (e: WheelEvent) => {
      // 直前の判定を覚えておくため、修飾キーが無くても毎回通す
      const mouse = isMouse(e)
      if (!(e.ctrlKey || e.metaKey) || !mouse || e.deltaY === 0) return
      const flow = flowStore.getState().domNode
      if (!(e.target instanceof Element) || e.target.closest('.nowheel') || !flow?.contains(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      const rect = flow.getBoundingClientRect()
      const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      void setViewport(zoomAt(getViewport(), anchor, stepZoomFactor(e.deltaY), MIN_ZOOM, MAX_ZOOM))
    }
    // React Flow のハンドラより先に受け取るため、キャプチャで聞く
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => el.removeEventListener('wheel', onWheel, { capture: true })
  }, [getViewport, setViewport, flowStore])

  // 最初の盤面が届いたら全体を表示する
  useEffect(() => {
    if (loaded) requestAnimationFrame(() => void fitView({ padding: 0.1 }))
  }, [loaded, fitView])

  const nodes = useMemo(
    () => board.elements.map((el) => toNode(el, overlay.get(el.id), selected.has(el.id), measured.get(el.id))),
    [board.elements, overlay, selected, measured],
  )
  const edges = useMemo<JamEdge[]>(
    () =>
      board.edges.map((e) => ({
        id: e.id,
        source: e.from,
        target: e.to,
        type: 'floating',
        selected: selected.has(e.id),
        markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
        data: { label: e.label, dashed: e.dashed },
      })),
    [board.edges, selected],
  )

  const onSelect = (changes: { id: string; selected: boolean }[]) => {
    if (!changes.length) return
    const next = new Set(getState().selected)
    for (const c of changes) {
      if (c.selected) next.add(c.id)
      else next.delete(c.id)
    }
    setSelected(next)
  }

  const dragging = useRef(false)
  const onNodesChange = useCallback((changes: NodeChange<ElNode>[]) => {
    onSelect(changes.flatMap((c) => (c.type === 'select' ? [c] : [])))
    const moves = new Map<string, { x: number; y: number }>()
    const sizes: [string, { width: number; height: number }][] = []
    // リサイズ中の位置変更は NodeResizer の onResize 側で扱う
    const resizing = changes.some((c) => c.type === 'dimensions' && c.resizing)
    for (const c of changes) {
      if (c.type === 'position' && c.position && !resizing)
        moves.set(c.id, { x: Math.round(c.position.x), y: Math.round(c.position.y) })
      if (c.type === 'dimensions' && c.dimensions && !c.resizing) sizes.push([c.id, c.dimensions])
    }
    if (moves.size) {
      setOverlay(moves)
      // ドラッグ以外（矢印キー）での移動はその場で確定する。ドラッグは onNodeDragStop で確定する
      if (!dragging.current) dropElements([...moves.keys()])
    }
    if (sizes.length) setMeasured(sizes)
  }, [])

  const onEdgesChange = useCallback((changes: EdgeChange<JamEdge>[]) => {
    onSelect(changes.flatMap((c) => (c.type === 'select' ? [c] : [])))
  }, [])

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  // ツールバーからドラッグ＆ドロップで置く。セクションの上なら中に入れる
  const onDrop = (e: DragEvent) => {
    if (!mode.canEdit) return
    const type = e.dataTransfer.getData(DRAG_TYPE) as ElType
    if (!ELEMENT_TOOLS.some((t) => t.type === type)) return
    e.preventDefault()
    placeElement(type, screenToFlowPosition({ x: e.clientX, y: e.clientY }))
    setTool('select')
  }

  // 要素のツールを選んだ後のクリックで、その場所に置いて選択ツールに戻る（FigJam と同じ）
  const placeAt = (e: MouseEvent) => {
    if (!mode.placing) return false
    placeElement(mode.placing, screenToFlowPosition({ x: e.clientX, y: e.clientY }))
    setTool('select')
    return true
  }

  // 範囲選択は触れた要素を選ぶが、セクションは丸ごと囲んだときだけ選ぶ（中で始めた範囲選択でセクション自体を掴まない）
  const onSelectionEnd = (e: MouseEvent) => {
    const start = selectionStart.current
    selectionStart.current = null
    if (!start) return
    const a = screenToFlowPosition(start)
    const b = screenToFlowPosition({ x: e.clientX, y: e.clientY })
    const x = Math.min(a.x, b.x)
    const y = Math.min(a.y, b.y)
    const area = { x, y, width: Math.max(a.x, b.x) - x, height: Math.max(a.y, b.y) - y }
    const { board, selected } = getState()
    const map = byId(board)
    const next = [...selected].filter((id) => {
      const el = map.get(id)
      return el?.type !== 'section' || contains(area, absRect(id, map, sizeOf))
    })
    if (next.length !== selected.size) setSelected(next)
  }

  // コピー・カット・貼り付け
  useEffect(() => {
    const copy = (e: ClipboardEvent) => {
      if (isTyping(e)) return
      const text = serialize(getState().board, getState().selected)
      if (!text) return
      e.preventDefault()
      e.clipboardData?.setData('text/plain', text)
      if (e.type === 'cut' && canEdit) tryCommit([...getState().selected].map((id) => ({ op: 'delete' as const, id })))
    }
    const paste = (e: ClipboardEvent) => {
      if (isTyping(e) || !canEdit) return
      const text = e.clipboardData?.getData('text/plain')
      if (!text) return
      e.preventDefault()
      // マウスがキャンバス上にあればその位置、無ければ画面中央に貼る
      const at = screenToFlowPosition(pointer.current ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 })
      const { ops, roots } = pasteOps(text, getState().board, at)
      if (!ops.length) return
      tryCommit(ops)
      setSelected(roots)
    }
    document.addEventListener('copy', copy)
    document.addEventListener('cut', copy)
    document.addEventListener('paste', paste)
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', copy)
      document.removeEventListener('paste', paste)
    }
  }, [screenToFlowPosition, canEdit])

  const onPaneDoubleClick = (e: MouseEvent) => {
    if (!mode.canCreateOnDoubleClick || !(e.target as HTMLElement).classList.contains('react-flow__pane')) return
    placeElement('note', screenToFlowPosition({ x: e.clientX, y: e.clientY }))
  }

  useEffect(() => {
    const keys = canEdit ? [...EDIT_KEYS, ...VIEW_KEYS] : VIEW_KEYS
    const ctx: KeyContext = { fitView: () => void fitView({ padding: 0.1, duration: 200 }) }
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return
      keys.some((k) => k(e, ctx))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fitView, canEdit])

  return (
    <div
      ref={canvasRef}
      className={[
        'canvas',
        `tool-${mode.cursor}`,
        !mode.canEdit && 'read-only',
        space && 'space-pan',
        panning && 'panning',
      ]
        .filter(Boolean)
        .join(' ')}
      onDoubleClick={onPaneDoubleClick}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerLeave={() => {
        pointer.current = null
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStart={() => {
          dragging.current = true
        }}
        onNodeDragStop={(_, __, dragged) => {
          dragging.current = false
          dropElements(dragged.map((n) => n.id))
        }}
        // ホイールでのパンでは手のひらにしない。ボタンを押したドラッグのときだけ
        onMoveStart={(e) => {
          if (e && 'button' in e) setPanning(true)
        }}
        onMoveEnd={() => setPanning(false)}
        onPaneClick={placeAt}
        onNodeClick={(e) => placeAt(e)}
        onNodeDoubleClick={(_, n) => mode.canEdit && setEditing(n.id)}
        onEdgeDoubleClick={(_, e) => mode.canEdit && setEditing(e.id)}
        onConnect={(c) => tryCommit([{ op: 'connect', from: c.source, to: c.target }])}
        onConnectEnd={(e, conn) => {
          // ハンドルではなくノード本体の上で離しても接続する
          if (conn.isValid || !conn.fromNode) return
          const { clientX, clientY } = 'changedTouches' in e ? e.changedTouches[0] : e
          const to = document.elementFromPoint(clientX, clientY)?.closest('.react-flow__node')?.getAttribute('data-id')
          if (to && to !== conn.fromNode.id) tryCommit([{ op: 'connect', from: conn.fromNode.id, to }])
        }}
        onDelete={({ nodes, edges }) => tryCommit([...nodes, ...edges].map((n) => ({ op: 'delete' as const, id: n.id })))}
        onSelectionStart={(e) => {
          selectionStart.current = { x: e.clientX, y: e.clientY }
        }}
        onSelectionEnd={onSelectionEnd}
        connectionMode={ConnectionMode.Loose}
        deleteKeyCode={['Backspace', 'Delete']}
        multiSelectionKeyCode={['Meta', 'Shift']}
        // FigJam と同じ: 左ドラッグは範囲選択、パンは中ボタン / Space + ドラッグ / 2本指スクロール / 手のひらツール、
        // ⌘・Ctrl + スクロールでズーム
        selectionOnDrag={mode.canDrag}
        selectionMode={SelectionMode.Partial}
        panOnDrag={mode.panButtons}
        nodesDraggable={mode.canDrag}
        nodesConnectable={mode.canConnect}
        elementsSelectable={mode.canSelect}
        nodesFocusable={mode.focusable}
        edgesFocusable={mode.focusable}
        panOnScroll
        zoomActivationKeyCode={['Meta', 'Control']}
        zoomOnDoubleClick={false}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
      >
        <Background gap={24} />
        <Controls position="bottom-right" showInteractive={false} />
        {mode.canEdit && <SelectionBar />}
      </ReactFlow>
      {menu}
      {mode.canEdit && <Toolbar />}
      <ConnectionStatus />
    </div>
  )
}

function Closed({ message, home }: { message: string; home: { href: string; label: string } }) {
  return (
    <div className="closed">
      {message}
      <a href={home.href}>{home.label}</a>
    </div>
  )
}

/** ボードを開いて編集する。サーバーとの接続と WebMCP の登録もここで行う */
export default function BoardEditor({
  boardId,
  title,
  user,
  publicId,
}: {
  boardId: string
  title: string
  user: SessionUser
  publicId: string | null
}) {
  useEffect(() => connect(`/api/boards/${boardId}/ws`), [boardId])
  useEffect(() => registerWebMcp(), [boardId])
  const closed = useBoardState((s) => s.closed)
  if (closed) return <Closed message={closed} home={{ href: '/boards', label: 'ボード一覧へ' }} />
  return (
    <ReactFlowProvider>
      <Canvas menu={<BoardMenu boardId={boardId} title={title} user={user} publicId={publicId} />} />
    </ReactFlowProvider>
  )
}

/** 共有リンクで開いた閲覧専用のボード。編集はできないが、変更はそのまま流れてくる */
export function BoardViewer({ publicId, title }: { publicId: string; title: string }) {
  useEffect(() => connect(`/api/public/${publicId}/ws`, { readOnly: true }), [publicId])
  const closed = useBoardState((s) => s.closed)
  if (closed) return <Closed message={closed} home={{ href: '/', label: 'jam について' }} />
  return (
    <ReactFlowProvider>
      <Canvas menu={<ViewerPill title={title} />} />
    </ReactFlowProvider>
  )
}
