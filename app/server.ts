import { type Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { inertia } from "@hono/inertia";
import { googleAuth } from "@hono/oauth-providers/google";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { rootView } from "./root-view";
import { apiTokens, boards, users } from "./db/schema";
import { authMiddleware, selectAuth } from "./auth";
import { findUserByEmail, insertUser } from "./utils/userRepository";
import { hashToken } from "./utils/tokenHash";
import {
  createBoard,
  deleteBoard,
  listBoards,
  loadOwnedBoard,
  loadPublicBoard,
  publicBoardUrl,
  room,
  setBoardPublic,
} from "./boards";
import { handleMcp } from "./mcp";
import { statsApp } from "./stats";
import type { Env } from "./global.d";
import type { SessionUser } from "./user";

export { BoardRoom } from "./room";

const app = new Hono<Env>();

// --- 共通のチェック（ミドルウェア） ---

type OwnedBoard = NonNullable<Awaited<ReturnType<typeof loadOwnedBoard>>>;
type UserEnv = { Bindings: Env["Bindings"]; Variables: { user: SessionUser } };
type BoardEnv = { Bindings: Env["Bindings"]; Variables: { user: SessionUser; board: OwnedBoard } };

/** 失敗したときの返し方。json/text は API、redirect/page は画面 */
const UNAUTHORIZED = {
  json: (c: Context) => c.json({ error: "Unauthorized" }, 401),
  text: (c: Context) => c.text("Unauthorized", 401),
  redirect: (c: Context) => c.redirect("/"),
};
const NOT_FOUND = {
  json: (c: Context) => c.json({ error: "Not found" }, 404),
  text: (c: Context) => c.text("Not found", 404),
  page: (c: Context) => c.notFound(),
};

/** ログインしていなければ止める。以降の c.var.user は null にならない */
const requireUser = (fail: keyof typeof UNAUTHORIZED) =>
  createMiddleware<UserEnv>(async (c, next) => {
    if (!c.get("user")) return UNAUTHORIZED[fail](c);
    await next();
  });

/** :id のボードが自分の物なら c.var.board に入れる。requireUser の後に置く */
const ownedBoard = (fail: keyof typeof NOT_FOUND) =>
  createMiddleware<BoardEnv>(async (c, next) => {
    const board = await loadOwnedBoard(c.env, c.req.param("id") ?? "", c.var.user.id);
    if (!board) return NOT_FOUND[fail](c);
    c.set("board", board);
    await next();
  });

/** 他のサイトのページから WebSocket を開かせない（Cookie が付いてしまうのを防ぐ） */
const sameOrigin = createMiddleware(async (c, next) => {
  const origin = c.req.header("Origin");
  if (origin && origin !== new URL(c.req.url).origin) return c.text("Forbidden origin", 403);
  await next();
});

/** JSON のボディ。読めなければ空のオブジェクト */
const jsonBody = <T extends object>(c: Context) => c.req.json<T>().catch(() => ({}) as T);

// サインアップ数（STATS_TOKEN の Bearer だけで認証）。認証ミドルウェアより前に置く
app.route("/api/stats", statsApp());

app.use("*", authMiddleware(selectAuth));
app.use(inertia({ rootView }));

// --- Auth (full-page redirects, not Inertia) ---
app.get(
  "/auth/google",
  googleAuth({ scope: ["openid", "email", "profile"], prompt: "select_account" }),
  async (c) => {
    const googleUser = c.get("user-google");
    if (!googleUser?.email) return c.redirect("/?error=auth");

    const db = drizzle(c.env.DB);
    const existing = await findUserByEmail(db, googleUser.email);
    const profile = { name: googleUser.name || "", avatarUrl: googleUser.picture || "" };
    let userId: string;
    if (existing) {
      userId = existing.id;
      await db.update(users).set(profile).where(eq(users.id, existing.id));
    } else {
      userId = crypto.randomUUID();
      await insertUser(db, { id: userId, email: googleUser.email, ...profile });
    }
    await c.get("auth").signIn(c, { id: userId, email: googleUser.email, ...profile });
    return c.redirect("/boards");
  },
);

app.get("/auth/logout", async (c) => {
  await c.get("auth").signOut(c);
  return c.redirect("/");
});

// --- Remote MCP (Bearer token) ---
app.all("/mcp", handleMcp);

// --- Board realtime channel: the tab ⇔ BoardRoom WebSocket ---
app.get("/api/boards/:id/ws", sameOrigin, requireUser("text"), ownedBoard("text"), async (c) => {
  if (c.req.header("Upgrade") !== "websocket") return c.text("Expected websocket", 426);
  return room(c.env, c.var.board.id).fetch(c.req.raw);
});

// 公開リンクからの閲覧専用チャンネル（ログイン不要。盤面は届くが、こちらからは変えられない）
app.get("/api/public/:publicId/ws", sameOrigin, async (c) => {
  const board = await loadPublicBoard(c.env, c.req.param("publicId"));
  if (!board) return c.text("Not found", 404);
  if (c.req.header("Upgrade") !== "websocket") return c.text("Expected websocket", 426);
  const url = new URL(c.req.url);
  url.searchParams.set("mode", "view");
  return room(c.env, board.id).fetch(new Request(url, c.req.raw));
});

// --- 公開（共有リンク） ---
app.post("/api/boards/:id/publish", requireUser("json"), ownedBoard("json"), async (c) => {
  const board = c.var.board;
  // すでに公開中ならリンクは変えない
  const publicId = board.publicId ?? (await setBoardPublic(c.env, board.id, true))!;
  return c.json({ publicId, url: publicBoardUrl(new URL(c.req.url).origin, publicId) });
});

app.delete("/api/boards/:id/publish", requireUser("json"), ownedBoard("json"), async (c) => {
  await setBoardPublic(c.env, c.var.board.id, false);
  return c.json({ ok: true });
});

app.patch("/api/boards/:id", requireUser("json"), ownedBoard("json"), async (c) => {
  const body = await jsonBody<{ title?: string }>(c);
  const title = body.title?.trim();
  if (title) {
    await drizzle(c.env.DB)
      .update(boards)
      .set({ title, updatedAt: new Date().toISOString() })
      .where(eq(boards.id, c.var.board.id));
  }
  return c.json({ ok: true });
});

// --- API tokens (for remote MCP) ---
app.post("/api/tokens", requireUser("json"), async (c) => {
  const user = c.var.user;
  const body = await jsonBody<{ name?: string }>(c);
  const rawToken = `jam_${crypto.randomUUID().replace(/-/g, "")}`;
  const id = crypto.randomUUID();
  const name = body.name?.trim() || "default";
  await drizzle(c.env.DB)
    .insert(apiTokens)
    .values({ id, userId: user.id, name, tokenHash: await hashToken(rawToken), createdAt: new Date().toISOString() });
  // Return the raw token only once — it cannot be retrieved later
  return c.json({ id, token: rawToken, name }, 201);
});

app.delete("/api/tokens/:id", requireUser("json"), async (c) => {
  const user = c.var.user;
  await drizzle(c.env.DB)
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, c.req.param("id")), eq(apiTokens.userId, user.id)));
  return c.json({ ok: true });
});

// --- Inertia pages ---
const routes = app
  .get("/", (c) => {
    if (c.get("user")) return c.redirect("/boards");
    return c.render("Home", {});
  })
  .get("/boards", requireUser("redirect"), async (c) => {
    const user = c.var.user;
    return c.render("Boards/Index", { user, boards: await listBoards(c.env, user.id) });
  })
  .post("/boards", requireUser("redirect"), async (c) => {
    const body = await jsonBody<{ title?: string }>(c);
    const id = await createBoard(c.env, c.var.user.id, body.title ?? "");
    return c.redirect(`/boards/${id}`, 303);
  })
  // 自分の物でなくても一覧へ戻すだけ（404 にはしない）
  .delete("/boards/:id", requireUser("redirect"), async (c) => {
    const id = c.req.param("id");
    if (await loadOwnedBoard(c.env, id, c.var.user.id)) await deleteBoard(c.env, id);
    return c.redirect("/boards", 303);
  })
  .get("/boards/:id", requireUser("redirect"), ownedBoard("page"), async (c) => {
    const { user, board } = c.var;
    return c.render("Boards/Show", { user, board: { id: board.id, title: board.title, publicId: board.publicId } });
  })
  // 共有リンク。ログインしていなくても閲覧できる（編集はできない）
  .get("/p/:publicId", async (c) => {
    const publicId = c.req.param("publicId");
    const board = await loadPublicBoard(c.env, publicId);
    if (!board) return c.notFound();
    return c.render("Boards/Public", { board: { publicId, title: board.title } });
  })
  .get("/settings", requireUser("redirect"), async (c) => {
    const user = c.var.user;
    const tokens = await drizzle(c.env.DB)
      .select({ id: apiTokens.id, name: apiTokens.name, createdAt: apiTokens.createdAt })
      .from(apiTokens)
      .where(eq(apiTokens.userId, user.id));
    return c.render("Settings", { user, tokens, mcpUrl: `${new URL(c.req.url).origin}/mcp` });
  });

export default routes;
