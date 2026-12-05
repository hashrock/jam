export const COLORS = {
  white: { bg: '#FFFFFF', border: '#B3B3B3', section: '#FFFFFF' },
  gray: { bg: '#E6E6E6', border: '#8F8F8F', section: '#F9F9F9' },
  yellow: { bg: '#FFE299', border: '#E8A302', section: '#FFFBF0' },
  orange: { bg: '#FFD3A8', border: '#EB7500', section: '#FFF7F0' },
  red: { bg: '#FFB8A8', border: '#DC3009', section: '#FFF5F5' },
  pink: { bg: '#FFA8DB', border: '#B42487', section: '#FFF0FA' },
  violet: { bg: '#D3BDFF', border: '#5427B4', section: '#F8F5FF' },
  blue: { bg: '#A8DAFF', border: '#007AD2', section: '#F5FBFF' },
  teal: { bg: '#B3F4EF', border: '#369E94', section: '#F1FEFD' },
  green: { bg: '#B3EFBD', border: '#3E9B4B', section: '#EBFFEE' },
} as const

export type Color = keyof typeof COLORS
export const COLOR_NAMES = Object.keys(COLORS) as Color[]

/** 図形（box）の形 */
export const SHAPES = ['rect', 'round', 'ellipse', 'diamond', 'db'] as const
export type Shape = (typeof SHAPES)[number]
/** テキスト（text）の大きさ */
export const TEXT_SIZES = ['sm', 'md', 'lg', 'xl'] as const
export type TextSize = (typeof TEXT_SIZES)[number]

type Base = {
  id: string
  /** 親セクションの id。省略時はトップレベル */
  parent?: string
  /** 親からの相対座標。未指定なら自動配置される */
  x?: number
  y?: number
  /** 固定幅。未指定なら種類ごとのデフォルト幅 */
  w?: number
  color?: Color
}

export type SectionEl = Base & { type: 'section'; title: string; h?: number }
export type NoteEl = Base & { type: 'note'; text: string }
export type TaskEl = Base & { type: 'task'; text: string; done?: boolean }
export type LinkEl = Base & { type: 'link'; url: string; title?: string }
export type BoxEl = Base & { type: 'box'; text: string; shape?: Shape }
export type CodeEl = Base & { type: 'code'; code: string; lang?: string }
export type TextEl = Base & { type: 'text'; text: string; size?: TextSize }

export type El = SectionEl | NoteEl | TaskEl | LinkEl | BoxEl | CodeEl | TextEl
export type ElType = El['type']

export type Edge = {
  id: string
  from: string
  to: string
  label?: string
  dashed?: boolean
}

export type LayoutMode = 'grid' | 'dag'
export type LayoutRequest = { id?: string; mode: LayoutMode }

export type Board = {
  /** 描画順。親は必ず子より前に並ぶ */
  elements: El[]
  edges: Edge[]
  /** まだ実行していないレイアウト要求。寸法を測れるタブ（なければサーバー）が処理して空にする */
  layouts?: LayoutRequest[]
}

/** 変更された要素・矢印の値（null は削除）。undo/redo と同期の単位 */
export type Patch = {
  elements: Record<string, El | null>
  edges: Record<string, Edge | null>
}

// ---------------------------------------------------------------------------
// 要素の種類ごとの知識（サーバーとブラウザで共有する）。UI 側の表（ラベル・アイコン・ノード）は editor/ にある

type ElOf<T extends ElType> = Extract<El, { type: T }>
type OwnField<T extends ElType> = Exclude<keyof ElOf<T>, keyof Base | 'type'> & string

export type ElementSpec<T extends ElType = ElType> = {
  /** その種類だけが持つフィールド（create / update で受け付ける）。共通の parent, x, y, w, color は別 */
  fields: readonly OwnField<T>[]
  /** 本文のフィールド。create で省くと空文字になる */
  contentField: OwnField<T>
  /** 固定幅を持たないときの幅（0 = 内容に合わせる） */
  defaultWidth: number
  /** color を省いたときの色（無ければ白） */
  defaultColor?: Color
  /** エージェント向けの説明（tools.ts の APPLY_DOC に載る） */
  doc: string
}

/** 並び順は APPLY_DOC の一覧の順 */
export const ELEMENT_SPECS: { [T in ElType]: ElementSpec<T> } = {
  section: {
    fields: ['title', 'h'],
    contentField: 'title',
    defaultWidth: 640,
    defaultColor: 'gray',
    doc: 'container; put related items inside via parent',
  },
  note: {
    fields: ['text'],
    contentField: 'text',
    defaultWidth: 240,
    defaultColor: 'yellow',
    doc: 'markdown-lite: "# heading", "- bullet", **bold**, `code`, URLs',
  },
  task: { fields: ['text', 'done'], contentField: 'text', defaultWidth: 280, defaultColor: 'white', doc: 'TODO item with checkbox' },
  link: {
    fields: ['url', 'title'],
    contentField: 'url',
    defaultWidth: 280,
    defaultColor: 'white',
    doc: 'issue / PR / doc link (url must be http:// or https://)',
  },
  box: {
    fields: ['text', 'shape'],
    contentField: 'text',
    defaultWidth: 160,
    defaultColor: 'blue',
    doc: `diagram node; shape: ${SHAPES.join(' | ')}`,
  },
  code: { fields: ['code', 'lang'], contentField: 'code', defaultWidth: 420, doc: '' },
  text: {
    fields: ['text', 'size'],
    contentField: 'text',
    defaultWidth: 0,
    doc: `heading/label without background; size: ${TEXT_SIZES.join(' | ')}`,
  },
}

export const EL_TYPES = Object.keys(ELEMENT_SPECS) as ElType[]

/** 本文のフィールド名（種類ごと） */
export type ContentField = (typeof ELEMENT_SPECS)[ElType]['contentField']

const bySpec = <V>(f: (s: ElementSpec) => V) =>
  Object.fromEntries(EL_TYPES.map((t) => [t, f(ELEMENT_SPECS[t] as ElementSpec)])) as Record<ElType, V>

export const DEFAULT_WIDTH: Record<ElType, number> = bySpec((s) => s.defaultWidth)

export const DEFAULT_COLOR: Partial<Record<ElType, Color>> = bySpec((s) => s.defaultColor)

/** h を持たないセクションの高さ */
export const DEFAULT_SECTION_HEIGHT = 400

/** セクションの寸法は計測せず、要素自身の w/h（なければ既定値）で決まる */
export const sectionSize = (el: SectionEl): { width: number; height: number } => ({
  width: el.w ?? DEFAULT_WIDTH.section,
  height: el.h ?? DEFAULT_SECTION_HEIGHT,
})

export const emptyBoard = (): Board => ({ elements: [], edges: [] })

/** 座標（x, y）が両方とも決まっている要素か。片方でも欠けていれば未配置で、自動配置の対象になる */
export const isPlaced = <T extends { x?: number; y?: number }>(el: T): el is T & { x: number; y: number } =>
  el.x != null && el.y != null

/** 座標が未確定の要素か、未処理のレイアウト要求があるか */
export const needsPlacement = (b: Board) => !!b.layouts?.length || b.elements.some((e) => !isPlaced(e))
