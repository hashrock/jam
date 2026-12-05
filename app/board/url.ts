// URL の判定と補完。盤面の検証（ops.ts）と、エディタの表示・貼り付け・入力で共有する

/** 文中の URL（Markdown の自動リンク）。閉じ括弧で終わる */
export const URL_RE = /https?:\/\/[^\s)]+/

/** リンクとして開いてよい URL か（javascript: などを入れさせない） */
export const isWebUrl = (url: string) => /^https?:\/\//i.test(url)

/** テキスト全体が 1 つの URL か（貼り付けをリンクにするかどうか） */
export const isUrlOnly = (text: string) => /^https?:\/\/\S+$/.test(text)

/** 「example.com/foo」のようにスキームを省いた入力に https:// を補う */
export function normalizeUrl(input: string): string {
  const url = input.trim()
  return url && !/^[a-z][a-z0-9+.-]*:/i.test(url) ? `https://${url}` : url
}
