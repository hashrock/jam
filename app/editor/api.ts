// エディタから呼ぶ HTTP API（盤面の操作は WebSocket、ここはボードの属性だけ）

/** ボード名を変える。成功したら true */
export async function renameBoard(boardId: string, title: string): Promise<boolean> {
  const res = await fetch(`/api/boards/${boardId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
  return res.ok
}

/** 共有リンクを発行する（公開中なら同じリンク）。失敗したら null */
export async function publishBoard(boardId: string): Promise<string | null> {
  const res = await fetch(`/api/boards/${boardId}/publish`, { method: 'POST' })
  return res.ok ? ((await res.json()) as { publicId: string }).publicId : null
}

/** 公開をやめる。成功したら true */
export async function unpublishBoard(boardId: string): Promise<boolean> {
  const res = await fetch(`/api/boards/${boardId}/publish`, { method: 'DELETE' })
  return res.ok
}
